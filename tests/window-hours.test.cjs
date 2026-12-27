'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {Worker}=require('node:worker_threads')
const {randomBytes}=require('node:crypto')
const {Store,day}=require('../lib/core.cjs')
const {FolderSync}=require('../lib/folder-sync.cjs')
const hour={date:'2025-04-02',unit:'hour',hour:12}
function row(i){return {key:i,title:'sample '+i,detail:'dir',ts:+new Date(2025,3,2,12)+i}}
function folder(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-hours-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  return dir
}
function vault(dir){
  const file=path.join(dir,'test.sqlite'),key=randomBytes(32)
  require('../lib/vault.cjs').connect(file,key,'create').close()
  return {file,key}
}
test('实时概览与明细共享最近一分钟，跨分钟滚动且不改变小时统计',t=>{
  const now=+new Date(2026,0,1,12,30,15)
  const clock=t.mock.method(Date,'now',()=>now)
  const s=new Store(':memory:')
  t.after(()=>s.db.close())
  s.put('git','Git',[-60001,-60000,-1,0].map(dt=>({key:String(dt),ts:now+dt,title:String(dt)})))
  const live=s.windowQuery({unit:'live'})
  assert.equal(live.report.count,2)
  assert.equal(live.report.date,'2026-01-01 12:29:15 至 2026-01-01 12:30:15')
  const titles=q=>s.windowQuery(q).rows.map(r=>r.title)
  assert.deepEqual(titles({unit:'live',history:true}),['-1','-60000'])
  clock.mock.mockImplementation(()=>now+1)
  assert.deepEqual(titles({unit:'live'}),['0','-1'])
  assert.deepEqual(titles({unit:'custom',custom:live.period.snapshot,history:true}),['-1','-60000'])
  assert.equal(s.windowQuery({unit:'hour',date:'2026-01-01',hour:12}).total,4)
})
test('fixed hours cache only small pages, preserving filters, visibility and boundaries',t=>{
  let s
  t.after(()=>s?.db.close())
  const {file,key}=vault(folder(t))
  s=new Store(file,key)
  s.put('folder','files',[row(-1),...Array.from({length:55},(_,i)=>row(i)),row(3600000)])
  assert.equal(s.windowQuery(hour).total,0)
  s.visible.add('folder')
  const view={...hour,previewRows:6},a=s.windowQuery(view)
  assert.equal(a.total,55)
  assert.equal(a.rows.length,6)
  assert.equal(s.windowQuery(view),a)
  assert.equal(s.windowQuery({...view,history:true}).rows.length,40)
  assert.equal(s.windowQuery({...view,history:true,page:1}).rows.length,15)
  assert.equal(s.windowQuery({...view,q:'missing'}).total,0)
  assert.equal(s.windowQuery({...view,source:'note'}).total,0)
  assert.equal(s.windowQuery({...view,hour:13}).total,1)
  for(let i=0;i<18;i++)s.windowQuery({...view,hour:i})
  assert.equal(s.windows.size,8)
  assert.notEqual(s.windowQuery({unit:'live'}),s.windowQuery({unit:'live'}))
  s.clear('folder')
  assert.equal(s.windowQuery(view).total,0)
  assert.deepEqual(s.eventCounts(),[])
})
test('queries during a chunked import never expose partial data or failed writes',async t=>{
  let s
  t.after(()=>s?.db.close())
  const {file,key}=vault(folder(t))
  s=new Store(file,key)
  s.visible.add('folder')
  s.put('folder','old',[row(0)])
  const scan=function*(emit,pause){
    for(let i=0;i<700;i++){
      emit(row(i))
      if(pause())yield
    }
    return 700
  }
  const importing=s.putFolder('folder','new',scan)
  assert.ok(s.ingest)
  assert.equal(s.eventCounts()[0].n,1)
  assert.equal(s.windowQuery(hour).total,1)
  assert.equal(s.query({...hour,history:true}).rows[0].name,'old')
  assert.equal(await importing,700)
  assert.equal(s.windowQuery(hour).total,700)
  assert.equal(s.query({...hour,q:'sample 0'}).rows[0].name,'new')
  await assert.rejects(s.putFolder('folder','broken',function*(emit){
    emit(row(800));yield
    throw Error('scan interrupted')
  }),/interrupted/)
  assert.equal(s.ingest,null)
  assert.equal(s.eventCounts()[0].n,700)
  assert.equal(s.windowQuery(hour).total,700)
})
test('retry paths keep unrelated branches indexed',async t=>{
  const root=folder(t)
  for(const name of ['readable','retry']){
    fs.mkdirSync(path.join(root,name))
    fs.writeFileSync(path.join(root,name,'one.txt'),'1')
  }
  const f=new FolderSync({watch:()=>({on(){},close(){}})})
  t.after(()=>f.drop('folder'))
  const run=()=>f.run('folder',root,{recursive:true},produce=>produce(()=>{}))
  assert.equal(run().listed,3)
  f.active.get('folder').retry=new Set(['retry'])
  fs.writeFileSync(path.join(root,'retry','two.txt'),'2')
  const next=run()
  assert.deepEqual([next.incremental,next.listed,next.changed,next.found],[true,2,1,3])
  assert.equal(run().listed,0)
})
test('the worker answers state, overview and history before an ongoing folder sync finishes',{timeout:25000},async t=>{
  const dir=folder(t),{file,key}=vault(dir),root=path.join(dir,'tree')
  fs.mkdirSync(root)
  for(let i=0;i<320;i++)fs.writeFileSync(path.join(root,i+'.txt'),'')
  const s=new Store(file,key)
  s.set('sources',{folder:{path:root,enabled:true,recursive:true}})
  s.set('demo',false)
  s.db.close()
  const w=new Worker(require.resolve('../lib/worker.cjs'),{workerData:{file,key,signedIn:true}})
  try{
    let serial=0
    const receipts=[],pending=new Map()
    w.on('message',m=>{
      const {resolve,reject,action}=pending.get(m.n)
      pending.delete(m.n)
      receipts.push(action)
      if(m.error)reject(Error(m.error));else resolve(m.data)
    })
    const send=(action,arg={})=>new Promise((resolve,reject)=>{
      const n=++serial
      pending.set(n,{resolve,reject,action})
      w.postMessage({n,action,arg})
    })
    await send('state')
    receipts.length=0
    const now=new Date(),period={unit:'hour',date:day(now),hour:now.getHours()}
    const [sync,,overview,history]=await Promise.all([send('syncOne',{id:'folder'}),send('state'),
      send('query',{...period,previewRows:6}),send('query',{...period,history:true})])
    assert.equal(sync.error,'')
    assert.equal(sync.found,320)
    assert.equal(receipts.at(-1),'syncOne')
    assert.equal(overview.total,0)
    assert.equal(history.total,0)
    assert.equal((await send('query',{all:true,history:true})).total,320)
  }finally{await w.terminate()}
})
