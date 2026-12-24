'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {TaskHub}=require('../lib/tasks.cjs')
const {Worker}=require('node:worker_threads')
const {execFileSync}=require('node:child_process')
const {randomBytes}=require('node:crypto')
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-goal-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return fs.realpathSync.native(dir)
}
function rig(t,results){
  const root=fixture(t),launches=[],reviews=[]
  const bridge={
    info:()=>({installed:true,router:true}),
    launch:async job=>{launches.push({...job});return {threadId:job.id,runId:job.id}},
    inspect:async()=>({status:'done',answer:'Claiming success [DONE]'})
  }
  const hub=new TaskHub(':memory:',null,{bridge,delay:0,generate:async(cfg,prompt)=>{
    reviews.push(JSON.parse(prompt[1].content))
    return results.shift()
  }})
  t.after(()=>hub.close())
  hub.schedule=()=>{}
  clearTimeout(hub.timer)
  hub.profile=()=>({})
  hub.setProject(root)
  const create=(route,options={})=>hub.goals.change({action:'create',route,project:root,minutes:0,limit:2,text:'fix task',criteria:'verified',review:'reviewer',model:'test',...options})
  const goal=()=>hub.goals.list()[0]
  return {hub,launches,reviews,goal,root,create,step:async()=>{await hub.tick();await hub.tick()}}
}
const pass='{"decision":"pass","reason":"verified"}',retry='{"decision":"retry","reason":"missing tests"}'
for(const route of ['auto','chain','codex','antigravity','cursor']){
  test(route+' delegates, checks, retries with feedback and keeps the approved project',async t=>{
    const r=rig(t,[retry,pass])
    r.create(route,{limit:4})
    await r.hub.tick()
    r.hub.goals.tick()
    assert.equal(r.goal().round,1)
    r.hub.setProject(path.dirname(r.root))
    await r.hub.tick()
    assert.equal(r.goal().round,2)
    await r.step()
    assert.equal(r.goal().status,'finished')
    assert.equal(r.goal().note,'验收通过')
    assert.equal(r.launches.length,2)
    assert.equal(r.launches[1].project,r.root)
    assert.equal(r.launches[1].route,route)
    assert.match(r.launches[1].text,/missing tests/)
    assert.equal(r.reviews[1].验收标准,'verified')
  })
}
test('missing required output overrides a pass and enforces cap',async t=>{
  const r=rig(t,[pass,pass])
  assert.throws(()=>r.create('codex',{file:'../outside.txt'}))
  r.create('codex',{file:'report.md'})
  await r.step()
  await r.step()
  await r.step()
  assert.equal(r.launches.length,2)
  assert.match(r.goal().note,/上限/)
  assert.match(r.reviews[0].本机核查,/未找到/)
})
test('a malformed review or outstanding approval never triggers automatic replay',async t=>{
  const r=rig(t,['[DONE]'])
  r.create('codex')
  r.hub.bridge.inspect=async()=>({status:'waiting'})
  await r.step()
  r.hub.goals.tick()
  assert.equal(r.launches.length,1)
  r.hub.bridge.inspect=async()=>({status:'done',answer:'ok'})
  await r.step()
  assert.equal(r.goal().status,'paused')
  assert.equal(r.launches.length,1)
})
test('multi-root encrypted import keeps distinct nested names, scope, exclusions and Git sources across restart',async t=>{
  const base=fixture(t),key=randomBytes(32),file=path.join(base,'vault.sqlite')
  require('../lib/vault.cjs').connect(file,key,'create').close()
  const dirs=['one','two'].map(d=>path.join(base,d))
  for(const dir of dirs){
    for(const sub of ['a','b','node_modules','.secret']){
      fs.mkdirSync(path.join(dir,sub),{recursive:true})
      fs.writeFileSync(path.join(dir,sub,'same.md'),'do not index this content')
    }
    const git=(...args)=>execFileSync('git',['-C',dir,...args],{windowsHide:true})
    git('init','-q')
    git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--no-gpg-sign','--allow-empty','-m','same commit')
  }
  const open=()=>new Worker(path.resolve('lib/worker.cjs'),{workerData:{key,file,signedIn:true}})
  let worker=open()
  const call=(action,arg)=>new Promise((resolve,reject)=>{
    worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    worker.postMessage({n:1,action,arg})
  })
  try{
    await call('enable',{id:'folder',enabled:true,path:dirs[0]})
    assert.equal((await call('syncOne',{id:'folder'})).count,0)
    assert.equal((await call('syncTree',{id:'folder'})).count,2)
    const [second]=await call('connectRoots',{type:'folder',paths:[dirs[1]],recursive:true})
    await assert.rejects(call('connectRoots',{type:'folder',paths:dirs}),/已连接/)
    const git=await call('connectRoots',{type:'git',paths:dirs})
    assert.equal(git.length,2)
    assert.ok((await call('sync')).every(s=>!s.error))
    const result=await call('query',{})
    assert.equal(result.report.count,6)
    assert.equal(result.report.sources.length,4)
    assert.equal(new Set(result.rows.filter(r=>r.source===second).map(r=>r.detail)).size,2)
    await call('includeSource',{id:second,include:false})
    assert.equal((await call('query',{})).report.count,4)
    await call('clear',{id:git[0]})
    assert.equal((await call('query',{})).report.count,3)
    await worker.terminate()
    worker=open()
    assert.equal((await call('query',{})).report.count,0)
    await call('loadSaved',{id:git[1]})
    assert.equal((await call('query',{})).report.count,1)
    assert.ok(fs.existsSync(path.join(dirs[0],'a','same.md')))
  }finally{await worker.terminate()}
})
