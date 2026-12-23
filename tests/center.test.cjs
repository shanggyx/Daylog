const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {TaskHub}=require('../lib/tasks.cjs'),t3=require('../lib/t3.cjs')
const {Store}=require('../lib/core.cjs')
const {identity}=require('../lib/assistant.cjs')
const zip=require('../ui/archive.js'),{zipSync,strToU8}=require('fflate')
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-center-'))
  const file=path.join(dir,'daylog.sqlite'),store=new Store(file)
  const model={mode:'local',model:'mock',base:'http://127.0.0.1:123/v1'}
  store.set('model',model);store.db.close()
  const events=[]
  const bridge={info:()=>({installed:true,router:true}),async launch(j){events.push('start:'+j.text);return {threadId:'thread:'+j.id,runId:'run:'+j.id}},async inspect(j){events.push('read:'+j.text);return {status:'done',answer:'external reply'}}}
  const options={bridge,generate:async(cfg,history)=>{events.push('model:'+history[0].role);return 'reviewed'},delay:60000}
  let hub
  function open(){
    hub=new TaskHub(file,null,options)
    hub.schedule=()=>{}
    clearTimeout(hub.timer)
    return hub
  }
  open().setProject(dir)
  t.after(()=>{if(!hub.closed)hub.close();fs.rmSync(dir,{recursive:true,force:true})})
  return {dir,hub,open,bridge,options,events,key:identity(model),add:(text,props={})=>hub.add({text,project:dir,route:'auto',...props})}
}
test('T3 receipts survive restart, interrupted submissions never launch twice',async t=>{
  const {hub,add,open,events}=fixture(t)
  const a=add('plan')
  await hub.tick()
  const b=add('in flight')
  hub.save(hub.get(b),{status:'starting'})
  hub.close()
  const next=open()
  await next.tick()
  assert.equal(next.get(a).answer,'external reply')
  assert.equal(next.get(b).status,'attention')
  assert.deepEqual(events,['start:plan','read:plan'])
})
test('pending approval does not starve new work, pause and resume reuse same run',async t=>{
  const {hub,bridge,events,add,key}=fixture(t)
  const a=add('approval',{review:key})
  await hub.tick()
  hub.due.clear()
  bridge.inspect=async()=>({status:'waiting'})
  await hub.tick()
  assert.equal(hub.get(a).status,'waiting')
  const b=add('independent',{route:'api',model:key})
  await hub.tick()
  assert.equal(hub.get(b).status,'done')
  hub.action(a,'stop')
  assert.equal(hub.get(a).status,'paused')
  hub.action(a,'resume')
  bridge.inspect=async()=>({status:'done',answer:'executed'})
  await hub.tick()
  assert.equal(hub.get(a).evaluation,'reviewed')
  assert.deepEqual(events,['start:approval','model:user','model:system'])
})
test('duplicates and invalid profiles rejected, cancelling queue avoids execution',async t=>{
  const {hub,add,events}=fixture(t)
  const a=add('unique')
  assert.throws(()=>add('unique'),/同一任务/)
  assert.throws(()=>add('bad',{route:'__proto__'}))
  assert.throws(()=>add('bad',{route:'api',model:'missing'}))
  hub.action(a,'stop')
  await hub.tick()
  assert.deepEqual(events,[])
})
test('read failures back off and never resubmit a job',async t=>{
  const {hub,add,events,bridge}=fixture(t)
  const id=add('job')
  await hub.tick()
  bridge.inspect=async()=>{throw Error('unreachable')}
  for(let i=0;i<5;i++){hub.due.clear();await hub.tick()}
  assert.equal(hub.get(id).status,'attention')
  assert.deepEqual(events,['start:job'])
})
test('do not trust a completed router turn without external delivery',()=>{
  const job={route:'auto',runId:'r',threadId:'mcp:1'}
  const link='https://app.t3.codes/threads/abc/mcp%3A1'
  const result=text=>t3.result(job,{thread:{link,threadId:'mcp:1',latestRunId:'r',status:'completed'},messages:[{role:'assistant',runId:'r',text}]})
  assert.equal(result('路由预览 · 未派发').status,'blocked')
  assert.equal(result('中止').status,'attention')
  assert.equal(result('工作结果 '+link).status,'done')
  job.route='chain'
  assert.equal(result('仅完成第一步 '+link).status,'attention')
  assert.equal(t3.safeLink('mcp:1',link.replace('app.t3.codes','example.com')),'')
  assert.equal(t3.safeLink('mcp:2',link),'')
})
const archive=(entries,level=6)=>new Blob([zipSync(Object.fromEntries(Object.entries(entries).map(([k,v])=>[k,strToU8(v)])),{level})])
async function read(file){const text=await file.text();if(!text.trim())throw Error('empty');return {text,images:[]}}
test('stream ZIP files, tolerate blank or unsupported entries, never recurse',async()=>{
  for(const level of [0,6]){
    const source=archive({'empty.txt':'  ','sub/中文.md':'正文','inside.zip':'nested','tool.exe':'binary'},level)
    let updates=0
    const a=await zip.analyze(source,{files:[source]},()=>updates++,read)
    assert.match(a.text,/正文/)
    assert.match(a.text,/跳过 3 项/)
    assert.doesNotMatch(a.text,/binary|nested/)
    assert.ok(updates>=2)
  }
})
test('ZIP rejects unsafe paths, excessive ratios, CRC mismatch and cancellation',async()=>{
  const job={files:[1]}
  const run=file=>zip.analyze(file,job,()=>{},read)
  await assert.rejects(run(archive({'../bad.txt':'oops'})),/路径/)
  await assert.rejects(run(archive({'huge.txt':'a'.repeat(700000)})),/可读取/)
  const source=archive({'test.txt':'hello'},0)
  const row=(await zip.directory(source))[0]
  await assert.rejects(zip.inflate(source,{...row,crc:0},job,()=>{}),/校验/)
  job.cancelled=true
  await assert.rejects(run(source),/停止/)
})
