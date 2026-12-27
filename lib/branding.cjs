'use strict'
const path=require('node:path'),fs=require('node:fs')
const appId='local.daylog.manager'
// An existing shortcut can take precedence over the icon supplied by BrowserWindow.
function brandShortcuts(shell,folders,exe){
  const icon=path.join(path.dirname(exe),'Daylog.ico')
  if(!fs.existsSync(icon))return
  for(const folder of folders){
    const file=path.join(folder,'拾光 Daylog.lnk')
    try{
      const stat=fs.lstatSync(file)
      if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)continue
      const link=shell.readShortcutLink(file)
      if(link.target.toLowerCase()!==exe.toLowerCase()||link.appUserModelId!==appId||link.args||link.icon)continue
      shell.writeShortcutLink(file,'update',{icon,iconIndex:0})
    }catch{/* Missing or read-only shortcuts should not block startup. */}
  }
}
// Portable builds must not inherit the identity of the Electron development shortcut.
function launchId(installed,smoke,packaged=false){
  return smoke?appId+'.test':installed?appId:packaged?appId+'.portable':appId+'.dev'
}
// Electron may register the developer binary when a development notification fires.
// Never touch other projects' shortcuts or change what any link launches.
function repairDevelopmentShortcut(shell,programs){
  const file=path.join(programs,'Electron.lnk')
  try{
    const stat=fs.lstatSync(file)
    if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1)return false
    const link=shell.readShortcutLink(file)
    if(link.appUserModelId!==appId||link.args||!(/^[a-z]:\\.+\\node_modules\\electron\\dist\\electron\.exe$/i.test(link.target)))return false
    const manifest=path.resolve(path.dirname(link.target),'../../../package.json')
    const pkg=fs.lstatSync(manifest)
    if(!pkg.isFile()||pkg.isSymbolicLink()||pkg.size>65536)return false
    const project=JSON.parse(fs.readFileSync(manifest,'utf8'))
    if(project.name!=='daylog-manager'||project.productName!=='Daylog')return false
    return shell.writeShortcutLink(file,'update',{appUserModelId:launchId(false,false)})
  }catch{return false}
}
module.exports={brandShortcuts,appId,launchId,repairDevelopmentShortcut}
