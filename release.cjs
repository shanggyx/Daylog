'use strict'
// Local publisher only. This file and the DPAPI-wrapped signing key are never shipped.
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const {hash}=require('./lib/update.cjs')
function protect(data,operation){
  const command='$ErrorActionPreference="Stop";Add-Type -AssemblyName System.Security;$b=[Convert]::FromBase64String([Console]::In.ReadToEnd());[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::'+operation+'($b,$null,"CurrentUser"))'
  return Buffer.from(execFileSync(path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    ['-NoProfile','-NonInteractive','-Command',command],{input:data.toString('base64'),windowsHide:true,encoding:'utf8'}).trim(),'base64')
}
function publisher(){
  const dir=path.join(__dirname,'.daylog-release')
  const secret=path.join(dir,'publisher.dpapi'),pin=path.join(__dirname,'lib','publisher.pem')
  fs.mkdirSync(dir,{recursive:true})
  if(!fs.existsSync(secret)){
    if(fs.existsSync(pin))throw Error('缺少已有发布密钥，不可覆盖已固定的公钥')
    const pair=crypto.generateKeyPairSync('ed25519')
    const der=pair.privateKey.export({format:'der',type:'pkcs8'})
    try{fs.writeFileSync(secret,protect(der,'Protect'),{flag:'wx'})}finally{der.fill(0)}
  }
  const der=protect(fs.readFileSync(secret),'Unprotect')
  try{
    const key=crypto.createPrivateKey({key:der,format:'der',type:'pkcs8'})
    const pub=crypto.createPublicKey(key).export({format:'pem',type:'spki'})
    if(!fs.existsSync(pin))fs.writeFileSync(pin,pub,{flag:'wx'})
    if(fs.readFileSync(pin,'utf8').trim().replaceAll('\r','')!==pub.trim())throw Error('发布密钥与应用公钥不匹配')
    return key
  }finally{der.fill(0)}
}
function runtimeId(){
  const h=crypto.createHash('sha256')
  const lock=JSON.parse(fs.readFileSync(path.join(__dirname,'package-lock.json'),'utf8'))
  delete lock.version
  delete lock.packages[''].version
  h.update(JSON.stringify(lock))
  for(const file of ['bootstrap.cjs','lib/patch.cjs','lib/update.cjs','lib/publisher.pem','build.cjs','installer.iss','installer.cjs','ui/icon.png'])
    h.update(fs.readFileSync(path.join(__dirname,file)))
  return h.digest('hex')
}
async function makePatch(stage,dist,version){
  const root=path.join(stage,'resources/app')
  const {filePath}=require('./lib/patch.cjs')
  const runtime=runtimeId()
  fs.writeFileSync(path.join(root,'runtime.json'),JSON.stringify({runtime,version}))
  const files={}
  for(const name of ['package.json','main.cjs','preload.cjs','tests/smoke.cjs',...['ui','lib','plugins'].flatMap(folder=>
    fs.readdirSync(path.join(root,folder)).map(f=>folder+'/'+f))]){
    files[filePath(name)]=fs.readFileSync(path.join(root,name))
  }
  const file=path.join(dist,'Daylog-App-'+version+'-x64.zip')
  const data=require('fflate').zipSync(files,{level:6})
  if(data.length>16*1024*1024)throw Error('轻量更新包超过限制')
  fs.writeFileSync(file,data)
  return {runtime,bytes:data.length,sha256:await hash(file)}
}
async function publish(key,setup,version,patch){
  const file=path.join(path.dirname(setup),'latest.json')
  const payload=JSON.stringify({product:'local.daylog.manager',version,bytes:fs.statSync(setup).size,sha256:await hash(setup),patch})
  const signature=crypto.sign(null,Buffer.from(payload),key).toString('base64')
  const tmp=file+'.'+crypto.randomUUID()
  fs.writeFileSync(tmp,JSON.stringify({payload,signature}),{flag:'wx',flush:true})
  fs.renameSync(tmp,file)
}
module.exports={publisher,publish,makePatch,runtimeId}
