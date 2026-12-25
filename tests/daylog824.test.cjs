'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {randomUUID,randomBytes}=require('node:crypto')
const {Worker}=require('node:worker_threads')
const {Store}=require('../lib/core.cjs')
const {connect}=require('../lib/vault.cjs')
const {connectRoots,planRoots,scanFolder}=require('../lib/roots.cjs')
const {Memory}=require('../lib/memory.cjs')
function fixture(t){
  const base=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'daylog824-')))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:4}))
  const paths=['A','A/deep/B','AB'].map(s=>path.join(base,s))
  for(const p of paths)fs.mkdirSync(p,{recursive:true})
  return {base,paths}
}
test('root plans distinguish path components, both nesting orders, batches and top-only selection',t=>{
  const {paths:[a,b,c]}=fixture(t)
  const plan=planRoots({},'folder',[b,a,c,a],true)
  assert.deepEqual(plan.accepted,[a,c])
  assert.equal(plan.skipped.length,2)
  const {next}=connectRoots({},'folder',[a],true)
  assert.throws(()=>connectRoots(next,'folder',[b],true),/已包含/)
  assert.deepEqual(planRoots(next,'folder',[a,b,c],true).accepted,[c])
  assert.throws(()=>connectRoots(connectRoots({},'folder',[b],true).next,'folder',[a],true),/重叠/)
  assert.equal(connectRoots({},'folder',[a,b],false).keys.length,2)
  if(process.platform==='win32')assert.equal(planRoots(next,'folder',[a.toLowerCase()],true).accepted.length,0)
  for(const dir of [a,b,c])fs.mkdirSync(path.join(dir,'.git'))
  assert.equal(planRoots({},'git',[a,b,c]).accepted.length,0)
  for(const dir of [a,b,c])require('node:child_process').execFileSync('git',['-C',dir,'init','-q'],{windowsHide:true})
  assert.equal(connectRoots({},'git',[a,b,c],true).keys.length,3)
  assert.deepEqual(planRoots({git:{path:a}},'git',[a,c]).accepted,[c])
})
test('legacy overlap collapses the same file version before counts, search and pagination',t=>{
  const {paths:[a,b]}=fixture(t)
  const store=new Store(':memory:')
  t.after(()=>store.db.close())
  const child='folder:'+randomUUID(),ts=Date.now()
  store.set('sources',{folder:{path:a,enabled:true},[child]:{path:b,enabled:true}})
  for(let i=0;i<41;i++)fs.writeFileSync(path.join(b,'file'+i+'.txt'),'x')
  for(const [id,dir] of [['folder',a],[child,b]]){
    const records=scanFolder(dir,{recursive:true}).rows
    store.put(id,id,records.map(r=>({...r,ts})))
  }
  assert.equal(store.query({all:true}).total,41)
  assert.equal(store.query({all:true,q:'file',page:1}).rows.length,1)
  assert.equal(store.query({}).report.count,41)
  assert.equal(store.query({source:child,all:true}).total,41)
  const conf=store.get('sources')
  for(const flag of ['summarize','enabled']){
    conf[child][flag]=false
    store.set('sources',conf)
    assert.equal(store.query({}).report.count,41)
    assert.ok(store.query({all:true,q:'file'}).rows.every(r=>r.source==='folder'))
    conf[child][flag]=true
  }
  store.set('sources',conf)
  store.put(child,child,[{ts:ts-5000,title:'file1.txt',detail:path.basename(b)}])
  assert.equal(store.query({all:true}).total,42)
  store.clear(child)
  assert.equal(store.query({all:true}).total,41)
})
test('automatic preferences are local, bounded, corrected, and never derived from replies or attachments',()=>{
  const store=new Store(':memory:'),m=new Memory(store),provider='["local"]'
  try{
    for(const question of ['仅此一次请用英语','我希望今天测试','请记住密码为123456','我喜欢什么？','总结文档']){
      m.learn({question,answer:'我偏好英文'})
    }
    m.learn({question:'我喜欢附件',ids:['1']})
    m.learn({question:'我喜欢历史',label:'历史'})
    assert.equal(m.context({provider}),'')
    for(const question of ['以后用英语回复','以后用中文回复','以后用中文回复'])m.learn({question})
    assert.equal(m.context({provider}),'用中文回复')
    assert.equal(m.context({provider:'["cloud"]'}),'')
    for(let i=0;i<50;i++)m.learn({question:'我喜欢颜色'+i})
    assert.equal(m.read().entries.length,32)
    m.learn({question:'忘记自动记忆'})
    assert.equal(m.read().entries.length,0)
    m.change({kind:'fact',cloud:true,text:'legacy'})
    assert.equal(m.context({provider:'["cloud"]'}),'')
    assert.equal(m.context({provider}),'legacy')
    m.learn({question:'忘记所有记忆'})
    assert.equal(new Memory(store).context({provider}),'')
    assert.equal(m.read().entries[0].enabled,false)
  }finally{store.db.close()}
})
test('retired snapshots are invisible even before the visibility filter is initialized',()=>{
  const store=new Store(':memory:')
  try{
    store.set('sources',{code:{enabled:true}})
    store.put('code','VS Code',[{title:'legacy.js',ts:Date.now()}])
    assert.equal(store.query({all:true,source:'code'}).total,0)
    assert.equal(store.query({}).report.count,0)
    store.set('memory',{projects:{},entries:Array.from({length:100},(_,n)=>({text:String(n),enabled:true}))})
    const m=new Memory(store)
    m.learn({question:'以后使用中文'})
    assert.match(m.context({provider:'["local"]'}),/^使用中文/)
  }finally{store.db.close()}
})
test('worker learns only committed turns, retires VS Code and keeps its encrypted archive',async t=>{
  const {base,paths:[a,b]}=fixture(t),key=randomBytes(32),file=path.join(base,'vault-'+randomUUID()+'.sqlite')
  connect(file,key,'create').close()
  const initial=new Store(file,key)
  initial.set('sources',{code:{enabled:true,path:a}})
  initial.put('code','VS Code',[{title:'old.ts',ts:Date.now()}])
  initial.db.close()
  const worker=new Worker(path.resolve('lib/worker.cjs'),{workerData:{file,key,signedIn:true}})
  const call=(action,arg)=>new Promise((resolve,reject)=>{
    worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    worker.postMessage({n:1,action,arg})
  })
  const provider='["local","http://localhost","test"]',question='我偏好简短回答'
  try{
    await call('loadSaved',{})
    assert.equal((await call('query',{all:true})).total,0)
    assert.ok(!(await call('state')).sources.code)
    assert.equal((await call('sync')).length,0)
    await assert.rejects(call('enable',{id:'code',enabled:true,path:a}))
    await call('connectRoots',{type:'folder',paths:[a,b],recursive:false})
    await assert.rejects(call('syncTree',{id:'folder',recursive:true}),/重叠/)
    await assert.rejects(call('chatCommit',{provider,question,id:randomUUID(),answer:'ok'}))
    const context=()=>call('chatPreview',{provider,question:'hello'})
    assert.equal((await context()).notes,'')
    await call('chatCommit',{provider,question,answer:'我喜欢英语'})
    assert.equal((await context()).notes,question)
    await assert.rejects(call('memoryChange',{kind:'fact',text:'injected'}))
  }finally{await worker.terminate()}
  const reopened=new Store(file,key)
  try{
    assert.equal(new Memory(reopened).context({provider}),question)
    assert.equal(reopened.db.prepare("SELECT count(*) n FROM events WHERE source='code'").get().n,1)
  }finally{reopened.db.close()}
})
