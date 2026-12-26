'use strict'
const fs=require('node:fs'),path=require('node:path')
const {isDeepStrictEqual,promisify}=require('node:util')
const {inside,transfer,plan}=require('./transfer.cjs')
const {lstat,readdir,copyFile,mkdir}=fs.promises
const realpath=promisify(fs.realpath.native)
const schema=require('../ui/file-schema.js')
function safeName(s){
  if(!s||s.length>255||/[<>:"/\\|?*\x00-\x1f]|[. ]$/.test(s)||/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(s))throw Error('名称无效，请检查命名规则')
  return s
}
const stamp=st=>[st.dev,st.ino,st.size,st.mtimeNs].join('/')
const month=d=>d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')
function local(input){
  if(typeof input!=='string'||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(input)||!path.isAbsolute(input))throw Error('请填写本机绝对路径')
  if(process.platform==='win32'){
    if(!/^[a-z]:[\\/]/i.test(input)||input.slice(2).includes(':')||!require('./desktop.cjs').drives().includes(path.parse(path.resolve(input)).root.toUpperCase()))throw Error('请选择本地固定磁盘')
    if(input.slice(3).split(/[\\/]/).some(part=>/[. ]$/.test(part)))throw Error('请填写完整路径，不能包含相对目录或尾随空格')
  }
  return path.resolve(input)
}
function paths(spec,values={},required=false){
  schema.fields(spec)
  const keys=schema.operations[spec.operation].paths
  if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(k=>!keys.includes(k)))throw Error('路径参数无效')
  const out={}
  for(const key of keys){
    if(values[key])out[key]=local(values[key])
    else if(required)throw Error('请选择'+schema.params[key].label)
  }
  return out
}
async function inspect(p,dir){
  const st=await lstat(p,{bigint:true})
  if((dir?!st.isDirectory():!st.isFile())||path.relative(p,await realpath(p)))throw Error('路径包含链接、类型不符或已变化，请选择普通文件或文件夹')
  return st
}
function report(tool,files,bytes){
  const label=files.length+' 个文件 · '+bytes+' 字节'
  if(tool.operation==='stats'){
    const counts=new Map()
    for(const f of files){
      const key=tool.breakdown==='directory'?path.dirname(f.rel):tool.breakdown==='month'?month(f.modified):path.extname(f.rel).toLowerCase()||'无扩展名'
      const row=counts.get(key)||{count:0,size:0}
      row.count++;row.size+=f.size;counts.set(key,row)
    }
    return [label,...[...counts].map(([k,v])=>k+'  '+v.count+' 个  '+v.size+' 字节')].join('\n')
  }
  const order=tool.order
  files.sort((a,b)=>(order==='recent'?b.modified-a.modified:order==='size'?b.size-a.size:0)||a.rel.localeCompare(b.rel,'zh-CN',{numeric:true}))
  return [...(tool.rowsOnly?[]:[label]),...files.map(f=>tool.format==='absolute'?f.file:tool.format==='name'?path.basename(f.rel):
    tool.format==='detail'?[f.rel,f.size+' 字节',f.modified.toLocaleString('zh-CN')].join('\t'):f.rel)].join('\n')
}
async function prepare(tool,source,parent,blocked=[]){
  const {operation,scope,extensions=[],prefix='',suffix='',groupBy='none'}=tool
  const op=schema.operations[operation]
  if(!Object.hasOwn(schema.operations,operation))throw Error('不支持的文件操作')
  const tree=tool.source==='folder',matched=scope==='matched',copy=operation==='copy',trash=operation==='delete'
  const whole=tree&&!matched&&['move','delete','rename'].includes(operation)
  const sourcePath=local(source)
  const parentPath=op.paths.includes('parent')?local(parent):operation==='rename'?path.dirname(sourcePath):null
  // Resolve using the same native API as transfer.plan and protected roots.
  const from=fs.realpathSync.native(sourcePath)
  const folder=parentPath?fs.realpathSync.native(parentPath):null
  const roots=blocked.filter(Boolean).map(r=>fs.existsSync(r)?fs.realpathSync.native(r):path.resolve(r))
  if(!path.basename(from)||tree&&folder&&inside(from,folder))throw Error('不能选择磁盘根目录或操作到自身及子目录')
  if(roots.some(r=>inside(r,from)||tree&&inside(from,r)||folder&&inside(r,folder)))throw Error('不能使用系统、拾光程序或数据目录')
  if(path.relative(sourcePath,from)||folder&&path.relative(parentPath,folder))throw Error('路径包含链接或别名，请使用浏览按钮重新选择')
  const rootStat=await inspect(from,tree)
  const folderStat=folder?await inspect(folder,true):null
  const names=new Set(),dirs=new Set(),files=[],snapshot=[]
  const filter=extensions.length||tool.contains||tool.exclude||tool.minKB||tool.maxKB
  if(matched&&!filter)throw Error('请填写筛选条件')
  let bytes=0
  function addFile(file,st){
    const name=path.basename(file),ext=path.extname(name),size=Number(st.size)
    if(extensions.length&&!extensions.includes(ext.slice(1).toLowerCase()))return
    if(tool.contains&&!name.toLowerCase().includes(tool.contains.toLowerCase()))return
    if(tool.exclude&&name.toLowerCase().includes(tool.exclude.toLowerCase()))return
    if(tool.minKB&&size<tool.minKB*1024||tool.maxKB&&size>tool.maxKB*1024)return
    const rel=tree?path.relative(from,file):name
    let out=rel
    if(copy||matched&&!trash){
      const base=safeName(prefix+path.basename(name,ext)+suffix+ext)
      const group=groupBy==='extension'?safeName(ext.slice(1).toLowerCase()||'无扩展名'):groupBy==='month'?month(st.mtime):''
      out=path.join(group,path.dirname(rel),base)
      const key=out.toLowerCase()
      if(names.has(key))throw Error('多个文件同名，请调整规则')
      names.add(key)
      let d=path.dirname(out)
      while(d!=='.'&&!dirs.has(d)){dirs.add(d);d=path.dirname(d)}
    }
    bytes+=size
    files.push({file,rel,out,stamp:stamp(st),size,modified:st.mtime})
  }
  async function walk(dir){
    snapshot.push([dir,stamp(await inspect(dir,true))])
    const entries=await readdir(dir,{withFileTypes:true})
    for(const entry of entries.sort((a,b)=>a.name.localeCompare(b.name))){
      const file=path.join(dir,entry.name)
      if(entry.isSymbolicLink())throw Error('目录含链接，未执行文件操作')
      if(entry.isDirectory()){
        if(!whole&&tool.recursive===false)continue
        if(copy&&!filter&&groupBy==='none')dirs.add(path.relative(from,file))
        await walk(file)
      }else addFile(file,await inspect(file,false))
    }
  }
  if(tree)await walk(from)
  else addFile(from,rootStat)
  if(op.effect==='read')return {text:report(tool,files,bytes)}
  if(filter&&!files.length)throw Error('没有匹配的文件，未执行操作')
  const to=trash?null:path.join(folder,safeName(operation==='rename'?tool.newName:tree?path.basename(from):files[0].out))
  if(to){
    if(!inside(folder,to)||roots.some(r=>inside(r,to)||tree&&inside(to,r)))throw Error('目标位置无效')
    if(operation==='rename'&&!path.relative(from,to))throw Error('请使用不同的名称，暂不支持仅修改大小写')
    if(fs.lstatSync(to,{throwIfNoEntry:false}))throw Error('目标已有同名文件或目录，请选择其他位置')
    if([...dirs].some(d=>names.has(d.toLowerCase())))throw Error('文件与目录同名，请调整命名规则')
  }
  return {tool,from,folder,to,tree,matched,files,bytes,dirs:[...dirs].sort((a,b)=>a.length-b.length),
    snapshot,folderId:folderStat&&String(folderStat.ino),blocked}
}
let moveFileEx
async function move(from,to,dir,blocked){
  if(process.platform!=='win32')throw Error('移动与重命名仅支持 Windows')
  if(dir&&path.parse(from).root.toLowerCase()!==path.parse(to).root.toLowerCase()){
    const current=plan(from,path.dirname(to),blocked)
    if(current.from!==from||current.to!==to)throw Error('路径已变化，请重新预览')
    return transfer(current,blocked)
  }
  // MOVEFILE_COPY_ALLOWED only for files. Never use REPLACE_EXISTING.
  moveFileEx??=require('koffi').load('kernel32.dll').func('int __stdcall MoveFileExW(str16,str16,uint32_t)')
  const ok=await new Promise((resolve,reject)=>moveFileEx.async(from,to,dir?0:2,(err,rc)=>err?reject(err):resolve(rc)))
  if(!ok||fs.existsSync(from)||!fs.existsSync(to))throw Error('移动未完成，请检查重名、文件占用和两处位置')
}
async function execute(job,alive=()=>true,trashItem){
  const {tool,from,folder,to,tree,matched,files,dirs,blocked}=job
  const check=()=>{if(!alive())throw Error('账户已变化')}
  check()
  const fresh=await prepare(tool,from,folder,blocked)
  if(!isDeepStrictEqual(job,fresh))throw Error('源文件或目录已变化，请重新预览')
  check()
  const copy=tool.operation==='copy',trash=tool.operation==='delete'
  if(trash&&typeof trashItem!=='function')throw Error('回收站不可用')
  if(!copy&&!matched){
    if(trash)await trashItem(from)
    else await move(from,to,tree,blocked)
    return to
  }
  let done=0
  try{
    if(tree&&!trash){
      await mkdir(to)
      for(const dir of dirs){
        const child=path.join(to,dir)
        await inspect(path.dirname(child),true)
        check()
        await mkdir(child)
      }
    }
    for(const item of files){
      const dest=trash?null:tree?path.join(to,item.out):to
      if(dest)await inspect(path.dirname(dest),true)
      if(stamp(await inspect(item.file,false))!==item.stamp)throw Error('源文件已变化')
      check()
      if(copy)await copyFile(item.file,dest,fs.constants.COPYFILE_EXCL)
      else if(trash)await trashItem(item.file)
      else await move(item.file,dest,false,blocked)
      done++
    }
  }catch(e){throw Error('操作中断，已完成 '+done+' / '+files.length+' 个文件。'+(e.code?'请检查文件占用、权限或重名。':e.message))}
  return to
}
async function* chunks(file,blocked,source={}){
  await prepare({source:'file',operation:'list'},file,null,blocked)
  const before=stamp(await inspect(file,false))
  if(source.stamp&&source.stamp!==before)throw Error('文件已变化，请重新选择')
  source.stamp=before
  const handle=await fs.promises.open(file,'r')
  try{
    const stat=await handle.stat({bigint:true})
    if(!stat.isFile()||stamp(stat)!==before)throw Error('文件已变化，请重新选择')
    let offset=0
    while(offset<stat.size){
      const buffer=Buffer.allocUnsafe(65536)
      const {bytesRead}=await handle.read(buffer,0,Math.min(buffer.length,Number(stat.size)-offset),offset)
      if(!bytesRead)throw Error('文件已变化，请重新选择')
      offset+=bytesRead
      yield buffer.subarray(0,bytesRead)
    }
    if(stamp(await handle.stat({bigint:true}))!==before)throw Error('文件已变化，请重新选择')
  }finally{await handle.close()}
}
async function readText(file,blocked){
  let result=''
  for await(const part of require('./tool-stream.cjs').decode(chunks(file,blocked),()=>{})){
    result+=part
    if(result.length>2000000)throw Error('该分支需要完整文本，超出工作流单步容量。请将读取文件直接连接到文本工具。')
  }
  return result
}
module.exports={local,paths,prepare,execute,readText,chunks}
