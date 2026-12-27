$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
[Console]::OutputEncoding=[Text.Encoding]::UTF8
# Let Windows resolve local desktop and Store registrations. No filesystem crawl.
$folder=(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder')
if(!$folder){throw 'Applications folder unavailable'}
$entries=foreach($entry in $folder.Items()){
  try{
    $target=[string]$entry.ExtendedProperty('System.Link.TargetParsingPath')
    $id=[string]$entry.Path
    if($target -match '^[A-Za-z]:\\.*\.exe$' -or $id -match '^[A-Za-z0-9.-]+_[A-Za-z0-9]+![A-Za-z0-9.-]+$'){
      [pscustomobject]@{name=[string]$entry.Name;target=$target;id=$id}
    }
  }catch{continue}
}
ConvertTo-Json -InputObject @($entries) -Compress