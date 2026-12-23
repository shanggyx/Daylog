'use strict'
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto')
async function hash(file){
  const h=crypto.createHash('sha256')
  for await(const part of fs.createReadStream(file))h.update(part)
  return h.digest('hex')
}
function versionParts(version){
  if(typeof version!=='string'||!/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(version))throw Error('无效的更新版本')
  return version.split('.').map(Number)
}
function newer(next,current){
  const a=versionParts(next),b=versionParts(current)
  for(let i=0;i<3;i++)if(a[i]!==b[i])return a[i]>b[i]
  return false
}
function readFeed(dir,current,pin){
  const file=path.join(dir,'latest.json')
  if(!fs.existsSync(file))throw Error('找不到本机更新清单，请检查发布目录所在磁盘')
  const stat=fs.lstatSync(file)
  if(!stat.isFile()||stat.size>16384)throw Error('更新清单异常')
  const {payload,signature}=JSON.parse(fs.readFileSync(file,'utf8'))
  if(typeof payload!=='string'||typeof signature!=='string'||!crypto.verify(null,Buffer.from(payload),pin,Buffer.from(signature,'base64')))throw Error('更新清单签名无效')
  const {product,version,bytes,sha256}=JSON.parse(payload)
  if(product!=='local.daylog.manager'||!Number.isSafeInteger(bytes)||bytes<=0||bytes>1024**3||!/^[a-f0-9]{64}$/.test(sha256))throw Error('更新包信息无效')
  if(!newer(version,current))return null
  const setup=path.join(dir,'Daylog-Setup-'+version+'-x64.exe')
  if(!fs.existsSync(setup))throw Error('找不到新版安装包，请检查发布目录')
  const statExe=fs.lstatSync(setup)
  if(!statExe.isFile()||statExe.size!==bytes)throw Error('更新包不完整，请稍后重试')
  return {version,bytes,sha256,setup}
}
function check(current){
  const dir=fs.readFileSync(path.join(path.dirname(process.execPath),'Daylog.feed'),'utf8').trim()
  if(!/^[a-z]:\\/i.test(dir))throw Error('本机更新目录无效')
  return readFeed(dir,current,fs.readFileSync(path.join(__dirname,'publisher.pem')))
}
// Hold a non-writable file handle while hashing and starting setup. No renderer input
// is interpolated into PowerShell. Electron relaunch waits for the old process to exit.
const helper=String.raw`
$ErrorActionPreference='Stop'
$stream=$null
$log=Join-Path $env:LOCALAPPDATA 'Daylog-update.log'
try {
  Set-Content -LiteralPath $log -Value 'Starting update' -Encoding UTF8
  Start-Sleep -Milliseconds 800
  $stream=[IO.File]::Open($env:DAYLOG_SETUP,'Open','Read','Read')
  $sha=[Security.Cryptography.SHA256]::Create()
  $actual=[BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','')
  if($actual -ne $env:DAYLOG_HASH){throw '安装包校验失败'}
  Add-Content -LiteralPath $log -Value 'Verified installer'
  $flags='/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS /LOG="'+$log+'.setup"'
  $p=Start-Process -FilePath $env:DAYLOG_SETUP -ArgumentList $flags -WindowStyle Hidden -PassThru -Wait
  Add-Content -LiteralPath $log -Value ('Installer exit '+$p.ExitCode)
  if($p.ExitCode -ne 0){throw '安装未完成'}
} catch {
  Add-Content -LiteralPath $log -Value $_.Exception.Message
  Add-Type -AssemblyName PresentationFramework
  [void][Windows.MessageBox]::Show('更新失败，请关闭拾光后重试。'+$_.Exception.Message,'拾光 Daylog')
  exit 1
} finally {
  if($sha){$sha.Dispose()}
  if($stream){$stream.Dispose()}
}
if($env:DAYLOG_RESTART -eq '1'){Start-Process -FilePath $env:DAYLOG_EXE}
`
async function launch(release,app,restart=true){
  if(await hash(release.setup)!==release.sha256)throw Error('更新包校验失败，请重新发布')
  // Use Electron's native relauncher. Ordinary child processes may terminate
  // with their parent on Windows even after reporting successful startup.
  Object.assign(process.env,{DAYLOG_SETUP:release.setup,DAYLOG_HASH:release.sha256,
    DAYLOG_EXE:process.execPath,DAYLOG_RESTART:restart?'1':'0'})
  app.relaunch({
    execPath:path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    args:['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',helper]
  })
}
module.exports={hash,newer,readFeed,check,launch}
