'use strict'
const fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const types={folder:'文件夹',git:'Git'}
const kind=id=>/^(folder|git)(?::[0-9a-f-]{36})?$/.exec(id)?.[1]
const normalized=p=>process.platform==='win32'?p.toLowerCase():p
const canonical=p=>normalized(fs.existsSync(p)?fs.realpathSync.native(p):path.resolve(p))
function rootNames(conf){
  const names={}
  for(const [id,item] of Object.entries(conf)){
    const type=kind(id)
    if(!type||!item.path)continue
    const name=path.basename(item.path)||item.path
    const same=Object.keys(conf).some(k=>k!==id&&kind(k)===type&&conf[k].path&&normalized(path.basename(conf[k].path))===normalized(name))
    names[id]=types[type]+' · '+(same?path.basename(path.dirname(item.path))+'/'+name:name)
    if(Object.values(names).filter(n=>n===names[id]).length>1)names[id]+=' · '+id.slice(-5)
  }
  return names
}
function protectedPath(folder,blocked){
  return blocked.some(root=>{
    const rel=path.relative(canonical(root),canonical(folder))
    return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))
  })
}
function connectRoots(conf,type,paths,recursive,blocked=[]){
  if(!Object.hasOwn(types,type)||!Array.isArray(paths)||!paths.length)throw Error('请选择目录')
  const next={...conf},keys=[]
  const seen=new Set(Object.entries(conf).filter(([id,s])=>kind(id)===type&&s.path).map(([,s])=>canonical(s.path)))
  for(const p of paths){
    if(!path.isAbsolute(p)||!fs.lstatSync(p).isDirectory())throw Error('请选择本机真实目录，不能选择链接')
    const folder=fs.realpathSync.native(p)
    if(protectedPath(folder,blocked))throw Error('不能连接拾光数据目录')
    if(seen.has(normalized(folder)))throw Error('该目录已连接或重复选择：'+folder)
    if(type==='git'&&!fs.existsSync(path.join(folder,'.git')))throw Error('请选择 Git 仓库根目录：'+folder)
    seen.add(normalized(folder))
    const id=next[type]?type+':'+randomUUID():type
    next[id]={path:folder,enabled:true,recursive:type==='folder'&&recursive===true}
    keys.push(id)
  }
  return {next,keys}
}
const ignored=new Set(['node_modules','__pycache__','venv','dist','build','coverage','target','$recycle.bin','system volume information'])
let win
// WIN32_FIND_DATAW contains the timestamp, avoiding one stat call per file.
function windowsEntries(dir){
  if(!win){
    const dll=require('koffi').load('kernel32.dll')
    win={
      first:dll.func('intptr_t __stdcall FindFirstFileW(str16, void *)'),
      next:dll.func('int __stdcall FindNextFileW(intptr_t, void *)'),
      close:dll.func('int __stdcall FindClose(intptr_t)'),
      attributes:dll.func('uint32_t __stdcall GetFileAttributesW(str16)'),
      error:dll.func('uint32_t __stdcall GetLastError()')
    }
  }
  const p=path.toNamespacedPath(dir)
  if(win.attributes(p)&0x400)throw Error('不能读取链接或不可用的目录')
  const buf=Buffer.alloc(592),list=[]
  const h=win.first(path.join(p,'*'),buf)
  if(Number(h)===-1){
    if(win.error()===2)return []
    throw Error('无法读取文件夹')
  }
  try{
    do{
      const attr=buf.readUInt32LE(0)
      if(attr&0x406)continue // hidden, system or reparse point
      const name=buf.toString('utf16le',44,564).split('\0',1)[0]
      if(name.startsWith('.'))continue
      const ts=Number(buf.readBigUInt64LE(20)/10000n)-11644473600000
      list.push({name,dir:!!(attr&16),ts})
    }while(win.next(h,buf))
    if(win.error()!==18)throw Error('枚举目录中断')
  }finally{win.close(h)}
  return list
}
function scanFolder(root,{recursive=true,blocked=[]}={}){
  const skip=new Set(blocked.filter(Boolean).map(canonical))
  const base=fs.realpathSync.native(root)
  for(const folder of skip){
    const rel=path.relative(folder,canonical(base))
    if(!rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)))throw Error('无法同步拾光数据目录')
  }
  const stack=[''],rows=[],started=Date.now()
  let visited=0,skipped=0,found=0
  const trim=()=>{rows.sort((a,b)=>b.ts-a.ts||a.key[0].localeCompare(b.key[0]));rows.length=Math.min(rows.length,10000)}
  while(stack.length){
    const dir=stack.pop(),full=path.join(base,dir)
    let entries
    try{
      if(skip.has(normalized(full)))continue
      if(process.platform==='win32')entries=windowsEntries(full)
      else{
        if(dir&&(!fs.lstatSync(full).isDirectory()||fs.realpathSync.native(full)!==full))continue
        entries=fs.readdirSync(full,{withFileTypes:true}).filter(f=>f.isDirectory()||f.isFile()).map(f=>({name:f.name,dir:f.isDirectory()}))
      }
    }catch(e){if(!dir)throw e;skipped++;continue}
    for(const f of entries){
      if(++visited>1000000||Date.now()-started>45000)throw Error('目录过大，请分开连接子目录。已保留上次记录')
      if(f.name.startsWith('.'))continue
      const rel=path.join(dir,f.name)
      if(f.dir){
        if(recursive&&!ignored.has(f.name.toLowerCase()))stack.push(rel)
        continue
      }
      let ts=f.ts
      if(ts===undefined){
        try{ts=Math.floor(fs.lstatSync(path.join(base,rel)).mtimeMs)}catch{skipped++;continue}
      }
      if(!f.name.trim()||!Number.isSafeInteger(ts)){skipped++;continue}
      rows.push({ts,title:f.name,detail:path.join(path.basename(base),dir),key:[rel,ts]})
      found++
      if(rows.length>=20000)trim()
    }
  }
  trim()
  return {rows,found,skipped}
}
module.exports={kind,rootNames,connectRoots,scanFolder}
