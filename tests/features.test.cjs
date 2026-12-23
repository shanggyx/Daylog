const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {Store}=require('../lib/core.cjs')
const {initialize,warning}=require('../lib/home.cjs')
const {profiles,changeModel,identity,lookup,enrich}=require('../lib/assistant.cjs')
const {ModelService}=require('../lib/model.cjs')
const {Chats}=require('../lib/chats.cjs')
const {Media,location}=require('../lib/media.cjs')
const {plan,transfer}=require('../lib/transfer.cjs')
function tmp(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-features-'))
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  return dir
}
test('first run creates a dedicated folder, reuses it and preserves legacy data',async t=>{
  const dir=tmp(t),parent=path.join(dir,'UserData')
  const original=new Store(path.join(dir,'daylog.sqlite'))
  original.note('before migration','')
  original.db.close()
  const target=await initialize(dir,parent)
  assert.equal(path.dirname(target),parent)
  assert.equal(await initialize(dir,parent),target)
  const after=new Store(path.join(target,'daylog.sqlite'))
  try{assert.equal(after.query({all:true}).rows[0].title,'before migration')}finally{after.db.close()}
  const fresh=tmp(t)
  assert.equal(path.dirname(await initialize(fresh,parent)),parent)
})
test('thresholds 1 to 100, both quota classes measured independently',()=>{
  const data={quotas:{files:32*1024**3,videos:64*1024**3},used:{files:32*1024**3,videos:50*1024**3}}
  assert.deepEqual(warning(data),['files'])
  assert.deepEqual(warning(data,100),['files'])
  assert.deepEqual(warning(data,70),['files','videos'])
  for(const n of [0,-1,101,1.5,NaN])assert.throws(()=>warning(data,n))
})
test('history recall respects disabled sources, per-note omission, sync and tool allowlist',()=>{
  const db=new Store(':memory:')
  try{
    db.set('sources',{chrome:{enabled:true,summarize:false},git:{enabled:true},outline:{enabled:true}})
    db.set('plugins',[require('../plugins/outline.json')])
    db.put('chrome','Chrome',[{key:'x',title:'private_browser',ts:Date.now(),detail:'secret'}])
    const id=db.note('omitted_note','test')
    db.db.prepare('INSERT INTO omitted VALUES(?)').run(id)
    const seen=[]
    const sync=k=>{seen.push(k);db.put('git','Git',[{key:'1',title:'allowed_commit',ts:Date.now(),detail:''}]);return {}}
    const result=lookup(db,'我今天做了什么？','auto',sync)
    assert.match(result.text,/allowed_commit/)
    assert.doesNotMatch(result.text,/omitted_note|private_browser/)
    assert.deepEqual(seen,['git'])
    assert.equal(lookup(db,'天气如何','auto',sync),null)
    assert.equal(lookup(db,'我今天做了什么','off',sync),null)
    assert.match(lookup(db,'/历史 commit','auto',sync).text,/allowed_commit/)
    assert.equal(lookup(db,'/outline abc','auto',sync).text,'- [ ] abc')
    assert.throws(()=>lookup(db,'/transfer c','auto',sync))
    assert.throws(()=>lookup(db,'看记录','source:chrome',sync))
  }finally{db.db.close()}
})
test('multiple profiles switch within a thread, isolate providers, remove chat attachments on delete',t=>{
  const file=path.join(tmp(t),'daylog.sqlite'),db=new Store(file)
  const media=new Media(db,file),chats=new Chats(db,media)
  try{
    const a={mode:'local',base:'http://127.0.0.1:123/v1',model:'a'},b={...a,model:'b'},c={mode:'cloud',base:'https://example.invalid',model:'c'}
    db.set('model',a)
    changeModel(db,'modelSet',b)
    assert.deepEqual(profiles(db),[b,a])
    assert.deepEqual(changeModel(db,'profileSelect',identity(a)),a)
    assert.equal(changeModel(db,'profileRemove',identity(a)).mode,'rules')
    assert.deepEqual(profiles(db),[b])
    const key=media.begin({name:'test.txt',size:4})
    media.append({id:key,chunk:Buffer.from('text')})
    const id=chats.commit({provider:identity(a),question:'private',answer:'text',ids:[key]})
    const query={id,switchable:true,question:'next'}
    assert.equal(chats.context({...query,provider:identity(b)}).length,3)
    assert.equal(chats.context({...query,provider:identity(c)}).length,1)
    chats.commit({...query,provider:identity(c),answer:'cloud'})
    assert.equal(chats.context({...query,provider:identity(b)}).length,1)
    assert.equal(chats.read(id)[0].files[0].name,'test.txt')
    assert.equal(media.usage().used.files,4)
    chats.remove(id)
    assert.equal(media.usage().used.files,0)
    assert.ok(!fs.existsSync(location(file,key)))
  }finally{db.db.close()}
})
test('cloud input mismatch denied and valid media blocked until explicit confirmation',async t=>{
  const cfg={mode:'cloud',base:'https://example.invalid/v1',model:'v',secret:'AAAA'}
  let approvals=0,posts=0
  t.mock.method(globalThis,'fetch',async()=>{posts++;throw Error('unexpected')})
  const svc=new ModelService(async a=>a==='modelGet'?cfg:a==='chatContext'?[{role:'user',content:'q'}]:null,{decryptString:()=>''},undefined,async()=>{approvals++;return false})
  const arg={provider:identity(cfg),question:'q',target:'off',inputs:[{text:'private',images:[]}],ids:[]}
  await assert.rejects(svc.run('chatSend',arg),/不一致/)
  await assert.rejects(svc.run('chatSend',{...arg,ids:['one']}),/已取消/)
  assert.equal(approvals,1)
  assert.equal(posts,0)
  assert.throws(()=>enrich([{content:'q'}],null,[{text:'x',images:['https://example.invalid']}]))
})
test('folder move rejects recursive destinations, protected paths and conflicts',t=>{
  const root=tmp(t),from=path.join(root,'from'),dst=path.join(root,'target')
  fs.mkdirSync(from);fs.mkdirSync(dst)
  assert.throws(()=>plan(root,dst))
  assert.throws(()=>plan(from,dst,[from]))
  assert.throws(()=>plan(from,dst,[dst]))
  fs.mkdirSync(path.join(dst,'from'))
  assert.throws(()=>plan(from,dst),/同名/)
})
test('Windows native folder transfer with spaces and Unicode',{skip:process.platform!=='win32'||!process.env.DAYLOG_TRANSFER_TEST},async t=>{
  const root=tmp(t),from=path.join(root,'临时 test & 1'),dst=path.join(root,'目标')
  fs.mkdirSync(from);fs.mkdirSync(dst)
  fs.writeFileSync(path.join(from,'data.txt'),'abc')
  const to=await transfer(plan(from,dst,[]),[])
  assert.equal(fs.readFileSync(path.join(to,'data.txt'),'utf8'),'abc')
  assert.ok(!fs.existsSync(from))
})
