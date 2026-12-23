'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
const {newer,verify}=require('./update.cjs')
const idPattern=/^build-[0-9a-f-]{36}$/
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
// The base launcher and its verifier change only through the full installer.
const assets=['lucide/dist/umd/lucide.min.js','fflate/umd/index.js','pdfjs-dist/build/pdf.min.mjs','pdfjs-dist/build/pdf.worker.min.mjs']
function info(base){
  const file=path.join(base,'runtime.json')
  if(!fs.existsSync(file))return null
  const {runtime,version}=JSON.parse(fs.readFileSync(file,'utf8'))
  const root=path.join(base,'.daylog-updates')
  const pointer=path.join(root,'active.json')
  if(fs.existsSync(root)&&!fs.lstatSync(root).isDirectory())throw Error('更新目录无效')
  let state={}
  if(fs.existsSync(pointer)){
    const saved=JSON.parse(fs.readFileSync(pointer,'utf8'))
    if(saved.base===version)state=saved
  }
  function save(data){
    const tmp=path.join(root,crypto.randomUUID()+'.tmp')
    fs.writeFileSync(tmp,JSON.stringify({...data,base:version}),{flag:'wx',flush:true})
    fs.renameSync(tmp,pointer)
  }
  return {root,runtime,version,state,save}
}
function compatible(base,offer){
  if(!offer?.patch||offer.setup)return false
  try{
    const i=info(base)
    return !!i&&offer.patch.runtime===i.runtime&&i.state.failed!==offer.version&&
      offer.patch.bytes<offer.bytes&&assets.every(f=>fs.existsSync(path.join(base,'node_modules',f)))
  }catch{return false}
}
function filePath(relative){
  if(!/^(?:(?:ui|plugins|lib|tests)\/[a-zA-Z0-9_.-]+|main\.cjs|preload\.cjs|package\.json)$/.test(relative)||
    /(?:^|\/)\.{1,2}$/.test(relative))throw Error('增量文件路径无效')
  return relative
}
function unpack(base,zip){
  const {unzipSync}=require(path.join(base,'node_modules/fflate/umd/index.js'))
  let size=0
  return unzipSync(zip,{filter:f=>{
    filePath(f.name)
    size+=f.originalSize
    if(!Number.isSafeInteger(size)||size>32*1024*1024)throw Error('应用包过大')
    return true
  }})
}
function match(base,manifest,zip){
  const {version,runtime}=info(base)
  const offer=verify(manifest,version,fs.readFileSync(path.join(base,'lib/publisher.pem')))
  if(!offer?.patch||offer.patch.runtime!==runtime||offer.patch.bytes!==zip.length||offer.patch.sha256!==sha(zip))throw Error('增量包校验失败')
  const files=unpack(base,zip)
  const pkg=JSON.parse(Buffer.from(files['package.json']).toString())
  if(!files['main.cjs']||!files['ui/index.html']||pkg.version!==offer.version)throw Error('应用版本不一致')
  return {files,version:offer.version}
}
// Build a complete, isolated application tree before making it eligible to run.
// Native modules resolve from the base installation. Only renderer assets need
// local copies because the HTML references them by relative URL.
function stage(base,offer,zip){
  if(!compatible(base,offer))throw Error('运行环境不匹配')
  const {files,version}=match(base,offer.manifest,zip)
  if(offer.version!==version)throw Error('版本已变化')
  const {root,state,save}=info(base)
  const id='build-'+crypto.randomUUID(),dir=path.join(root,id)
  fs.mkdirSync(root,{recursive:true})
  fs.mkdirSync(dir)
  try{
    for(const [name,data] of Object.entries(files)){
      const file=path.join(dir,filePath(name))
      fs.mkdirSync(path.dirname(file),{recursive:true})
      fs.writeFileSync(file,data,{flag:'wx'})
    }
    for(const asset of assets){
      const name=path.join('node_modules',asset)
      fs.mkdirSync(path.dirname(path.join(dir,name)),{recursive:true})
      fs.copyFileSync(path.join(base,name),path.join(dir,name))
    }
    fs.writeFileSync(path.join(dir,'bundle.zip'),zip)
    fs.writeFileSync(path.join(dir,'latest.json'),offer.manifest)
    return {arm:()=>save({...state,pending:id,failed:version}),cancel:()=>{
      save(state)
      fs.rmSync(dir,{recursive:true,force:true})
    }}
  }catch(e){fs.rmSync(dir,{recursive:true,force:true});throw e}
}
function select(base,restarting){
  const i=info(base)
  if(!i)return
  const {root,state,save}=i
  if(!fs.existsSync(root))return
  // Until the new window loads, the next regular launch still uses the last
  // known working tree. A failed first launch selects the full installer next.
  const pending=restarting&&state.pending
  if(state.pending)save({...state,pending:undefined})
  for(const id of [pending,state.active]){
    if(!idPattern.test(id))continue
    try{
      const dir=path.join(root,id)
      const file=path.join(dir,'bundle.zip')
      if(!fs.lstatSync(dir).isDirectory()||!fs.lstatSync(file).isFile()||fs.statSync(file).size>16*1024*1024||
         fs.statSync(path.join(dir,'latest.json')).size>16384)continue
      const {files,version}=match(base,fs.readFileSync(path.join(dir,'latest.json'),'utf8'),fs.readFileSync(file))
      if(id===pending&&(!newer(version,state.version||i.version)||version!==state.failed))continue
      if(id===state.active&&version!==state.version)continue
      for(const [name,data] of Object.entries(files)){
        if(!fs.readFileSync(path.join(dir,name)).equals(data))throw Error('应用文件已改变')
      }
      return {entry:path.join(dir,'main.cjs'),commit(){
        if(id===pending)save({active:id,version})
        for(const f of fs.readdirSync(root)){
          if(f===id||!idPattern.test(f))continue
          const old=path.join(root,f)
          if(fs.lstatSync(old).isDirectory()&&fs.existsSync(path.join(old,'bundle.zip')))
            fs.rmSync(old,{recursive:true,force:true})
        }
      }}
    }catch{continue}
  }
}
module.exports={compatible,stage,select,filePath}
