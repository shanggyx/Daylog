'use strict'
const fs=require('node:fs')
const path=require('node:path')
const {execFileSync}=require('node:child_process')
const {NtExecutable,NtExecutableResource,Data,Resource}=require('resedit')
const {version}=require('./package.json')
const build=require('./build.cjs')

async function brand(stage,portable=false){
  const pngToIco=(await import('png-to-ico')).default
  const ico=await pngToIco(path.join(__dirname,'ui','icon.png'))
  if(!portable)fs.writeFileSync(path.join(stage,'Daylog.ico'),ico)
  const file=path.join(stage,'Daylog.exe')
  const exe=NtExecutable.from(fs.readFileSync(file))
  const res=NtExecutableResource.from(exe)
  const icons=Data.IconFile.from(ico).icons.map(i=>i.data)
  Resource.IconGroupEntry.replaceIconsForResource(res.entries,1,1033,icons)
  const info=Resource.VersionInfo.fromEntries(res.entries)[0]
  info.setFileVersion(version+'.0')
  info.setProductVersion(version+'.0')
  info.setStringValues({codepage:1200,lang:1033},{
    CompanyName:'Daylog',FileDescription:'拾光 Daylog',InternalName:'Daylog',
    ProductName:'拾光 Daylog',OriginalFilename:'Daylog.exe'
  })
  info.outputToResourceEntries(res.entries)
  res.outputResource(exe)
  fs.writeFileSync(file,Buffer.from(exe.generate()))
}

async function installer(){
  if(process.platform!=='win32'||process.arch!=='x64')throw Error('请在 Windows x64 上构建')
  const portable=path.join(__dirname,'.smoke','inno71','compiler','iscc.exe')
  const compiler=process.env.ISCC_PATH||(fs.existsSync(portable)?portable:'iscc.exe')
  const dist=path.join(__dirname,'dist')
  fs.mkdirSync(dist,{recursive:true})
  const {publisher,publish,makePatch}=require('./release.cjs')
  const key=publisher()
  const stage=fs.mkdtempSync(path.join(dist,'stage-'))
  try{
    build(stage)
    await brand(stage)
    const patch=await makePatch(stage,dist,version)
    execFileSync(compiler,['-q','-dStage='+stage,'-dAppVersion='+version,path.join(__dirname,'installer.iss')],
      {stdio:'inherit',windowsHide:true})
    const setup=path.join(dist,'Daylog-Setup-'+version+'-x64.exe')
    await publish(key,setup,version,patch)
    console.log(setup,fs.statSync(setup).size)
  }finally{
    if(path.dirname(stage)===dist&&path.basename(stage).startsWith('stage-'))
      fs.rmSync(stage,{recursive:true,force:true,maxRetries:5})
  }
}
module.exports={installer,brand}
if(require.main===module)installer().catch(error=>{console.error(error);process.exitCode=1})
