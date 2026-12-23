'use strict'
const {app}=require('electron')
const fs=require('node:fs'),path=require('node:path')
if(!app.isPackaged||process.argv.includes('--smoke')||!fs.existsSync(path.join(__dirname,'runtime.json'))){
  require('./main.cjs')
}else if(!app.requestSingleInstanceLock()){
  app.quit()
}else{
  let patch
  try{patch=require('./lib/patch.cjs').select(__dirname,process.argv.includes('--daylog-after-update'))}
  catch{console.warn('无法载入增量版本，使用完整安装版')}
  if(patch)app.once('daylog-window-ready',()=>{
    try{patch.commit()}catch{console.warn('增量版本确认失败，请使用完整安装包')}
  })
  require(patch?.entry||'./main.cjs') // Keep the installed base intact.
}
