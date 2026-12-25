const fs=require('node:fs'),path=require('node:path')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const invoke=promisify(execFile)
const inside=(parent,child)=>{
  const rel=path.relative(parent,child)
  return !rel||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))
}
function directory(input){
  if(!path.isAbsolute(input)||!fs.lstatSync(input).isDirectory())throw Error('请选择真实的本机文件夹，不能选择链接')
  const p=fs.realpathSync.native(input)
  if(process.platform==='win32'&&!/^[A-Za-z]:\\/.test(p))throw Error('仅支持本地磁盘目录')
  return p
}
function plan(source,parent,protectedPaths=[]){
  const from=directory(source),folder=directory(parent),to=path.join(folder,path.basename(from))
  if(from===path.parse(from).root||inside(from,folder))throw Error('不能移动磁盘根目录或移入自身')
  for(const p of protectedPaths.filter(Boolean)){
    const reserved=fs.existsSync(p)?fs.realpathSync.native(p):path.resolve(p)
    if(inside(from,reserved)||inside(reserved,from)||inside(reserved,to))throw Error('不能移动或写入系统、拾光程序或数据目录')
  }
  if(fs.lstatSync(to,{throwIfNoEntry:false}))throw Error('目标已有同名文件或目录，请选择其他位置')
  return {from,folder,to}
}
// FileSystem.MoveDirectory with UIOption uses the Windows Shell move operation.
// Arguments never enter PowerShell source. No force, overwrite or custom recursive delete.
const command=[
  "$ErrorActionPreference='Stop'",
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  'if(Test-Path -LiteralPath $env:DAYLOG_TARGET){throw "Destination exists"}',
  '[Microsoft.VisualBasic.FileIO.FileSystem]::MoveDirectory($env:DAYLOG_SOURCE,$env:DAYLOG_TARGET,[Microsoft.VisualBasic.FileIO.UIOption]::AllDialogs,[Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException)'
].join(';')
async function transfer(job,reserved){
  if(process.platform!=='win32')throw Error('仅支持 Windows')
  const current=plan(job.from,job.folder,reserved)
  if(JSON.stringify(current)!==JSON.stringify(job))throw Error('路径已变化，请重新选择')
  const exe=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe')
  try{
    await invoke(exe,['-NoLogo','-NonInteractive','-NoProfile','-Command',command],{
      windowsHide:true,env:{...process.env,DAYLOG_SOURCE:current.from,DAYLOG_TARGET:current.to}
    })
  }catch{throw Error('移动已取消或未完成。请检查占用、可用空间和两处目录，跨盘移动可能只完成部分文件。')}
  if(fs.existsSync(current.from)||!fs.statSync(current.to,{throwIfNoEntry:false})?.isDirectory())throw Error('未完整移动，请检查源目录和目标目录')
  return current.to
}
function planCopy(source,parent,protectedPaths=[]){
  const stat=fs.lstatSync(source,{bigint:true,throwIfNoEntry:false})
  if(!path.isAbsolute(source)||!stat?.isFile())throw Error('请选择本机普通文件，不能选择链接或目录')
  const from=fs.realpathSync.native(source),folder=directory(parent)
  const to=path.join(folder,path.basename(from))
  if(process.platform==='win32'&&(!/^[a-z]:\\/i.test(from)||from.slice(2).includes(':')||folder.slice(2).includes(':')))throw Error('请选择本地磁盘上的文件')
  for(const p of protectedPaths.filter(Boolean)){
    const root=fs.existsSync(p)?fs.realpathSync.native(p):path.resolve(p)
    if(inside(root,from)||inside(root,to))throw Error('不能复制系统、拾光程序或数据目录中的文件，也不能写入这些目录')
  }
  if(fs.lstatSync(to,{throwIfNoEntry:false}))throw Error('目标已有同名文件或目录，请选择其他位置')
  return {from,folder,to,stamp:[stat.dev,stat.ino,stat.size,stat.mtimeNs].join('/')}
}
async function copyFile(job,protectedPaths=[]){
  const current=planCopy(job.from,job.folder,protectedPaths)
  if(current.from!==job.from||current.to!==job.to||current.stamp!==job.stamp)throw Error('文件或目录已变化，请重新选择')
  try{
    await fs.promises.copyFile(current.from,current.to,fs.constants.COPYFILE_EXCL)
  }catch(e){
    if(e.code==='EEXIST')throw Error('目标已有同名文件，未覆盖')
    throw Error('复制失败，请检查文件权限和可用空间')
  }
  return current.to
}
module.exports={plan,transfer,planCopy,copyFile,directory,inside}
