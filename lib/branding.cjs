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
module.exports={brandShortcuts,appId}
