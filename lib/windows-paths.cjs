'use strict'
const fs=require('node:fs'),path=require('node:path')

function local(p){
  return typeof p==='string'&&path.isAbsolute(p)&&(process.platform!=='win32'||/^[a-z]:[\\/]/i.test(p))
}
function regular(file){
  try{return fs.lstatSync(file).isFile()}catch{return false}
}
function directory(file){
  try{return fs.lstatSync(file).isDirectory()}catch{return false}
}
function knownFolder(id){
  if(process.platform!=='win32')return
  try{
    const dll=require('koffi').load('shell32.dll')
    const get=dll.func('int32_t __stdcall SHGetFolderPathW(void *, int, void *, uint32_t, void *)')
    const buf=Buffer.alloc(520)
    // CSIDL_FLAG_DONT_VERIFY, current user's redirected folder even before creation.
    if(get(null,id|0x4000,null,0,buf)===0){
      const value=buf.toString('utf16le').split('\0',1)[0]
      if(path.isAbsolute(value))return value
    }
  }catch{/* Older or restricted shells can still use the standard defaults. */}
}
function shellFolders(appData,get=knownFolder){
  const resolve=id=>{
    try{const dir=get(id);if(local(dir))return dir}catch{/* Each shell folder is optional. */}
  }
  const programs=resolve(2)||(local(appData)?path.join(appData,'Microsoft','Windows','Start Menu','Programs'):undefined)
  return {programs,startup:resolve(7)||(programs&&path.join(programs,'Startup'))}
}
// Roaming AppData is only a hint for shell integrations, never a database location.
function launchFolders(app,env=process.env,get=knownFolder){
  const native=shellFolders(undefined,get)
  if(native.programs&&native.startup)return native
  let base
  try{base=app.getPath('appData')}catch{/* A Windows profile can lack the roaming folder. */}
  if(!local(base))base=local(env.APPDATA)&&directory(env.APPDATA)?env.APPDATA:undefined
  return shellFolders(base,id=>id===2?native.programs:native.startup)
}
function personalFolders(app){
  const dirs={}
  for(const key of ['desktop','downloads','documents','pictures','videos']){
    try{
      const dir=app.getPath(key)
      if(local(dir))dirs[key]=dir
    }catch{/* An unavailable optional Windows folder must not block login. */}
  }
  return dirs
}
function programRoots(env){
  const user=local(env.LOCALAPPDATA)?path.join(env.LOCALAPPDATA,'Programs'):null
  return [...new Set([env.ProgramW6432,env.ProgramFiles,env['ProgramFiles(x86)'],user].filter(local))]
}
function browsers(env=process.env){
  const roots=[...programRoots(env),env.LOCALAPPDATA].filter(local)
  const locations={chrome:'Google/Chrome/Application/chrome.exe',edge:'Microsoft/Edge/Application/msedge.exe'}
  return Object.keys(locations).filter(id=>roots.some(root=>regular(path.join(root,locations[id]))))
}
function gitPath(env=process.env){
  const custom=env.DAYLOG_GIT_EXE
  if(custom){
    if(local(custom)&&path.basename(custom).toLowerCase()==='git.exe'&&regular(custom))return custom
    throw Error('请将 DAYLOG_GIT_EXE 设为本机 git.exe 的完整路径')
  }
  return programRoots(env).map(dir=>path.join(dir,'Git','cmd','git.exe')).find(regular)
}
function locateT3(env=process.env){
  const roots=programRoots(env)
  const candidates=env.DAYLOG_T3_DIR?[env.DAYLOG_T3_DIR].filter(local):
    roots.reverse().flatMap(p=>['t3code','T3 Code','T3 Code (Beta)'].map(n=>path.join(p,n)))
  for(const dir of candidates){
    const exe=['T3 Code (Beta).exe','T3 Code.exe'].map(n=>path.join(dir,n)).find(regular)
    const root=path.join(dir,'resources','server.asar')
    if(exe&&fs.existsSync(root))return {exe,bin:path.join(root,'apps','server','dist','bin.mjs')}
  }
  return null
}
// Enumerate metadata only. No browser database is opened here.
function sourceOptions(id,appData,localAppData){
  if(id==='code'){
    if(!local(appData))return []
    return ['Code','Code - Insiders'].map(name=>path.join(appData,name,'User','History')).filter(directory)
  }
  if(!['chrome','edge'].includes(id)||!local(localAppData))return []
  const base=path.join(localAppData,id==='edge'?'Microsoft/Edge':'Google/Chrome','User Data')
  let entries
  try{entries=fs.readdirSync(base,{withFileTypes:true})}catch{return []}
  return entries.filter(e=>e.isDirectory()&&/^(Default|Profile \d+)$/.test(e.name)).map(e=>e.name)
    .sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).map(name=>path.join(base,name,'History')).filter(regular)
}
function selectedSource(id,options,index){
  if(!Number.isInteger(index)||index<0||index>=options.length)throw Error('请重新选择来源路径')
  const file=options[index]
  if(!local(file))throw Error('请选择本机的 History 路径')
  if(!(id==='code'?directory(file):regular(file)))throw Error('所选历史记录已不可用，请检查来源路径')
  return file
}
module.exports={browsers,shellFolders,launchFolders,personalFolders,gitPath,locateT3,sourceOptions,selectedSource,knownFolder}
