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
function below(parent,child){
  const rel=path.relative(parent,child)
  return !!rel&&!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
}
function covers(parent,child){
  return below(parent,child)&&path.relative(parent,child).split(path.sep)
    .every(part=>!part.startsWith('.')&&!ignored.has(part.toLowerCase()))
}
function gitEnv(){
  return {...Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^GIT_/i.test(k))),
    GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}
}
function repository(folder){
  if(!fs.existsSync(path.join(folder,'.git')))return false
  try{
    const git=process.platform==='win32'?require('./windows-paths.cjs').gitPath():'git'
    if(!git)return false
    const root=require('node:child_process').execFileSync(git,['-C',folder,'rev-parse','--show-toplevel'],
      {env:gitEnv(),encoding:'utf8',timeout:4000,windowsHide:true,stdio:['ignore','pipe','pipe']}).replace(/\r?\n$/,'')
    return path.isAbsolute(root)&&canonical(root)===canonical(folder)
  }catch{return false}
}
function planRoots(conf,type,paths,recursive=true,blocked=[]){
  if(!Object.hasOwn(types,type)||!Array.isArray(paths)||!paths.length)throw Error('请选择目录')
  const existing=Object.entries(conf).filter(([id,s])=>kind(id)===type&&s.path)
    .map(([,s])=>({path:canonical(s.path),recursive:!!s.recursive}))
  const accepted=[],skipped=[]
  const tree=type==='folder'&&recursive
  const candidates=paths.map(p=>{
    if(!path.isAbsolute(p)||!fs.lstatSync(p).isDirectory())throw Error('请选择本机真实目录，不能选择链接')
    const folder=fs.realpathSync.native(p)
    if(protectedPath(folder,blocked))throw Error('不能连接拾光数据目录')
    return folder
  })
  if(tree)candidates.sort((a,b)=>a.length-b.length)
  for(const folder of candidates){
    const p=normalized(folder)
    const same=existing.find(r=>r.path===p)
    const parent=type==='folder'&&existing.find(r=>r.recursive&&covers(r.path,p))
    const child=tree&&existing.find(r=>covers(p,r.path))
    if(same)skipped.push(folder+' · 已连接或重复选择')
    else if(parent)skipped.push(folder+' · 已包含在 '+parent.path+' 的同步范围内')
    else if(child)skipped.push(folder+' · 与已连接的 '+child.path+' 重叠，可改为仅同步顶层')
    else if(type==='git'&&!repository(folder))skipped.push(folder+' · 请选择 Git 仓库根目录')
    else{
      accepted.push(folder)
      existing.push({path:p,recursive:tree})
    }
  }
  return {accepted,skipped}
}
function connectRoots(conf,type,paths,recursive,blocked=[]){
  const {accepted,skipped}=planRoots(conf,type,paths,recursive,blocked)
  if(skipped.length)throw Error(skipped.join('\n'))
  const next={...conf},keys=[]
  for(const folder of accepted){
    const id=next[type]?type+':'+randomUUID():type
    next[id]={path:folder,enabled:true,recursive:type==='folder'&&recursive!==false}
    keys.push(id)
  }
  return {next,keys}
}
const ignored=new Set(['node_modules','__pycache__','venv','dist','build','coverage','target','$recycle.bin','system volume information'])
let win
// WIN32_FIND_DATAW contains the timestamp, avoiding one stat call per file.
function* windowsEntries(dir,pause){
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
      if(pause())yield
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
// Each cached node holds only names, mtimes and the count under that directory.
// A missing branch means a complete walk. An empty map means list this directory
// and reuse all known child directories. A null child forces a whole subtree.
function scanFolder(root,options){
  return folderSteps(root,options).next().value
}
function* folderSteps(root,{recursive=true,blocked=[],emit,previous,changes,onSkip,pause=()=>false}={}){
  const skip=new Set(blocked.filter(Boolean).map(canonical))
  const base=fs.realpathSync.native(root)
  for(const folder of skip){
    const rel=path.relative(folder,canonical(base))
    if(!rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)))throw Error('无法同步拾光数据目录')
  }
  const rows=[],started=Date.now()
  let visited=0,skipped=0,writeMs=0,listed=0,changed=0
  const add=emit||((row)=>rows.push(row))
  function* walk(dir,prior,branch){
    if(pause(true))yield
    const full=path.join(base,dir)
    let entries
    try{
      if(skip.has(normalized(full)))return
      listed++
      if(process.platform==='win32')entries=yield* windowsEntries(full,pause)
      else{
        if(dir&&(!fs.lstatSync(full).isDirectory()||fs.realpathSync.native(full)!==full))return
        entries=fs.readdirSync(full,{withFileTypes:true}).filter(f=>f.isDirectory()||f.isFile()).map(f=>({name:f.name,dir:f.isDirectory()}))
      }
    }catch(e){if(!dir)throw e;skipped++;onSkip?.(dir);return}
    const index={files:new Map(),dirs:new Map(),count:0}
    for(const f of entries){
      if(pause())yield
      if(++visited>1000000||Date.now()-started-writeMs>45000)throw Error('目录过大，请分开连接子目录。已保留上次记录')
      if(f.name.startsWith('.'))continue
      if(f.dir){
        if(!recursive||ignored.has(f.name.toLowerCase()))continue
        const old=prior?.dirs.get(f.name),name=normalized(f.name)
        const child=old&&branch&&!branch.has(name)?old:yield* walk(path.join(dir,f.name),old,branch?.get(name))
        if(child){index.dirs.set(f.name,child);index.count+=child.count}
        continue
      }
      let ts=f.ts
      if(ts===undefined){
        try{ts=Math.floor(fs.lstatSync(path.join(full,f.name)).mtimeMs)}catch{skipped++;onSkip?.(dir);continue}
      }
      if(!f.name.trim()||!Number.isSafeInteger(ts)||!Number.isFinite(+new Date(ts))){skipped++;onSkip?.(dir);continue}
      index.files.set(f.name,ts)
      index.count++
      if(prior?.files.get(f.name)===ts)continue
      const before=Date.now()
      add({ts,title:f.name,detail:path.join(path.basename(base),dir),key:[path.join(dir,f.name),ts]})
      writeMs+=Date.now()-before
      changed++
    }
    return index
  }
  const index=yield* walk('',previous,changes)
  return {rows,found:index.count,skipped,index,listed,changed}
}
module.exports={gitEnv,repository,below,planRoots,kind,rootNames,connectRoots,scanFolder,folderSteps,ignored,normalized}
