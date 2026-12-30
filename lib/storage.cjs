const fs=require('node:fs'),path=require('node:path')
const {DatabaseSync,backup}=require('node:sqlite')
const {randomUUID,createHash}=require('node:crypto')
const fsp=fs.promises
const pointer=home=>path.join(home,'daylog-storage.json')
const dbName=/^(daylog|(?:workspace|vault)-[0-9a-f-]{36})\.sqlite$/
const fileId=/^[0-9a-f-]{36}$/
const quotas={files:32*1024**3,videos:64*1024**3}
const limits={files:500*1024**2,videos:1024**3}

function rootFor(home){
  const file=pointer(home)
  const stat=fs.lstatSync(file,{throwIfNoEntry:false})
  if(!stat)return home
  let root
  try{
    if(!stat.isFile()||stat.isSymbolicLink())throw Error()
    const saved=JSON.parse(fs.readFileSync(file,'utf8'))
    root=saved.root
    if(!path.isAbsolute(root)||!saved.key||fs.readFileSync(path.join(root,'.daylog-id'),'utf8')!==saved.key||
      !fs.statSync(path.join(root,'daylog.sqlite')).isFile())throw Error()
    return root
  }catch{
    const location=typeof root==='string'&&path.isAbsolute(root)?root:file
    throw Error('原存储目录或配置不可用，请检查磁盘、路径和访问权限。已保留原有数据设置。\n'+location)
  }
}
function dbFiles(root){
  return fs.readdirSync(root).filter(s=>dbName.test(s)).map(name=>{
    const file=path.join(root,name)
    if(!fs.lstatSync(file).isFile())throw Error('数据文件必须为本机普通文件')
    return file
  })
}
function workspaceFiles(current){
  if(!dbName.test(path.basename(current)))return [current]
  return dbFiles(path.dirname(current))
}
function sealed(db){return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='inventory'").get()}
function hasMedia(db){
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='attachments'").get()
}
function usage(current,db,pending){
  const used={files:0,videos:0}
  for(const file of workspaceFiles(current)){
    const source=file===current?db:new DatabaseSync(file,{readOnly:true})
    try{
      if(sealed(source)){
        const row=source.prepare('SELECT sum(size*video) videos,sum(size*(1-video)) files FROM inventory').get()
        used.videos+=row.videos||0;used.files+=row.files||0
        continue
      }
      if(!hasMedia(source))continue
      const row=source.prepare("SELECT COALESCE(SUM(CASE WHEN mime LIKE 'video/%' THEN size ELSE 0 END),0) AS videos, COALESCE(SUM(size),0) AS total FROM attachments").get()
      used.videos+=row.videos
      used.files+=row.total-row.videos
    }finally{if(source!==db)source.close()}
  }
  for(const item of pending.values())used[item.group]+=item.size
  return {used,quotas,limits}
}
function checkSize(group,size,used){
  const video=group==='videos'
  if(!Number.isSafeInteger(size)||size<1||size>limits[group])throw Error(video?'单个视频须大于 0 且不超过 1 GB':'单个文件或图片须大于 0 且不超过 500 MB')
  if(used[group]+size>quotas[group])throw Error(video?'视频总容量不能超过 64 GB':'文件和图片合计不能超过 32 GB')
}
async function hash(file){
  const h=createHash('sha256')
  for await(const chunk of fs.createReadStream(file))h.update(chunk)
  return h.digest('hex')
}
async function copyWorkspace(root,folder,progress=()=>{},activate){
  const parent=await fsp.realpath(folder)
  if(process.platform==='win32'&&!/^[A-Za-z]:\\/.test(parent))throw Error('请选择本地磁盘目录')
  const files=dbFiles(root)
  if(!files.includes(path.join(root,'daylog.sqlite')))throw Error('缺少账户库')
  const plan=[]
  let total=0,done=0
  for(const file of files){
    const media=file+'.media'
    if(fs.existsSync(media)&&!fs.lstatSync(media).isDirectory())throw Error('附件目录不可用')
    const rel=path.relative(path.join(await fsp.realpath(path.dirname(media)),path.basename(media)),parent)
    if(!rel||(!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel)))throw Error('不能选择附件目录作为目标')
    const source=new DatabaseSync(file,{readOnly:true})
    try{
      const entries=sealed(source)?source.prepare('SELECT id,size FROM inventory').all().map(r=>({id:r.id,size:require('./crypto.cjs').diskSize(r.size)})):hasMedia(source)?source.prepare('SELECT id,size FROM attachments').all():[]
      total+=fs.statSync(file).size
      for(const {id,size} of entries){
        if(!fileId.test(id))throw Error('附件标识无效')
        const st=await fsp.lstat(path.join(media,id))
        if(!st.isFile()||st.size!==size)throw Error('附件缺失或大小异常，已中止迁移')
        total+=size
      }
      plan.push({file,entries})
    }finally{source.close()}
  }
  const disk=await fsp.statfs(parent)
  if(disk.bavail*disk.bsize<total)throw Error('目标磁盘可用空间不足')
  const target=await fsp.mkdtemp(path.join(parent,'Daylog-'))
  try{
    for(const {file,entries} of plan){
      const dest=path.join(target,path.basename(file))
      const input=new DatabaseSync(file,{readOnly:true})
      try{await backup(input,dest)}finally{input.close()}
      const check=new DatabaseSync(dest,{readOnly:true})
      try{
        if(check.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('新数据库校验失败')
      }finally{check.close()}
      done+=fs.statSync(file).size
      progress({done,total})
      if(entries.length)await fsp.mkdir(dest+'.media')
      for(const {id,size} of entries){
        const src=path.join(file+'.media',id),out=path.join(dest+'.media',id)
        await fsp.copyFile(src,out,fs.constants.COPYFILE_EXCL)
        if((await fsp.stat(out)).size!==size||await hash(src)!==await hash(out))throw Error('复制的附件校验失败')
        done+=size
        progress({done,total})
      }
    }
    const key=randomUUID()
    await fsp.writeFile(path.join(target,'.daylog-id'),key,{flag:'wx',flush:true})
    const descriptor={root:target,key}
    if(activate)activate(descriptor)
    return descriptor
  }catch(e){
    // Only this invocation's fresh, still unpublished directory can be removed.
    if(path.dirname(target)===parent&&path.basename(target).startsWith('Daylog-'))await fsp.rm(target,{recursive:true,force:true}).catch(()=>{})
    throw e
  }
}
function publish(home,descriptor){
  const tmp=pointer(home)+'.'+randomUUID()+'.tmp'
  try{
    fs.writeFileSync(tmp,JSON.stringify(descriptor),{flag:'wx',flush:true})
    fs.renameSync(tmp,pointer(home))
  }catch(e){fs.rmSync(tmp,{force:true});throw e}
}
module.exports={rootFor,copyWorkspace,publish,usage,limits,quotas,checkSize}
