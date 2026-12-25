'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {Worker}=require('node:worker_threads')
const {randomUUID,randomBytes}=require('node:crypto')
const {topic,candidate,titlePrompt}=require('../lib/chat-title.cjs')
const {Store}=require('../lib/core.cjs')
const {Chats}=require('../lib/chats.cjs')
const {ModelService}=require('../lib/model.cjs')
const provider='["local","http://localhost:1234/v1","demo"]'
const question='你好，可以帮我看看 Chrome 为什么一直无法同步完整的历史记录吗？'
function start(c,title=question){
  return c.start({id:randomUUID(),title,provider})
}
function fixture(t){
  const store=new Store(':memory:')
  t.after(()=>store.db.close())
  return new Chats(store,{remove(){}})
}
test('title prompt is bounded and stripped of common credentials, links, paths and fenced code',()=>{
  for(const text of ['在吗？','你好！','谢谢你','Hi','继续','ok'])assert.equal(topic(text),null)
  const input=topic(question+' https://example.org/private?a=1 daylog://chat/123 D:\\private\\notes token=mypass test@private.io sk-abcdefg '+'```private code```'+'对话'.repeat(2000)).input
  assert.ok(Array.from(input).length<=640)
  assert.doesNotMatch(JSON.stringify(titlePrompt(input)),/mypass|private|sk-abcdefg|daylog:\/\/|example\.org/)
  assert.equal(topic('请帮我修复密码登录').local,'修复密码登录')
  assert.equal(topic('我今天做了什么？').local,'今日活动回顾')
  assert.equal(candidate('标题：“修复邮件同步”'),'修复邮件同步')
  for(const v of ['','标题','好的，以下是','<b>注入</b>','URL https://foo.com','password=foo','两行\n解释','x'.repeat(90)])assert.equal(candidate(v),undefined)
})
test('manual rename wins before and after dispatch even when title did not change',t=>{
  const c=fixture(t),id=start(c),second=start(c)
  c.rename({id,title:'个人命名'})
  assert.equal(c.planTitle(id,question),undefined)
  const job=c.planTitle(second,question)
  const original=c.requireThread(second).title
  c.rename({id:second,title:original})
  assert.equal(c.finishTitle({...job,text:'延迟返回的标题'}),undefined)
  assert.equal(c.requireThread(second).title,original)
  assert.equal(c.requireThread(id).title,'个人命名')
})
test('independent chats keep order, deduplicate model titles, ignore stale tickets and deleted rows',t=>{
  const c=fixture(t),a=start(c),b=start(c),d=start(c)
  const order=c.list(),one=c.planTitle(a,question),two=c.planTitle(b,question),late=c.planTitle(d,question)
  assert.equal(c.finishTitle({...two,ticket:one.ticket,text:'错配'}),undefined)
  assert.equal(c.finishTitle({...two,text:'Chrome 历史同步'}),'Chrome 历史同步')
  assert.equal(c.finishTitle({...one,text:'Chrome 历史同步'}),'Chrome 历史同步 (2)')
  assert.equal(c.finishTitle({...one,text:'重复'}),undefined)
  assert.deepEqual(c.list().map(r=>[r.id,r.updated]),order.map(r=>[r.id,r.updated]))
  c.remove(d)
  assert.equal(c.finishTitle({...late,text:'已经删除'}),undefined)
  assert.equal(c.naming.size,0)
})
test('encrypted worker waits through greetings, preserves legacy and branch names, names only once across restart',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog826-'))
  const file=path.join(root,'sample.sqlite'),key=randomBytes(32)
  require('../lib/vault.cjs').connect(file,key,'create').close()
  const db=new Store(file,key),legacy=randomUUID()
  db.db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(legacy,'旧版本自定义名称',1,provider)
  db.db.close()
  const open=()=>new Worker(path.resolve('lib/worker.cjs'),{workerData:{file,key,signedIn:true}})
  let w=open()
  t.after(async()=>{await w.terminate();fs.rmSync(root,{recursive:true,force:true,maxRetries:5})})
  const call=(action,arg)=>new Promise((resolve,reject)=>{
    w.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    w.postMessage({n:1,action,arg})
  })
  const commit=(id,question)=>call('chatCommit',{id,question,answer:'private-answer',provider,autoTitle:true})
  const id=randomUUID()
  await call('chatStart',{id,title:'你好',provider})
  assert.equal(await commit(id,'你好'),id)
  await w.terminate();w=open()
  const {job}=await commit(id,question)
  assert.equal(job.input,question)
  assert.equal(await call('finishTitle',{...job,text:'定位 Chrome 同步失败'}),'定位 Chrome 同步失败')
  const num=(await call('chatRead',{id}))[0].num
  const child=await call('chatFork',{id,num})
  assert.equal(await commit(child,question),child)
  assert.equal(await commit(legacy,question),legacy)
  await w.terminate();w=open()
  assert.equal(await commit(id,'帮我写个新程序'),id)
  const titles=Object.fromEntries((await call('chatList')).map(t=>[t.id,t.title]))
  assert.equal(titles[id],'定位 Chrome 同步失败')
  assert.match(titles[child],/分支/)
  assert.equal(titles[legacy],'旧版本自定义名称')
  assert.ok(!fs.readFileSync(file).includes('定位 Chrome 同步失败'))
})
test('a slow naming call cannot hold up sending, or cross account shutdown',async t=>{
  const cfg={mode:'local',base:'http://localhost:1234/v1',model:'demo'}
  const id=randomUUID(),job={id,ticket:randomUUID(),input:question}
  const events=[],actions=[]
  const service=new ModelService(async action=>{
    actions.push(action)
    if(action==='chatCommit')return {id,job}
  },{},e=>events.push(e))
  let finish
  t.mock.method(global,'fetch',async(url,opts)=>{
    assert.equal(url,cfg.base+'/chat/completions')
    const body=JSON.parse(opts.body)
    assert.equal(body.model,'demo')
    assert.deepEqual(body.messages,titlePrompt(question))
    return new Promise(resolve=>{finish=()=>resolve(Response.json({choices:[{message:{content:'已退出账户'}}]}))})
  })
  assert.equal(await service.saveChat('chatCommit',{id,question,answer:'private-answer'},cfg),id)
  assert.equal(service.busy,false)
  assert.equal(service.titleJobs.size,1)
  service.stopTitles()
  finish()
  await new Promise(resolve=>setImmediate(resolve))
  assert.deepEqual(actions,['chatCommit'])
  assert.equal(events.length,0)
})
test('model errors keep the fallback and never trigger reply retries',async t=>{
  const c=fixture(t),id=start(c),job=c.planTitle(id,question)
  const fallback=c.requireThread(id).title
  const service=new ModelService(async (a,v)=>c.finishTitle(v),{})
  t.mock.method(global,'fetch',async()=>{throw Error('offline')})
  await service.nameChat({mode:'local',base:'http://localhost/v1',model:'demo'},job)
  assert.equal(c.requireThread(id).title,fallback)
  assert.equal(c.naming.size,0)
  assert.equal(c.planTitle(id,question),undefined)
})
