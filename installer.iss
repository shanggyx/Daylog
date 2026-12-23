#define Identity "local.daylog.manager"
#define Title "拾光 Daylog"
[Setup]
AppId={#Identity}
AppName={#Title}
AppVersion={#AppVersion}
AppVerName={#Title} {#AppVersion}
AppPublisher=Daylog
VersionInfoVersion={#AppVersion}.0
DefaultDirName={localappdata}\Programs\Daylog
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
DisableWelcomePage=no
DisableDirPage=no
DisableProgramGroupPage=yes
WizardStyle=modern dynamic
UsePreviousTasks=yes
CloseApplications=yes
RestartApplications=no
UninstallDisplayIcon={app}\Daylog.exe
SetupIconFile={#Stage}\Daylog.ico
OutputDir=dist
OutputBaseFilename=Daylog-Setup-{#AppVersion}-x64
Compression=lzma2/fast
SolidCompression=yes

[Languages]
Name: "zhcn"; MessagesFile: "compiler:Languages\ChineseSimplified.isl"

[Messages]
WelcomeLabel2=即将为当前 Windows 用户安装 [name/ver]。%n%n你可以选择程序安装位置、快捷方式和登录自启。已有账户、附件和工作区会保留在原位置。
SelectTasksLabel2=请选择启动拾光的方式。稍后也可以在拾光的工具箱里调整自启项。
FinishedLabel=已安装 [name]。如果添加了开始菜单入口，按 Win + S 搜索「拾光」或「Daylog」即可打开。
ConfirmUninstall=确定卸载 %1 并移除程序快捷方式吗？%n%n账户、附件和工作区会保留在本机。

[Tasks]
Name: "startmenu"; Description: "添加到开始菜单（支持 Win + S 搜索）"; GroupDescription: "快捷方式"
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "快捷方式"
Name: "autostart"; Description: "登录 Windows 时自动启动拾光"; GroupDescription: "启动偏好"; Flags: unchecked

[Files]
Source: "{#Stage}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs

[Icons]
Name: "{userprograms}\{#Title}"; Filename: "{app}\Daylog.exe"; WorkingDir: "{app}"; AppUserModelID: "{#Identity}"; Tasks: startmenu; Flags: uninsneveruninstall
Name: "{userdesktop}\{#Title}"; Filename: "{app}\Daylog.exe"; WorkingDir: "{app}"; AppUserModelID: "{#Identity}"; Tasks: desktopicon; Flags: uninsneveruninstall
Name: "{userstartup}\{#Title}"; Filename: "{app}\Daylog.exe"; WorkingDir: "{app}"; AppUserModelID: "{#Identity}"; Comment: "Daylog-managed:{#Title}.lnk"; Tasks: autostart; Flags: uninsneveruninstall

[InstallDelete]
Type: files; Name: "{userprograms}\{#Title}.lnk"; Tasks: not startmenu; Check: OwnLink('{userprograms}')
Type: files; Name: "{userdesktop}\{#Title}.lnk"; Tasks: not desktopicon; Check: OwnLink('{userdesktop}')
Type: files; Name: "{userstartup}\{#Title}.lnk"; Tasks: not autostart; Check: OwnLink('{userstartup}')

[UninstallDelete]
Type: files; Name: "{userprograms}\{#Title}.lnk"; Check: OwnLink('{userprograms}')
Type: files; Name: "{userdesktop}\{#Title}.lnk"; Check: OwnLink('{userdesktop}')
Type: files; Name: "{userstartup}\{#Title}.lnk"; Check: OwnLink('{userstartup}')

Type: files; Name: "{app}\Daylog.feed"
Type: filesandordirs; Name: "{app}\resources\app\.daylog-updates"

[Run]
Filename: "{app}\Daylog.exe"; WorkingDir: "{app}"; Description: "立即启动拾光 Daylog"; Flags: nowait postinstall skipifsilent

[Code]
var
  StartupInitialized: Boolean;

function LinkName(Folder: String): String;
begin
  Result := ExpandConstant(Folder + '\{#Title}.lnk');
end;

function OwnLink(Folder: String): Boolean;
var
  Shell, Link: Variant;
begin
  Result := False;
  if not FileExists(LinkName(Folder)) then exit;
  try
    Shell := CreateOleObject('WScript.Shell');
    Link := Shell.CreateShortcut(LinkName(Folder));
    Result := (CompareText(Link.TargetPath, ExpandConstant('{app}\Daylog.exe')) = 0)
      and (Link.Arguments = '');
  except
    Log('Cannot verify shortcut ' + LinkName(Folder));
  end;
end;

function Conflict(Folder, Task: String): Boolean;
begin
  Result := WizardIsTaskSelected(Task) and FileExists(LinkName(Folder)) and not OwnLink(Folder);
end;

{ Read the current shortcut once. Preserve explicit choices and Back/Next edits. }
procedure SetStartupDefault;
var
  I: Integer;
  Arg, Previous: String;
begin
  if StartupInitialized then exit;
  StartupInitialized := True;
  for I := 1 to ParamCount do begin
    Arg := Uppercase(ParamStr(I));
    if (Pos('/TASKS=', Arg) = 1) or (Pos('/MERGETASKS=', Arg) = 1) or (Pos('/LOADINF=', Arg) = 1) then exit;
  end;
  if not RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#Identity}_is1', 'InstallLocation', Previous) then exit;
  if CompareText(AddBackslash(Previous), AddBackslash(ExpandConstant('{app}'))) <> 0 then exit;
  if OwnLink('{userstartup}') then begin
    WizardSelectTasks('autostart');
    Log('Preserving enabled Daylog startup');
  end else begin
    WizardSelectTasks('!autostart');
    Log('Preserving disabled Daylog startup');
  end;
end;

procedure CurPageChanged(CurPageID: Integer);
begin
  if CurPageID = wpSelectTasks then SetStartupDefault;
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Folder, Previous: String;
  Item: TFindRec;
begin
  Result := '';
  if WizardSilent then SetStartupDefault;
  Folder := AddBackslash(ExpandConstant('{app}'));
  if RegQueryStringValue(HKCU, 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#Identity}_is1', 'InstallLocation', Previous) and (Previous <> '') then begin
    if CompareText(AddBackslash(Previous), Folder) <> 0 then begin
      Result := '拾光已安装在 ' + Previous + '。请原地升级，或先卸载再更换安装位置。工作区会保留。';
      exit;
    end;
  end else if DirExists(Folder) then begin
    Result := '请选择新的或空的安装文件夹，以免覆盖已有文件。';
    if not FindFirst(Folder + '*', Item) then exit;
    try
      repeat
        if (Item.Name <> '.') and (Item.Name <> '..') then exit;
      until not FindNext(Item);
    finally
      FindClose(Item);
    end;
    Result := '';
  end;
  if Conflict('{userprograms}', 'startmenu') or Conflict('{userdesktop}', 'desktopicon') or Conflict('{userstartup}', 'autostart') then
    Result := '检测到同名快捷方式指向其他程序。请先将其重命名，或取消对应选项。';
end;

{ Versions through 0.8.6 have a fire-and-forget restart. Ask the interactive
  desktop to open the updated app independently of the old installer's process
  tree. A subsequent launch by the old helper activates the same instance. }
procedure ReopenFromLegacyUpdater;
var
  Code: Integer;
  Target, Command: String;
begin
  Target := ExpandConstant('{app}\Daylog.exe');
  if not WizardSilent or (GetEnv('DAYLOG_RESTART') <> '1') or
     (GetEnv('DAYLOG_RESTART_V2') = '1') or
     (CompareText(GetEnv('DAYLOG_EXE'), Target) <> 0) or
     (CompareText(GetEnv('DAYLOG_SETUP'), ExpandConstant('{srcexe}')) <> 0) then exit;
  { Win32 automation requires typed by-reference parameters for FindWindowSW.
    The command is constant. Both paths were checked above and are not code. }
  Command := '-NoProfile -NonInteractive -WindowStyle Hidden -Command ' +
    '$ErrorActionPreference=''Stop''; $shell=New-Object -ComObject Shell.Application; ' +
    '$desktop=$shell.Windows().FindWindowSW(0,$null,8,[ref]([int]0),1); ' +
    '$desktop.Document.Application.ShellExecute($env:DAYLOG_EXE,''--daylog-after-update'',[IO.Path]::GetDirectoryName($env:DAYLOG_EXE),''open'',1)';
  if Exec(ExpandConstant('{sys}\WindowsPowerShell\v1.0\powershell.exe'), Command,
      ExpandConstant('{app}'), SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0) then
    Log('Daylog legacy restart requested from desktop')
  else
    Log('Daylog desktop unavailable, legacy updater will start the app');
end;

// A public installer must not carry the publisher's local folder path.
procedure CurStepChanged(CurStep: TSetupStep);
var
  Feed: String;
  Lines: TArrayOfString;
begin
  if CurStep = ssDone then ReopenFromLegacyUpdater;
  if CurStep = ssPostInstall then begin
    Feed := ExpandConstant('{app}\Daylog.feed');
    if not FileExists(Feed) then begin
      SetArrayLength(Lines, 1);
      Lines[0] := ExpandConstant('{src}');
      if not SaveStringsToUTF8File(Feed, Lines, False) then
        Log('Cannot initialize local update folder');
    end;
  end;
end;
