'use strict'
// The existing verification and patch modules belong to the installed runtime.
// The signed application controls full setup and keeps setup logs inside its own profile.
const fs=require('node:fs'),path=require('node:path')
const {hash}=require('./update.cjs')
const {checkWorkspace}=require('./runtime-paths.cjs')
const helper=String.raw`
$ErrorActionPreference='Stop'
$handoff=$env:DAYLOG_HANDOFF
[Environment]::SetEnvironmentVariable('DAYLOG_HANDOFF',$null,'Process')
$stream=$null
$sha=$null
$folder=$env:DAYLOG_LOG_DIR
[Environment]::SetEnvironmentVariable('DAYLOG_LOG_DIR',$null,'Process')
$log=Join-Path $folder 'Daylog-update.log'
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
  if($null -ne $sha){$sha.Dispose()}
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
async function launch(release,app,paths,issue){
  if(await hash(release.setup)!==release.sha256)throw Error('更新包校验失败，请重新发布')
  checkWorkspace(paths.temp,0)
  const logs=fs.mkdtempSync(path.join(checkWorkspace(paths.logs,1),'install-'))
  const fields={DAYLOG_SETUP:release.setup,DAYLOG_HASH:release.sha256,DAYLOG_TEMP:release.temporary?'1':'0',
    DAYLOG_EXE:process.execPath,DAYLOG_RESTART_V2:'1',DAYLOG_RESTART:'1',DAYLOG_LOG_DIR:logs}
  try{
    issue()
    Object.assign(process.env,fields)
    app.relaunch({
      execPath:path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      args:['-NoProfile','-NonInteractive','-WindowStyle','Hidden','-Command',helper]
    })
  }catch(error){
    for(const key of Object.keys(fields))delete process.env[key]
    try{fs.rmdirSync(logs)}catch{}
    throw error
  }
}
module.exports={launch}
