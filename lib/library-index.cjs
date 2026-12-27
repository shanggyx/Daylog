'use strict'
const path=require('node:path')
const fs=process.versions.electron?require('original-fs'):require('node:fs')
const {performance}=require('node:perf_hooks')
const {ignored,normalized}=require('./roots.cjs')
const {decode,passages}=require('./text-passages.cjs')

const extensions=['txt','md','markdown','csv','tsv','json','jsonl','ini','log','yaml','yml','rst']
const MiB=1024*1024
const windows=process.platform==='win32'
const excluded=new Set([...ignored,'windows','program files','program files (x86)','programdata','appdata','recovery','system32','winsxs','desktop.ini'])
const sensitive=/(?:passw(?:or)?ds?|passphrase|credentials?|secrets?|api[ ._-]?keys?|access[ ._-]?keys?|private[ ._-]?keys?|id_(?:rsa|ed25519|ecdsa|dsa)|keychain|tokens?|cookies?|login data|密码|密钥|口令|凭据|私钥|令牌|助记词)|(?:^|[ ._-])(?:keys?|env|auth|oauth|vault|keystore|pwd|session)(?:$|[ ._-])/i
function safePart(s){
  return typeof s==='string'&&s.length>0&&s.length<=255&&!/^[.$~ ]|[. ]$|[\\/:*?"<>|\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(s)
}
function readable(name){
  return safePart(name)&&extensions.includes(path.extname(name).slice(1).toLowerCase())&&!sensitive.test(name)&&!excluded.has(name.toLowerCase())
}
const absolute=p=>typeof p==='string'&&path.isAbsolute(p)&&!p.includes('\0')&&(!windows||/^[a-z]:[\\/]/i.test(p))
function protect(blocked){
  const roots=new Set()
  for(const p of blocked){
    if(!absolute(p))continue
    roots.add(normalized(path.resolve(p)))
    try{roots.add(normalized(fs.realpathSync.native(p)))}catch{}
  }
  return file=>{
    const p=normalized(file)
    for(const b of roots)if(p===b||p.startsWith(b.endsWith(path.sep)?b:b+path.sep))return true
    return false
  }
}
let attributes
function bindAttributes(){
  attributes??=require('koffi').load('kernel32.dll').func('uint32_t __stdcall GetFileAttributesW(str16)')
}
function visible(file){
  if(!windows)return !fs.lstatSync(file).isSymbolicLink()
  bindAttributes()
  const flags=attributes(path.toNamespacedPath(file))
  // Hidden, system, reparse point, offline or cloud placeholder requiring recall.
  return flags!==0xffffffff&&!(flags&(0x406|0x1000|0x40000|0x400000))
}
function inspect(p,protectedPath){
  if(!absolute(p)||p.split(/[\\/]/).includes('..'))return
  const file=path.resolve(p),root=path.parse(file).root
  if(file===root||protectedPath(file))return
  let current=root
  for(const part of file.slice(root.length).split(path.sep)){
    if(!safePart(part)||excluded.has(part.toLowerCase())||sensitive.test(part))return
    current=path.join(current,part)
    if(!visible(current))return
  }
  const real=fs.realpathSync.native(file)
  if(normalized(real)!==normalized(file))return
  const stat=fs.lstatSync(real,{bigint:true})
  if(stat.isDirectory())return {path:real,dir:true}
  const name=path.basename(real)
  if(!readable(name)||!stat.isFile()||stat.nlink!==1n||stat.size>5n*1024n*1024n)return
  return {path:real,name,size:Number(stat.size),mtimeMs:Number(stat.mtimeNs)/1e6,ino:String(stat.ino)}
}
const changed='文件已变动或不在可读范围内，请重新查找'
function readChecked(item,protectedPath){
  let data
  try{
    const valid=info=>info&&!info.dir&&info.name===item.name&&item.size===info.size&&item.mtimeMs===info.mtimeMs&&item.ino===info.ino
    if(!valid(inspect(item.path,protectedPath)))throw Error()
    const fd=fs.openSync(item.path,fs.constants.O_RDONLY|(fs.constants.O_NOFOLLOW||0))
    try{
      const verify=()=>{
        const s=fs.fstatSync(fd,{bigint:true})
        if(!s.isFile()||s.nlink!==1n||Number(s.size)!==item.size||String(s.ino)!==item.ino||Number(s.mtimeNs)/1e6!==item.mtimeMs)throw Error()
        return s.ctimeNs
      }
      const before=verify()
      data=Buffer.allocUnsafe(item.size)
      let offset=0
      while(offset<data.length){
        const n=fs.readSync(fd,data,offset,data.length-offset,offset)
        if(!n)throw Error()
        offset+=n
      }
      if(verify()!==before||!valid(inspect(item.path,protectedPath)))throw Error()
    }finally{fs.closeSync(fd)}
  }catch{throw Error(changed)}
  return decode(data)
}
// Only the worker supplies an item from a previous list; never accept a renderer path.
function read(item,blocked=[]){return readChecked(item,protect(blocked))}

function list({roots=[],blocked=[],name='',query='',deep=false}={}){
  const literal=String(name||'').trim(),needle=literal.toLowerCase()
  const search=needle?'':String(query||'').trim()
  const items=[],seen=new Set(),queue=[]
  let limited=roots.length>64,scanned=0,entries=0,bytes=0,stop=false
  const result=()=>({items:items.slice(0,150),limited:limited||items.length>150,scanned})
  if(needle&&!safePart(needle)&&!extensions.some(ext=>needle==='.'+ext))return result()
  if(search&&!passages('',search,{limit:1}).terms.length)return result()
  // Cold native module startup is outside the directory walk budget. The
  // worker's overall deadline and all per-path checks remain in force.
  if(windows&&roots.length)bindAttributes()
  const deadline=performance.now()+(search?3500:2200)
  const protectedPath=protect(blocked)
  function expired(){
    if(stop||performance.now()>deadline)stop=limited=true
    return stop
  }
  function visit(p,depth){
    if(expired()||!absolute(p))return
    const key=normalized(p)
    if(seen.has(key))return
    seen.add(key)
    let item
    try{item=inspect(p,protectedPath)}catch{return}
    if(!item)return
    if(item.dir){
      if(depth>5||queue.length>=400)limited=true
      else queue.push({dir:item.path,depth})
      return
    }
    const base=item.name.toLowerCase()
    if(!base.includes(needle))return
    if(scanned>=(search?80:1500)){stop=limited=true;return}
    if(search&&bytes+item.size>16*MiB){limited=true;return}
    scanned++
    if(search){
      bytes+=item.size
      let text
      try{text=readChecked(item,protectedPath)}catch{return}
      const match=passages(text,search,{limit:1})
      if(!match.total)return
      item.hits=match.total
      item.score=match.rows[0].score
    }else if(needle){
      item.score=base===needle?3:path.parse(base).name===needle?2:1
    }
    items.push(item)
  }
  for(const p of roots.slice(0,64))visit(p,0)
  // Probe all configured locations before any large directory can consume the walk budget.
  if(needle&&safePart(literal)){
    const direct=readable(needle)?[literal]:extensions.map(ext=>literal+'.'+ext).filter(readable)
    for(const {dir} of queue.slice())for(const part of direct)visit(path.join(dir,part),1)
  }
  for(const {dir,depth} of queue){
    if(expired())break
    let handle
    try{
      if(!inspect(dir,protectedPath)?.dir)continue
      handle=fs.opendirSync(dir)
      while(!expired()){
        const entry=handle.readSync()
        if(!entry)break
        if(++entries>6000){stop=limited=true;break}
        if(entry.isDirectory()){
          if(deep===true)visit(path.join(dir,entry.name),depth+1)
        }else if(entry.isFile()&&readable(entry.name)&&entry.name.toLowerCase().includes(needle)){
          visit(path.join(dir,entry.name),depth+1)
        }
      }
    }catch{limited=true}finally{handle?.closeSync()}
  }
  items.sort((a,b)=>(b.score||0)-(a.score||0)||(b.hits||0)-(a.hits||0)||b.mtimeMs-a.mtimeMs||a.path.localeCompare(b.path))
  return result()
}
module.exports={readable,list,read}
