'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {EventEmitter}=require('node:events')
const {FolderSync}=require('../lib/folder-sync.cjs')
function rig(t,real=false){
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'daylog-delta-')))
  const file=rel=>path.join(root,rel)
  for(const dir of ['one/sub','two/sub','blocked','node_modules']){
    fs.mkdirSync(file(dir),{recursive:true})
    fs.writeFileSync(file(dir+'/file.md'),'baseline')
  }
  const handles=[]
  let now=0
  const watch=(root,options,notify)=>{
    const h=Object.assign(new EventEmitter(),{notify,close(){this.closed=true;this.emit('close')}})
    handles.push(h)
    return h
  }
  const sync=new FolderSync({now:()=>now,watch:real?undefined:watch})
  t.after(()=>{sync.drop('folder');fs.rmSync(root,{recursive:true,force:true,maxRetries:4})})
  const run=(opts={},write)=>{const rows=[]
    const info=sync.run('folder',root,{blocked:[file('blocked')],recursive:true,...opts},write||(collect=>collect(row=>rows.push(row))))
    return {...info,rows}
  }
  return {file,run,sync,handles,advance:()=>{now+=6*3600000},notify:(event,rel)=>handles.at(-1).notify(event,path.normalize(rel))}
}
test('unchanged tree needs no enumeration and one edit skips unrelated branches',t=>{
  const {file,run,notify}=rig(t)
  assert.equal(run().found,2)
  assert.equal(run().listed,0)
  const modified='one/sub/file.md'
  fs.utimesSync(file(modified),new Date(1000000),new Date(1000000))
  notify('change',modified)
  notify('change',modified)
  const edit=run()
  assert.equal(edit.incremental,true)
  assert.equal(edit.changed,1)
  assert.equal(edit.found,2)
  assert.equal(edit.listed,3)
  assert.equal(edit.rows[0].ts,1000000)
  fs.writeFileSync(file('one/sub/add.md'),'x')
  notify('rename','one/sub/add.md')
  assert.equal(run().found,3)
  fs.renameSync(file('one'),file('new'))
  notify('rename','one');notify('rename','new')
  const moved=run()
  assert.equal(moved.found,3)
  assert.equal(moved.changed,2)
  assert.ok(moved.rows.every(row=>row.key[0].startsWith('new')))
  fs.unlinkSync(file('new/sub/add.md'))
  notify('rename','new/sub/add.md')
  assert.equal(run().found,2)
  assert.equal(run().listed,0)
})
test('uncertain notifications, expired index, scope changes and failed commits force reconciliation',t=>{
  const {run,notify,advance,sync,handles}=rig(t)
  run()
  for(const rel of [null,'',path.join('..','out'),'FOO~1']){
    handles.at(-1).notify('change',rel)
    assert.equal(run().incremental,false)
  }
  handles.at(-1).emit('error',Error('watch failure'))
  assert.equal(run().incremental,false)
  advance()
  assert.equal(run().incremental,false)
  assert.equal(run({recursive:false}).found,0)
  assert.equal(run().found,2)
  assert.equal(run({force:true}).incremental,false)
  notify('change','one/sub/file.md')
  assert.throws(()=>run({},collect=>{collect(()=>{});throw Error('disk full')}),/disk full/)
  assert.equal(run().incremental,false)
  for(let i=0;i<4100;i++)notify('change','two/sub/file.md')
  assert.equal(run().incremental,false)
  sync.drop('folder')
  assert.ok(handles.every(h=>h.closed))
  assert.equal(run().incremental,false)
})
test('events during initial scan remain pending and unavailable monitoring never reuses stale results',t=>{
  const {run,notify,file,sync}=rig(t)
  run({},collect=>{collect(()=>{});fs.writeFileSync(file('two/note.md'),'x');notify('rename','two/note.md')})
  assert.equal(run().found,3)
  sync.drop('folder')
  sync.watch=()=>{throw Error('unavailable')}
  assert.equal(run().incremental,false)
  assert.equal(run().incremental,false)
})
test('real local file notifications include nested files and preserve the manual sync boundary',{skip:process.platform!=='win32'},async t=>{
  const {run,file,sync}=rig(t,true)
  assert.equal(run().found,2)
  // The OS may also notify a directory metadata change (e.g. indexing).
  const next=run()
  assert.equal(next.incremental,true)
  assert.equal(next.changed,0)
  fs.writeFileSync(file('two/sub/real.md'),'x')
  for(let i=0;i<60&&!sync.active.get('folder')?.events;i++){
    await new Promise(resolve=>setTimeout(resolve,50))
    sync.active.get('folder')?.watcher.flush()
  }
  assert.equal(sync.active.get('folder').index.count,2)
  const result=run()
  assert.equal(result.incremental,true)
  assert.equal(result.found,3)
  assert.equal(result.changed,1)
  assert.equal(result.rows[0].title,'real.md')
})

test('real worker reuses index, supports forced scan, pauses watching and starts fresh after reopen',{skip:process.platform!=='win32'},async t=>{
  const {Worker}=require('node:worker_threads')
  const {randomBytes}=require('node:crypto')
  const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'daylog-worker-folder-')))
  const root=path.join(dir,'input'),file=path.join(dir,'test.sqlite'),key=randomBytes(32)
  let worker
  t.after(async()=>{await worker?.terminate();fs.rmSync(dir,{recursive:true,force:true,maxRetries:4})})
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(root,'first.md'),'one')
  require('../lib/vault.cjs').connect(file,key,'create').close()
  const open=()=>new Worker(path.resolve('lib/worker.cjs'),{workerData:{file,key,signedIn:true}})
  worker=open()
  const call=(action,arg={id:'folder'})=>new Promise((resolve,reject)=>{
    worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    worker.postMessage({n:1,action,arg})
  })
  await call('connectRoots',{type:'folder',paths:[root],recursive:true})
  assert.equal((await call('syncOne')).found,1)
  assert.equal((await call('sync'))[0].incremental,true)
  fs.writeFileSync(path.join(root,'second.md'),'two')
  let result
  for(let i=0;i<30;i++){
    await new Promise(r=>setTimeout(r,70))
    result=await call('syncOne')
    if(result.found===2)break
  }
  assert.equal(result.found,2)
  assert.equal(result.changed,1)
  assert.equal(result.incremental,true)
  assert.equal((await call('syncOne',{id:'folder',force:true})).incremental,false)
  assert.equal((await call('query',{source:'folder',all:true})).total,2)
  await call('enable',{id:'folder',enabled:false})
  await call('enable',{id:'folder',enabled:true})
  assert.equal((await call('syncOne')).incremental,false)
  await worker.terminate()
  worker=open()
  assert.equal((await call('query',{source:'folder',all:true})).total,0)
  assert.equal((await call('syncOne')).incremental,false)
  assert.equal((await call('query',{source:'folder',all:true})).total,2)
  await call('clear')
  assert.equal((await call('query',{source:'folder',all:true})).total,0)
})
