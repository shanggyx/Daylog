'use strict'
const fs=require('node:fs'),path=require('node:path')
const {directory,inside}=require('./transfer.cjs')
const {lstat,realpath,readdir,copyFile,mkdir}=fs.promises
function safeName(s){
  if(!s||s.length>255||/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(s)||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))throw Error('副本名称无效，请检查工具的命名规则')
  return s
}
const stamp=st=>[st.dev,st.ino,st.size,st.mtimeNs].join('/')
const month=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')
function local(p){
  if(process.platform==='win32'&&(!/^[a-z]:\\/i.test(p)||p.slice(2).includes(':')))throw Error('仅支持本地磁盘')
}
async function inspect(p,dir){
  const st=await lstat(p,{bigint:true})
  if((dir?!st.isDirectory():!st.isFile())||path.relative(p,await realpath(p)))throw Error('路径包含链接或已变化，请选择普通文件或文件夹')
  return st
}
async function prepare(tool,source,parent,blocked=[]){
  const tree=tool.source==='folder',writing=tool.operation==='copy'
  local(source)
  if(writing)local(parent)
  if(!tree)await inspect(source,false)
  const from=tree?directory(source):await realpath(source)
  const folder=writing?directory(parent):null
  local(from)
  if(folder)local(folder)
  const rootName=path.basename(from)
  const roots=blocked.filter(Boolean).map(r=>fs.existsSync(r)?fs.realpathSync.native(r):path.resolve(r))
  if(tree&&(!rootName||folder&&inside(from,folder)))throw Error('不能选择磁盘根目录或复制到自身及子目录')
  if(roots.some(r=>inside(r,from)||tree&&inside(from,r)||folder&&inside(r,folder)))throw Error('不能使用系统、拾光程序或数据目录')
  const names=new Set(),dirs=new Set(),files=[]
  const filter=tool.extensions.length||tool.contains
  let bytes=0
  function addFile(file,st){
    const name=path.basename(file),ext=path.extname(name)
    if(tool.extensions.length&&!tool.extensions.includes(ext.slice(1).toLowerCase()))return
    if(tool.contains&&!name.toLowerCase().includes(tool.contains.toLowerCase()))return
    const rel=tree?path.relative(from,file):name
    let out=rel
    if(writing){
      const base=safeName(tool.prefix+path.basename(name,ext)+tool.suffix+ext)
      const group=tool.groupBy==='extension'?safeName(ext.slice(1).toLowerCase()||'无扩展名'):tool.groupBy==='month'?month(st.mtime):''
      out=path.join(group,path.dirname(rel),base)
      const key=out.toLowerCase()
      if(names.has(key))throw Error('多个副本同名，请调整规则')
      names.add(key)
      let d=path.dirname(out)
      while(d!=='.'&&!dirs.has(d)){dirs.add(d);d=path.dirname(d)}
    }
    bytes+=Number(st.size)
    files.push({file,rel,out,stamp:stamp(st),size:Number(st.size)})
  }
  async function walk(dir){
    await inspect(dir,true)
    for(const entry of await readdir(dir,{withFileTypes:true})){
      const file=path.join(dir,entry.name)
      if(entry.isSymbolicLink())throw Error('目录含链接，未执行文件操作')
      if(entry.isDirectory()){
        if(!tool.recursive)continue
        if(writing&&!filter&&tool.groupBy==='none')dirs.add(path.relative(from,file))
        await walk(file)
      }else addFile(file,await inspect(file,false))
    }
  }
  if(tree)await walk(from)
  else addFile(from,await inspect(from,false))
  if(!writing){
    const header=files.length+' 个文件 · '+bytes+' 字节'
    const counts=new Map()
    for(const f of files){
      const ext=path.extname(f.rel).toLowerCase()||'无扩展名'
      const row=counts.get(ext)||{count:0,size:0}
      row.count++;row.size+=f.size;counts.set(ext,row)
    }
    const rows=tool.operation==='stats'?[...counts].map(([k,v])=>k+'  '+v.count+' 个  '+v.size+' 字节'):files.map(f=>f.rel)
    return {text:[header,...rows].join('\n')}
  }
  if(filter&&!files.length)throw Error('没有匹配的文件，未创建副本')
  const to=path.join(folder,tree?safeName(rootName):files[0].out)
  if(!inside(folder,to)||roots.some(r=>inside(r,to)))throw Error('目标位置无效')
  if(fs.lstatSync(to,{throwIfNoEntry:false}))throw Error('目标已有同名文件或目录，请选择其他位置')
  if([...dirs].some(d=>names.has(d.toLowerCase())))throw Error('文件与目录同名，请调整命名规则')
  return {from,folder,to,tree,files,bytes,dirs:[...dirs].sort((a,b)=>a.length-b.length)}
}
async function execute(job,alive=()=>true){
  const {from,folder,to,tree,files,dirs}=job
  const check=()=>{if(!alive())throw Error('账户已变化')}
  check()
  if(directory(folder)!==folder||tree&&directory(from)!==from)throw Error('目录已变化，请重新选择')
  if(tree){
    try{await mkdir(to)}
    catch(e){throw Error(e.code==='EEXIST'?'目标已有同名目录，未覆盖':'无法创建目标目录，请检查权限和可用空间')}
  }
  try{
    for(const dir of dirs){
      check()
      const child=path.join(to,dir)
      await inspect(path.dirname(child),true)
      await mkdir(child)
    }
    for(const item of files){
      const dest=tree?path.join(to,item.out):to
      await inspect(path.dirname(dest),true)
      if(stamp(await inspect(item.file,false))!==item.stamp)throw Error('源文件已变化')
      check()
      await copyFile(item.file,dest,fs.constants.COPYFILE_EXCL)
    }
  }catch(e){throw Error('复制未完成，原件已保留。请检查目标位置，可能已有部分副本。'+(e.code?'':e.message))}
  return to
}
module.exports={prepare,execute}
