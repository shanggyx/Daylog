'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {localRuntime,checkWorkspace}=require('../lib/runtime-paths.cjs')
const {hash,download,discard}=require('../lib/update.cjs')
const {launch}=require('../lib/launch-installer.cjs')
function fixture(t){
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-dirs-'))
  const profile=path.join(tmp,'原配置 & 绘图'),home=path.join(tmp,'profile')
  fs.mkdirSync(profile)
  fs.symlinkSync(profile,home,'junction')
  const chosen={},env={TEMP:tmp,TMP:tmp}
  const app={
    getPath(key){assert.equal(key,'userData');return home},
    setPath(k,d){chosen[k]=d},
    setAppLogsPath(d){chosen.logs=d}
  }
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  return {profile,home,app,env,tmp,chosen}
}
test('setup paths and child processes follow the physical profile across a junction',t=>{
 const {app,profile,env,chosen}=fixture(t)
 const paths=localRuntime(app,env)
 assert.deepEqual(chosen,paths)
 for(const d of Object.values(paths))assert.equal(path.dirname(d),fs.realpathSync.native(profile))
 assert.equal(env.TEMP,paths.temp);assert.equal(env.TMP,paths.temp)
 assert.deepEqual(localRuntime(app,env),paths)
})
test('offline user profile is not recreated and system variables are preserved',t=>{
 const {app,profile,env,tmp}=fixture(t)
 fs.rmdirSync(profile)
 assert.throws(()=>localRuntime(app,env))
 assert.equal(env.TEMP,tmp);assert(!fs.existsSync(profile))
})
test('unexpected redirection of an app subdirectory stops startup before switching paths',t=>{
 const {app,profile,env,tmp,chosen}=fixture(t)
 const dir=path.join(profile,'Temp')
 fs.symlinkSync(tmp,dir,'junction')
 try{assert.throws(()=>localRuntime(app,env),/重定向/);assert.equal(env.TMP,tmp);assert.deepEqual(chosen,{})}
 finally{fs.unlinkSync(dir)}
})
test('low or missing storage prevents an external request and keeps the same destination',t=>{
 const {app,env}=fixture(t)
 const paths=localRuntime(app,env)
 const fake=()=>({bavail:4n,bsize:1024n})
 assert.equal(checkWorkspace(paths.temp,4096,fake),paths.temp)
 assert.throws(()=>checkWorkspace(paths.temp,4097,fake),/空间不足/)
 assert.throws(()=>checkWorkspace(paths.temp,NaN),/无效/)
 fs.rmdirSync(paths.temp)
 assert.throws(()=>checkWorkspace(paths.temp,0),/不可用/)
 assert(!fs.existsSync(paths.temp));assert.equal(env.TEMP,paths.temp)
})
test('a downloaded setup and its partial files stay inside the managed temporary directory',async t=>{
 const {app,env,tmp}=fixture(t),paths=localRuntime(app,env)
 const source=path.join(tmp,'input')
 fs.writeFileSync(source,'test-data')
 const offer={version:'0.9.0',bytes:9,sha256:await hash(source)}
 const feed=async()=>new Response(fs.readFileSync(source))
 const actual=await download(feed,offer,checkWorkspace(paths.temp,offer.bytes))
 assert.equal(path.dirname(path.dirname(actual.setup)),paths.temp)
 assert.equal(await hash(actual.setup),offer.sha256)
 discard(actual)
 await assert.rejects(download(feed,{...offer,sha256:'f'.repeat(64)},paths.temp))
 assert.deepEqual(fs.readdirSync(paths.temp),[])
})
test('full setup gets a fresh log directory and never starts before hash and approval',async t=>{
 const {app,env,tmp}=fixture(t),paths=localRuntime(app,env)
 const file=path.join(tmp,'unused.txt')
 fs.writeFileSync(file,'not an executable')
 let n=0,approved=0,dir
 const vars=['DAYLOG_SETUP','DAYLOG_HASH','DAYLOG_TEMP','DAYLOG_LOG_DIR','DAYLOG_EXE','DAYLOG_RESTART_V2','DAYLOG_RESTART','SystemRoot']
 const saved=vars.map(k=>[k,process.env[k]])
 t.after(()=>{for(const [k,v] of saved){if(v===undefined)delete process.env[k];else process.env[k]=v}})
 if(!process.env.SystemRoot)process.env.SystemRoot=tmp
 const relaunch=o=>{
   n++;const command=o.args.at(-1)
   assert.match(command,/DAYLOG_LOG_DIR/);assert.doesNotMatch(command,/LOCALAPPDATA/)
   assert(!command.includes(tmp));assert.equal(process.env.DAYLOG_SETUP,file)
   dir=process.env.DAYLOG_LOG_DIR
   assert.equal(path.dirname(dir),paths.logs);assert(fs.lstatSync(dir).isDirectory())
   assert.equal(approved,1)
 }
 const setup={setup:file,sha256:await hash(file)}
 await assert.rejects(launch({...setup,sha256:'a'.repeat(64)},{relaunch},paths,()=>approved++),/校验失败/)
 await assert.rejects(launch(setup,{relaunch},paths,()=>{throw Error('cancel')}),/cancel/)
 assert.equal(n,0);assert.equal(approved,0)
 await launch(setup,{relaunch},paths,()=>approved++)
 assert.equal(n,1);assert.equal(approved,1)
 await assert.rejects(launch(setup,{relaunch(){throw Error('relaunch failed')}},paths,()=>{}),/relaunch failed/)
 assert.equal(process.env.DAYLOG_LOG_DIR,undefined)
 assert.deepEqual(fs.readdirSync(paths.logs),[path.basename(dir)])
})
