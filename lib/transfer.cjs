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
module.exports={plan,transfer}
