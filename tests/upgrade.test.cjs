const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {Store,range,day}=require('../lib/core.cjs')
const {Media,serveMedia,location,MAX}=require('../lib/media.cjs')
const {ModelService,configure,publicConfig,complete,prompt}=require('../lib/model.cjs')
const {Worker}=require('node:worker_threads')
const {Accounts}=require('../lib/accounts.cjs')
function tmp(){
  return fs.mkdtempSync(path.join(os.tmpdir(),'daylog-v3-'))
}
const png=fs.readFileSync(path.resolve('ui/icon.png'))
test('live span, rollover, leap year and every granularity',()=>{
  const end=+new Date('2026-01-01T00:12:00')
  const r=range('','live',0,0,end)
  assert.equal(r.start,end-3600000)
  assert.equal(r.last,'2026-01-01')
  assert.equal(r.first,'2025-12-31')
  assert.equal(range('2025-12-31','hour',1,23).first,'2026-01-01')
  assert.equal(range('2025-12-31','hour',1,23).hour,0)
  assert.equal(range('2024-02-29','year',1).last,'2025-12-31')
  const store=new Store(':memory:')
  store.put('git','Git',[{ts:end,title:'midnight'}])
  for(const unit of ['hour','day','week','month','year'])assert.equal(store.query({date:r.last,hour:0,unit}).report.count,1)
  assert.equal(store.query({date:r.last,hour:1,unit:'hour'}).total,0)
})
test('disabled source, independent summary switch and excluded row stay searchable, never in report or prompt',async()=>{
  const root=tmp(),input=path.join(root,'events.json')
  const worker=new Worker(path.resolve('lib/worker.cjs'),{workerData:{file:path.join(root,'data.sqlite')}})
  let n=0
  const call=(action,arg)=>new Promise((resolve,reject)=>{
    worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    worker.postMessage({action,arg,n:++n})
  })
  const id='reading',hour=new Date().getHours()
  fs.writeFileSync(input,JSON.stringify([{book:'SECRET_ITEM',finished:Date.now()}]))
  try{
    await call('install',path.resolve('plugins/reading.json'))
    await call('enable',{id,enabled:true,path:input})
    await call('note',{title:'kept',detail:'only my notes'})
    const entry=(await call('query',{source:id})).rows[0]
    async function verify(){
      const h=await call('query',{history:true,q:'SECRET_ITEM'})
      assert.equal(h.total,1)
      assert.equal((await call('query',{history:true,included:true,source:id})).total,0)
      for(const unit of ['live','hour','day','week','month','year']){
        const result=await call('query',{unit,hour})
        assert.equal(result.report.count,1)
        assert.equal(result.rows[0].title,'kept')
        assert.ok(!JSON.stringify(result).includes('SECRET_ITEM'))
        assert.ok(!JSON.stringify(prompt(result.report)).includes('SECRET_ITEM'))
      }
    }
    await call('enable',{id,enabled:false});await verify()
    await call('enable',{id,enabled:true})
    assert.equal((await call('query',{})).total,2)
    await call('includeSource',{id,include:false})
    await call('sync');await verify()
    await call('includeSource',{id,include:true})
    await call('omit',{id:entry.id,omit:true})
    await call('sync');await verify()
    await call('omit',{id:entry.id,omit:false})
    assert.equal((await call('query',{})).total,2)
  }finally{await worker.terminate();fs.rmSync(root,{recursive:true,force:true})}
})
test('resync enriches a legacy URL without duplicates and still matches URL paths',()=>{
  const db=new Store(':memory:')
  const old={key:[7,10,'a.test'],ts:10,title:'A',detail:'a.test'}
  db.put('chrome','Chrome',[old])
  db.put('chrome','Chrome',[{...old,detail:'https://a.test/tasks/42?q=dev#work'}])
  assert.equal(db.query({all:true}).total,1)
  assert.equal(db.query({all:true,q:'/tasks/42'}).total,1)
  assert.equal(db.query({all:true,q:'https://a.test/tasks/42?q=dev#work',exact:true}).total,1)
})
test('media boundaries, invalid signature, abort, cleanup, playback ranges and account generation',async()=>{
  const dir=tmp(),accounts=new Accounts(dir)
  assert.throws(()=>accounts.file(),/请先登录/)
  const session=await accounts.dispatch('register',{name:'media',password:'Photo-test-29!'},0,null,async()=>{})
  const file=accounts.file(),store=new Store(file,accounts.master)
  const m=new Media(store,file)
  try{
    assert.throws(()=>m.begin({size:MAX+1,name:'bad.jpg'}))
    const huge=m.begin({size:MAX,name:'limit.mp4'})
    assert.throws(()=>m.append({id:huge,chunk:Buffer.alloc(24)}))
    assert.throws(()=>m.save('bad','',[huge]))
    m.abort([huge]);assert.equal(fs.existsSync(location(file,huge)),false)
    const id=m.begin({size:png.length,name:'demo.png'})
    m.append({id,chunk:png.subarray(0,12)})
    m.append({id,chunk:png.subarray(12)})
    const note=m.save('test','',[id])
    assert.equal(store.query({}).rows[0].attachments[0].mime,'image/png')
    const serve=(range,g=session.generation)=>serveMedia(new Request('daylog-media://local/'+g+'/'+id,{headers:{range}}),accounts,(_,arg)=>store.db.prepare('SELECT * FROM attachments WHERE id=?').get(arg.id))
    const resp=await serve('bytes=2-9')
    assert.equal(resp.status,206)
    assert.deepEqual(Buffer.from(await resp.arrayBuffer()),png.subarray(2,10))
    assert.equal((await serve('bytes=123456789-')).status,416)
    assert.equal((await serve('bytes=0-',0)).status,403)
    m.erase(note)
    assert.ok(!fs.existsSync(location(file,id)))
    assert.equal((await serve('bytes=0-')).status,404)
  }finally{store.db.close();accounts.db.close();fs.rmSync(dir,{recursive:true,force:true})}
})
test('cloud keys stay bound to endpoint, prompts exclude URL details and local connections carry no keys',async()=>{
  const mockSafe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  const base='https://api.example.invalid/v1'
  const cfg=configure({mode:'cloud',base,model:'demo',key:'fake-example'},null,mockSafe)
  assert.equal(publicConfig(cfg).secret,undefined)
  assert.throws(()=>configure({...cfg,base:'https://other.invalid/v1'},cfg,mockSafe))
  assert.throws(()=>configure({mode:'local',base,model:'x'},cfg,mockSafe))
  assert.throws(()=>configure({mode:'cloud',base:'http://example.com',model:'x'},cfg,mockSafe))
  const db=new Store(':memory:')
  db.put('edge','Edge',[{title:'sample https://test.test/private',detail:'https://test.test/private',ts:Date.now()}])
  const msg=prompt(db.query({}).report)
  assert.ok(!JSON.stringify(msg).includes('private'))
  for(const candidate of [cfg,{mode:'local',base:'http://127.0.0.1:1234/v1',model:'demo'}]){
    const result=await complete(candidate,msg,mockSafe,null,async(url,options)=>{
      assert.equal(url,candidate.base+'/chat/completions')
      assert.equal(options.headers.Authorization,candidate===cfg?'Bearer fake-example':undefined)
      return {choices:[{message:{content:'<think>hidden</think>report'}}]}
    })
    assert.equal(result,'report')
  }
  const svc=new ModelService(async action=>action==='modelGet'?cfg:db.query({}),mockSafe)
  await assert.rejects(svc.run('generate',{signature:'stale'}),/更新/)
})
test('500 MiB media persisted in 2 MiB chunks and readable after database reopen',async()=>{
  const root=tmp(),file=path.join(root,'demo.sqlite')
  let db=new Store(file)
  try{
    let media=new Media(db,file)
    const id=media.begin({name:'limit.png',size:MAX})
    const block=Buffer.alloc(2*1024*1024)
    png.copy(block)
    for(let n=0;n<MAX;n+=block.length)media.append({id,chunk:block})
    const note=media.save('500 MB','',[id])
    assert.equal(fs.statSync(location(file,id)).size,MAX)
    db.db.close()
    db=new Store(file)
    media=new Media(db,file)
    assert.equal(db.query({all:true}).rows[0].attachments[0].size,MAX)
    assert.equal(fs.statSync(location(file,id)).size,MAX)
    media.erase(note)
    assert.ok(!fs.existsSync(location(file,id)))
  }finally{db.db.close();fs.rmSync(root,{recursive:true,force:true})}
})
