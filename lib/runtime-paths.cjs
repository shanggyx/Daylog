'use strict'
const fs=require('node:fs'),path=require('node:path')
// Resolve the profile once. A Windows junction may point at an entirely different volume.
// Never recreate its parent, choose another drive, or follow a redirected child directory.
function privateDir(base,name){
  const dir=path.join(base,name)
  try{fs.mkdirSync(dir,{mode:0o700})}catch(e){if(e.code!=='EEXIST')throw e}
  const st=fs.lstatSync(dir)
  if(!st.isDirectory()||st.isSymbolicLink()||fs.realpathSync.native(dir).toLowerCase()!==dir.toLowerCase()){
    throw Error('工作目录被重定向，请检查原路径。\n'+dir)
  }
  return dir
}
function localRuntime(app,env=process.env){
  const profile=fs.realpathSync.native(app.getPath('userData'))
  const locations={temp:privateDir(profile,'Temp'),logs:privateDir(profile,'logs'),crashDumps:privateDir(profile,'Crashpad')}
  for(const [key,dir] of Object.entries(locations)){
    if(key==='logs')app.setAppLogsPath(dir)
    else app.setPath(key,dir)
  }
  env.TMP=env.TEMP=locations.temp
  return Object.freeze(locations)
}
function checkWorkspace(dir,bytes,stat=fs.statfsSync){
  if(!Number.isSafeInteger(bytes)||bytes<0)throw Error('安装包大小无效')
  const item=fs.lstatSync(dir,{throwIfNoEntry:false})
  if(!item?.isDirectory()||item.isSymbolicLink()||fs.realpathSync.native(dir).toLowerCase()!==dir.toLowerCase())throw Error('原更新目录不可用，请检查存储盘。\n'+dir)
  const {bavail,bsize}=stat(dir,{bigint:true})
  if(BigInt(bavail)*BigInt(bsize)<BigInt(bytes))throw Error('存储盘可用空间不足，已保留原有数据位置。\n'+dir)
  fs.accessSync(dir,fs.constants.W_OK)
  return dir
}
module.exports={localRuntime,checkWorkspace}
