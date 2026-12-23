// Optional Windows UI Automation integration test. Only the fixture window is targeted.
const {spawn,execFile}=require('node:child_process')
const {once}=require('node:events')
const {promisify}=require('node:util')
const assert=require('node:assert/strict')
const {openApp}=require('../lib/qq.cjs')
async function main(){
  const ps='powershell.exe'
  const gui=[
    'Add-Type -AssemblyName PresentationFramework',
    '$f=New-Object Windows.Window',
    "$f.Title='Daylog UIA fixture';$f.Width=360;$f.Height=180",
    "$p=New-Object Windows.Controls.StackPanel;$f.Content=$p",
    '$q=New-Object Windows.Controls.TextBox',
    "[Windows.Automation.AutomationProperties]::SetName($q,'Search')",
    "$list=New-Object Windows.Controls.ListBox",
    "[Windows.Automation.AutomationProperties]::SetName($list,'Groups')",
    "$q.Add_TextChanged({$list.Items.Clear();foreach($name in @('课程测试群','重名群','重名群')){$item=New-Object Windows.Controls.ListBoxItem;$item.Content=$name;[void]$list.Items.Add($item)}})",
    "[void]$p.Children.Add($q);[void]$p.Children.Add($list)",
    "$f.Add_ContentRendered({[Console]::WriteLine(([Windows.Interop.WindowInteropHelper]::new($f)).Handle.ToInt64())})",
    '[void]$f.ShowDialog()'
  ].join('\n')
  const child=spawn(ps,['-NoProfile','-NonInteractive','-STA','-Command',gui],{windowsHide:true,stdio:['ignore','pipe','inherit']})
  const timer=setTimeout(()=>child.kill(),55000)
  try{
    const [data]=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(()=>{throw Error('fixture unavailable')})])
    const handle=String(data).trim()
    assert.match(handle,/^\d+$/)
    async function runner(exe,args,options){
      const body=args.pop()
      const start=body.indexOf('  Add-Type -AssemblyName UIAutomationClient')
      assert.ok(start>0)
      const fixture="$ErrorActionPreference='Stop'\n$group=$env:DAYLOG_QQ_GROUP\ntry{\n"+body.slice(start)
        .replace('$proc.MainWindowHandle','([IntPtr]'+handle+')')
        .replace(/^.*AppActivate.*$/m,'')
        .replace("catch{'window'}","catch{throw}")
      assert.doesNotMatch(fixture,/Get-Process|Start-Process|AppActivate/)
      return promisify(execFile)(exe,[...args,fixture],options)
        .catch(e=>{console.error(e.stderr);throw e})
    }
    for(const client of ['qq','wechat'])for(const [name,expected] of [['课程测试群','done'],['重名群','attention'],['未找到','attention']]){
      const result=await openApp(client,name,undefined,runner)
      console.log(name,result)
      assert.equal(result.status,expected)
      if(expected==='attention')assert.match(result.note,/唯一/)
    }
  }finally{clearTimeout(timer);child.kill()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
