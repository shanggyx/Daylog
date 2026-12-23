$ErrorActionPreference='Stop'
$group=$env:DAYLOG_QQ_GROUP
$client=$env:DAYLOG_DESKTOP_APP
if(!$client){$client='qq'}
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
function Get-QQMain {
  Get-Process -Name $names[$client] -ErrorAction SilentlyContinue | Where-Object {
    $_.MainWindowHandle -ne 0 -and $_.Path -and $_.Path -eq $script:program
  } | Sort-Object @{Expression={$_.MainWindowTitle -in @('QQ','微信','WeChat')}; Descending=$true} | Select-Object -First 1
}
function Find-QQProgram {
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
$program=Find-QQProgram
if(!$program){'unavailable';exit 0}
try{
  if($client -notin @('qq','wechat')){
    Start-Process -FilePath $program -WindowStyle Normal
    'opened';exit 0
  }
  $proc=Get-QQMain
  if(!$proc){
    Start-Process -FilePath $program -WindowStyle Normal
    for($i=0; $i -lt 20 -and !$proc; $i++){Start-Sleep -Milliseconds 250;$proc=Get-QQMain}
  }
  if(!$proc){'window';exit 0}
  Add-Type -AssemblyName UIAutomationClient
  Add-Type -AssemblyName UIAutomationTypes
  $win=[Windows.Automation.AutomationElement]::FromHandle($proc.MainWindowHandle)
  $pat=$null
  if($win.TryGetCurrentPattern([Windows.Automation.WindowPattern]::Pattern,[ref]$pat) -and $pat.Current.WindowVisualState -eq 'Minimized'){
    $pat.SetWindowVisualState([Windows.Automation.WindowVisualState]::Normal)
  }
  $null=(New-Object -ComObject WScript.Shell).AppActivate($proc.Id)
  if(!$group){'opened';exit 0}
  $tree=[Windows.Automation.TreeScope]::Descendants
  $editCondition=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::Edit)
  $box=$null
  for($try=0;$try -lt 6 -and !$box;$try++){
    $edits=$win.FindAll($tree,$editCondition)
    $boxes=@($edits | Where-Object {
      !$_.Current.IsOffscreen -and $_.Current.IsEnabled -and ($_.Current.Name -match '^(搜索|查找|Search)(联系人|好友|群聊|群|、|消息|聊天记录|\s|\.|…|Ctrl\+F)*$' -or $_.Current.AutomationId -match '^(global[-_]?search|search[-_]?input)$')
    })
    if($boxes.Count -eq 1){$box=$boxes[0];break}
    Start-Sleep -Milliseconds 220
  }
  if(!$box){'search';exit 0}
  $value=$null
  if(!$box.TryGetCurrentPattern([Windows.Automation.ValuePattern]::Pattern,[ref]$value) -or $value.Current.IsReadOnly){'search';exit 0}
  $box.SetFocus()
  $value.SetValue($group)
  Start-Sleep -Milliseconds 950
  if($value.Current.Value -ne $group){'search';exit 0}
  $cond=[Windows.Automation.PropertyCondition]::new([Windows.Automation.AutomationElement]::ControlTypeProperty,[Windows.Automation.ControlType]::ListItem)
  $found=@()
  $walker=[Windows.Automation.TreeWalker]::ControlViewWalker
  foreach($row in $win.FindAll($tree,$cond)){
    $label=$row.Current.Name.Trim()
    $parent=$walker.GetParent($row)
    $inGroup=$label -match '^(群聊|群组|QQ群|微信群)[：:\s]+' -or ($null -ne $parent -and $parent.Current.Name -match '^(群聊|群组|Groups)(\s*\(?\d+\)?)?$')
    if(!$inGroup){continue}
    $name=($label -replace '^(群聊|群组|QQ群|微信群)[：:\s]+','').Trim()
    if($name -eq $group -or ($group -match '^\d+$' -and $name -match ('[（(]'+$group+'[）)]$'))){$found+=$row}
  }
  if($found.Count -ne 1 -or $found[0].Current.IsOffscreen -or !$found[0].Current.IsEnabled -or $value.Current.Value -ne $group){'results';exit 0}
  $invoke=$null
  if($found[0].TryGetCurrentPattern([Windows.Automation.InvokePattern]::Pattern,[ref]$invoke)){
    $invoke.Invoke()
    'group'
  }elseif($found[0].TryGetCurrentPattern([Windows.Automation.SelectionItemPattern]::Pattern,[ref]$invoke)){
    $invoke.Select()
    if($invoke.Current.IsSelected){'group'}else{'results'}
  }else{'results'}
}catch{'window'}
