'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {hash,launch}=require('../lib/update.cjs')

test('restart checks a visible window in the same installation and session, retries once and respects opt-out',
  {skip:process.platform!=='win32'},async t=>{
    const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog restart '))
    const original={...process.env} // restore after capturing the helper
    t.after(()=>{
      for(const k of Object.keys(process.env).filter(k=>k.startsWith('DAYLOG_'))){
        if(original[k]===undefined)delete process.env[k]
        else process.env[k]=original[k]
      }
      fs.rmSync(dir,{recursive:true,force:true})
    })
    const release={setup:__filename,sha256:await hash(__filename)}
    let command
    const app={relaunch:args=>{command=args}}
    for(const [mode,expected] of [['normal',1],['retry',2],['failed',2],['quiet',0]]){
      await launch(release,app,mode!=='quiet')
      assert.equal(process.env.DAYLOG_RESTART_V2,'1')
      assert.equal(process.env.DAYLOG_RESTART,mode==='quiet'?'0':'1')
      const script=command.args.at(-1)
      const index=script.indexOf("if($env:DAYLOG_RESTART -eq '1')")
      assert.ok(index>0)
      // Exercise the real retry loop. Substitute just process creation,
      // enumeration, sleeps and the final interactive failure notification.
      const restart=script.slice(index)
        .replace(/Get-Process -Name \$name -ErrorAction SilentlyContinue/g,'Get-FixtureWindows')
        .replace(/Start-Process -FilePath \$exe .*/,'Open-FixtureWindow')
        .replace(/Start-Sleep .*/g,'')
        .replace(/  Add-Type -AssemblyName PresentationFramework[\s\S]*/,'}')
      assert.ok(!restart.includes('Start-Process')&&!restart.includes('MessageBox'))
      const log=path.join(dir,mode+'.log')
      const fixture=[
        "$ErrorActionPreference='Stop'; $log=$env:TEST_LOG; $script:opens=0",
        'function Open-FixtureWindow { $script:opens++; return @{Id=$script:opens} }',
        'function Get-FixtureWindows {',
        '  @{Path=$exe;SessionId=($session+1);MainWindowHandle=1}',
        '  @{Path="other";SessionId=$session;MainWindowHandle=1}',
        '  @{Path=$exe;SessionId=$session;MainWindowHandle=0}',
        '  if($script:opens -ge '+(mode==='failed'?3:expected||1)+'){@{Path=$exe;SessionId=$session;MainWindowHandle=1}}',
        '}',restart
      ].join('\n')
      execFileSync(command.execPath,['-NonInteractive','-NoProfile','-Command',fixture],
        {env:{...process.env,TEST_LOG:log},windowsHide:true,timeout:15000})
      const output=fs.existsSync(log)?fs.readFileSync(log,'utf8'):''
      assert.equal((output.match(/Opening updated app/g)||[]).length,expected,mode)
      assert.equal(output.includes('Updated window visible'),['normal','retry'].includes(mode),mode)
      assert.equal(output.includes('not confirmed'),mode==='failed',mode)
    }
  })
