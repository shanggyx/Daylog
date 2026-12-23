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
  const release=verify(fs.readFileSync(file,'utf8'),current,pin)
  if(!release)return null
  const setup=path.join(dir,filename(release.version))
  if(!fs.existsSync(setup))throw Error('找不到新版安装包，请检查发布目录')
  const statExe=fs.lstatSync(setup)
  if(!statExe.isFile()||statExe.size!==release.bytes)throw Error('更新包不完整，请稍后重试')
  return {...release,setup}
}
function filename(version){return 'Daylog-Setup-'+version+'-x64.exe'}
function verify(text,current,pin){
  const {payload,signature}=JSON.parse(text)
  if(typeof payload!=='string'||typeof signature!=='string'||!crypto.verify(null,Buffer.from(payload),pin,Buffer.from(signature,'base64')))throw Error('更新清单签名无效')
  const {product,version,bytes,sha256,patch}=JSON.parse(payload)
  if(product!=='local.daylog.manager'||!Number.isSafeInteger(bytes)||bytes<=0||bytes>1024**3||typeof sha256!=='string'||!/^[a-f0-9]{64}$/.test(sha256))throw Error('更新包信息无效')
  if(!newer(version,current))return null
  const result={version,bytes,sha256}
  if(patch&&Number.isSafeInteger(patch.bytes)&&patch.bytes>0&&patch.bytes<=16*1024*1024&&
     [patch.runtime,patch.sha256].every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v))){
    result.patch=patch
    result.manifest=text
  }
  return result
}
function check(current){
  const dir=fs.readFileSync(path.join(path.dirname(process.execPath),'Daylog.feed'),'utf8').trim()
  if(!/^[a-z]:\\/i.test(dir))throw Error('本机更新目录无效')
  return readFeed(dir,current,fs.readFileSync(path.join(__dirname,'publisher.pem')))
}
const releases='https://github.com/shanggyx/Daylog/releases/'
async function receive(fetch,url,limit,timeout,write,signal){
  const controller=new AbortController()
  const abort=()=>controller.abort()
  signal?.throwIfAborted()
  signal?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(()=>controller.abort(),timeout)
  try{
    const response=await fetch(url,{credentials:'omit',cache:'no-store',signal:controller.signal})
    if(response.status!==200||!response.body)throw Error('GitHub HTTP '+response.status)
    if(Number(response.headers.get('content-length'))>limit)throw Error('更新文件超出大小限制')
    let size=0
    for await(const chunk of response.body){
      size+=chunk.byteLength
      if(size>limit)throw Error('更新文件超出大小限制')
      await write(chunk,size)
    }
    return size
  }finally{
    signal?.removeEventListener('abort',abort)
    clearTimeout(timer)
    controller.abort()
  }
}
async function online(fetch,current,pin=fs.readFileSync(path.join(__dirname,'publisher.pem'))){
  const chunks=[]
  await receive(fetch,releases+'latest/download/latest.json',16384,25000,part=>chunks.push(part))
  return verify(Buffer.concat(chunks).toString('utf8'),current,pin)
}
// Only signed version components can enter the fixed GitHub asset path.
async function downloadPatch(fetch,offer,progress=()=>{},signal){
  const {version,patch}=offer
  versionParts(version)
  const chunks=[]
  const size=await receive(fetch,releases+'download/v'+version+'/Daylog-App-'+version+'-x64.zip',
    patch.bytes,90000,(part,n)=>{
      chunks.push(part)
      progress(Math.floor(100*n/patch.bytes))
    },signal)
  const data=Buffer.concat(chunks)
  if(size!==patch.bytes||crypto.createHash('sha256').update(data).digest('hex')!==patch.sha256)
    throw Error('轻量更新包校验失败')
  return data
}
async function download(fetch,release,temp,progress=()=>{},signal){
  const {version,bytes,sha256}=release
  versionParts(version)
  const file=filename(version)
  const folder=fs.mkdtempSync(path.join(temp,'daylog-update-'))
  const setup=path.join(folder,file)
  try{
    const out=await fs.promises.open(setup,'wx',0o600)
    const digest=crypto.createHash('sha256')
    let percent=-1
    try{
      const size=await receive(fetch,releases+'download/v'+version+'/'+file,bytes,15*60000,async(part,n)=>{
        await out.writeFile(part)
        digest.update(part)
        const value=Math.floor(n*100/bytes)
        if(value!==percent)progress(percent=value)
      },signal)
      if(size!==bytes||digest.digest('hex')!==sha256)throw Error('更新包不完整或校验失败，请重试')
      await out.sync()
    }finally{await out.close()}
    return {...release,setup,temporary:true}
  }catch(e){
    discard({temporary:true,setup})
    throw e
  }
}
function discard(release){
  if(!release?.temporary)return
  try{fs.unlinkSync(release.setup)}catch{}
  try{fs.rmdirSync(path.dirname(release.setup))}catch{}
}
function schedule(check,clock=Date.now){
  let next=0,busy=false
  return async()=>{
    if(busy||clock()<next)return
    busy=true
    try{
      await check()
      next=clock()+12*3600000
    }catch{
      next=clock()+30*60000
    }finally{busy=false}
  }
}
// Hold a non-writable file handle while hashing and starting setup. No renderer input
// is interpolated into PowerShell. Electron relaunch waits for the old process to exit.
const helper=String.raw`
$ErrorActionPreference='Stop'
$handoff=$env:DAYLOG_HANDOFF
[Environment]::SetEnvironmentVariable('DAYLOG_HANDOFF',$null,'Process')
$stream=$null
$log=Join-Path $env:LOCALAPPDATA 'Daylog-update.log'
try {
  Set-Content -LiteralPath $log -Value 'Starting update' -Encoding UTF8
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
  if($env:DAYLOG_TEMP -eq '1'){
    try {
      [IO.File]::Delete($env:DAYLOG_SETUP)
      [IO.Directory]::Delete([IO.Path]::GetDirectoryName($env:DAYLOG_SETUP),$false)
    } catch {}
  }
}
if($env:DAYLOG_RESTART -eq '1'){
  $exe=$env:DAYLOG_EXE
  $dir=[IO.Path]::GetDirectoryName($exe)
  $name=[IO.Path]::GetFileNameWithoutExtension($exe)
  $session=(Get-Process -Id $PID).SessionId
  function Write-RestartLog([string]$line){
    Add-Content -LiteralPath $log -Value $line -ErrorAction SilentlyContinue
  }
  function Test-DaylogWindow {
    foreach($process in (Get-Process -Name $name -ErrorAction SilentlyContinue)){
      try{
        if($process.SessionId -eq $session -and $process.Path -eq $exe -and $process.MainWindowHandle -ne [IntPtr]::Zero){return $true}
      }catch{}
    }
    return $false
  }
  foreach($key in 'DAYLOG_SETUP','DAYLOG_HASH','DAYLOG_TEMP','DAYLOG_EXE','DAYLOG_RESTART','DAYLOG_RESTART_V2'){
    [Environment]::SetEnvironmentVariable($key,$null,'Process')
  }
  if($handoff){$env:DAYLOG_HANDOFF=$handoff}
  for($attempt=1;$attempt -le 2;$attempt++){
    try{
      if(!(Test-DaylogWindow)){
        Write-RestartLog ('Opening updated app, attempt '+$attempt)
        $started=Start-Process -FilePath $exe -WorkingDirectory $dir -ArgumentList '--daylog-after-update' -WindowStyle Normal -PassThru
        Write-RestartLog ('Started process '+$started.Id)
      }
      for($i=0;$i -lt 60;$i++){
        if(Test-DaylogWindow){
          Write-RestartLog 'Updated window visible'
          exit 0
        }
        Start-Sleep -Milliseconds 250
      }
      Write-RestartLog 'No visible window within 15 seconds'
    }catch{
      Write-RestartLog ('Restart error: '+$_.Exception.Message)
      Start-Sleep -Seconds 1
    }
  }
  Write-RestartLog 'Update installed, automatic restart not confirmed'
  Add-Type -AssemblyName PresentationFramework
  [void][Windows.MessageBox]::Show('更新已安装，但未检测到拾光窗口。请从开始菜单打开拾光。','拾光 Daylog')
}
`
async function launch(release,app,restart=true,issue=()=>{}){
  if(await hash(release.setup)!==release.sha256)throw Error('更新包校验失败，请重新发布')
  // Use Electron's native relauncher. Ordinary child processes may terminate
  // with their parent on Windows even after reporting successful startup.
  issue()
  Object.assign(process.env,{DAYLOG_SETUP:release.setup,DAYLOG_HASH:release.sha256,
    DAYLOG_TEMP:release.temporary?'1':'0',DAYLOG_EXE:process.execPath,DAYLOG_RESTART_V2:'1',DAYLOG_RESTART:restart?'1':'0'})
  app.relaunch({
    execPath:path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
    args:['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',helper]
  })
}
module.exports={hash,newer,readFeed,check,launch,online,download,discard,schedule,verify,downloadPatch}
