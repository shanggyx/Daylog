$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
$client=$env:DAYLOG_DESKTOP_APP
$names=@{
  qq=@('QQ');wechat=@('Weixin','WeChat');feishu=@('Feishu','Lark');doubao=@('DoubaoWork','Doubao')
  yuanbao=@('Yuanbao');chrome=@('chrome');edge=@('msedge');code=@('Code')
  notepad=@('notepad');calc=@('calc')
}
$vendors=@{
  qq='Tencent';wechat='Tencent';yuanbao='Tencent';feishu='Feishu|Lark Technologies'
  doubao='春田知韵|ByteDance|字节跳动|Chuntian';chrome='Google LLC';edge='Microsoft';code='Microsoft'
  notepad='Microsoft';calc='Microsoft'
}
$folders=@{
  qq=@('QQNT','Tencent\QQNT');wechat=@('Weixin','WeChat','Tencent\Weixin','Tencent\WeChat')
  feishu=@('Feishu','Lark');doubao=@('DouBao\DoubaoWork','DoubaoWork','Doubao');yuanbao=@('YuanBao','Tencent\YuanBao')
  chrome=@('Google\Chrome\Application');edge=@('Microsoft\Edge\Application');code=@('Microsoft VS Code')
}
if(!$names.ContainsKey($client)){'unavailable';exit 0}
function Find-TrustedApp {
  $paths=@()
  if($client -in @('notepad','calc')){
    $paths+=Join-Path ([Environment]::SystemDirectory) ($names[$client][0]+'.exe')
  }else{
    $paths+=@(Get-Process -Name $names[$client] -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Path -ErrorAction SilentlyContinue)
    $bases=@($env:ProgramFiles,[Environment]::GetFolderPath('ProgramFilesX86'),$env:LOCALAPPDATA,(Join-Path $env:LOCALAPPDATA 'Programs'))
    foreach($drive in [IO.DriveInfo]::GetDrives()){
      if($drive.DriveType -eq 'Fixed'){$bases+=$drive.Name;$bases+=Join-Path $drive.Name 'Software'}
    }
    foreach($exe in $names[$client]){
      foreach($prefix in @('HKCU:','HKLM:')){
        $key=$prefix+'\Software\Microsoft\Windows\CurrentVersion\App Paths\'+$exe+'.exe'
        if(Test-Path -LiteralPath $key){$paths+=(Get-Item -LiteralPath $key).GetValue('')}
      }
      foreach($base in ($bases|Where-Object {$_})){
        foreach($folder in $folders[$client]){$paths+=Join-Path $base ($folder+'\'+$exe+'.exe')}
      }
    }
  }
  foreach($p in ($paths | Where-Object {$_ -match '^[A-Za-z]:\\'} | Select-Object -Unique)){
    if([IO.Path]::GetFileNameWithoutExtension($p) -notin $names[$client] -or !(Test-Path -LiteralPath $p -PathType Leaf)){continue}
    $sig=Get-AuthenticodeSignature -LiteralPath $p
    if($sig.Status -eq 'Valid' -and $sig.SignerCertificate.Subject -match $vendors[$client]){return $p}
  }
}
$program=Find-TrustedApp
if(!$program){'unavailable';exit 0}

# A second invocation can ask for a new account even with a session in the tray.
if($client -in @('qq','wechat') -and (Get-Process -Name $names[$client] -ErrorAction SilentlyContinue)){
  'running';exit 0
}
try{
  Start-Process -FilePath $program -WindowStyle Normal
  'opened'
}catch{'failed'}