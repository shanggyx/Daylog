const test=require('node:test')
const assert=require('node:assert/strict')
const {Store}=require('../lib/core.cjs')
const {identity}=require('../lib/assistant.cjs')
const {TaskHub}=require('../lib/tasks.cjs')
const {decode}=require('../lib/intent-router.cjs')
const {simpleIntent}=require('../ui/intent.js')
const {mkdtempSync,rmSync}=require('node:fs')
const path=require('node:path')
const local={mode:'local',model:'router',base:'http://localhost:5111/v1'}
const remote={mode:'cloud',model:'writer',base:'https://example.invalid/v1',secret:'fixture'}
const task='之前有个叫课程笔记的目录，我忘了放哪了，能翻出来吗？'
const reply=JSON.stringify({kind:'files',names:['课程笔记'],type:'folder'})
function setup(t,active=local){
  const dir=mkdtempSync(path.join(require('node:os').tmpdir(),'daylog-intent-'))
  const file=path.join(dir,'work.db')
  const store=new Store(file)
  store.set('model',active);store.set('profiles',[remote,local]);store.db.close()
  const calls=[],effects=[]
  let hub
  function open(){
    hub=new TaskHub(file,null,{
      bridge:{info:()=>({installed:true,router:true})},
      generate:async(cfg,messages)=>{calls.push({cfg,messages});return reply},
      desktop:{run:async(plan,preview)=>{effects.push({plan,preview});return {status:'done'}}}
    })
    clearTimeout(hub.timer);hub.schedule=()=>{}
    return hub
  }
  open()
  t.after(()=>{if(!hub.closed)hub.close();rmSync(dir,{recursive:true,force:true})})
  return {hub,dir,calls,effects,open,ask:()=>hub.intent.identify({text:task,model:identity(local)})}
}
test('simple actions bypass classification, ambiguous language uses a model',async t=>{
  const {hub,calls}=setup(t)
  for(const text of ['打开桌面','打开几个文件','查找文件夹 课程笔记','打开 QQ 群聊 课程群','打开 A.pdf 和 B.pdf']){
    assert.ok(simpleIntent(text),text)
    assert.equal((await hub.intent.identify({text})).source,'rule')
  }
  for(const text of [task,'帮我写一封申请信','修复 README 的错别字','打开思路','打开之前那个文件夹'])assert.equal(simpleIntent(text),null)
  assert.equal(calls.length,0)
  assert.equal(hub.snapshot().jobs.length,0)
})
test('classification sees only supplied task and does not start work, desktop confirmation restricted to search',async t=>{
  const {hub,ask,effects,calls,dir}=setup(t)
  hub.setProject(dir)
  const choice=await ask()
  assert.equal(choice.route,'desktop')
  assert.equal(effects.length,0)
  assert.equal(calls.length,1)
  assert.equal(calls[0].messages.length,2)
  assert.deepEqual(calls[0].messages[1],{role:'user',content:task})
  assert.ok(!JSON.stringify(calls[0].messages).includes(dir))
  const ticket=choice.ticket
  assert.throws(()=>hub.add({text:'打开另一个文件',ticket}),/失效/)
  assert.throws(()=>hub.add({text:task,ticket:'wrong'}),/失效/)
  hub.add({text:task,ticket,route:'t3',preview:true})
  assert.equal(effects[0].preview,true)
  await new Promise(resolve=>setImmediate(resolve))
  const id=hub.add({text:task,ticket,route:'api',model:identity(remote)})
  assert.deepEqual(effects[1].plan,{kind:'files',names:['课程笔记'],type:'folder',search:true})
  assert.equal(hub.get(id).route,'desktop')
  assert.throws(()=>hub.add({text:task,ticket}),/失效/)
})
test('classifier selection is per account and cloud needs opt-in, rules-only persists across reopen',async t=>{
  const {hub,open,ask,calls}=setup(t,remote)
  assert.equal(hub.intentModel(),'')
  await assert.rejects(ask(),/选择/)
  assert.equal(calls.length,0)
  hub.setIntentModel(identity(remote))
  assert.throws(()=>hub.setIntentModel('missing'))
  hub.close()
  const again=open()
  assert.equal(again.intentModel(),identity(remote))
  again.setIntentModel('')
  again.close()
  assert.equal(open().intentModel(),'')
})
test('malformed tools, injected fields and invented targets are rejected without fallback side effects',async t=>{
  const {hub,ask,effects}=setup(t)
  for(const data of [null,[],{kind:'shell'},{kind:'t3',project:'x'},{kind:'qq',name:'课程笔记'},{kind:'pick',folder:1},
    {kind:'files',names:['虚构'],type:'file'},{kind:'files',names:[],type:'any'},{kind:'api',prompt:'替换输入'}]){
    assert.throws(()=>decode(JSON.stringify(data),task))
  }
  hub.generate=async()=>'<html>'
  await assert.rejects(ask(),/无效/)
  hub.generate=async()=>'{"kind":"clarify"}'
  assert.equal((await ask()).route,'clarify')
  assert.equal(hub.snapshot().jobs.length,0)
  assert.deepEqual(effects,[])
  assert.equal(decode('{"kind":"files","type":"file","names":[".gitignore"]}','找到 .gitignore').plan.search,true)
  assert.equal(decode('{"kind":"qq","name":"考研"}','去 QQ 看看考研群').route,'clarify')
})
test('engineering still needs a project and writing uses original text with the chosen execution profile',async t=>{
  const {hub,ask,dir}=setup(t)
  hub.generate=async()=>'{"kind":"t3"}'
  const a=await ask()
  assert.throws(()=>hub.add({text:task,ticket:a.ticket}),/工程任务/)
  hub.setProject(dir)
  assert.equal(hub.get(hub.add({text:task,project:dir,ticket:a.ticket})).route,'auto')
  hub.generate=async()=>'{"kind":"api"}'
  const b=await ask()
  const j=hub.get(hub.add({text:task,model:identity(remote),ticket:b.ticket}))
  assert.equal(j.model,identity(remote))
  assert.equal(j.text,task)
  assert.equal(j.project,'')
})
test('late, cancelled, superseded and expired classifications cannot submit a task',async t=>{
  const {hub,ask}=setup(t)
  const a=await ask()
  hub.intent.pending.until=0
  assert.throws(()=>hub.add({text:task,ticket:a.ticket}),/失效/)
  const b=await ask()
  hub.setIntentModel(identity(local))
  assert.throws(()=>hub.add({text:task,ticket:b.ticket}),/失效/)
  let finish
  hub.generate=()=>new Promise(resolve=>{finish=resolve})
  const pending=ask()
  hub.intent.cancel()
  finish(reply)
  await assert.rejects(pending)
  assert.equal(hub.intent.pending,null)
  assert.equal(hub.snapshot().jobs.length,0)
})


test('one submit dispatches simple local, conversational search and text, no duplicate model call',async t=>{
  const {hub,calls,effects}=setup(t)
  const send=text=>hub.submit({route:'auto',intentModel:identity(local),text})
  const a=await send('打开桌面')
  assert.equal(a.source,'rule')
  assert.equal(calls.length,0)
  assert.equal(effects.length,1)
  const b=await send(task)
  assert.equal(hub.get(b.id).route,'desktop')
  assert.equal(effects[1].plan.search,true)
  assert.equal(calls.length,1)
  hub.generate=async()=>'{"kind":"api"}'
  const c=await send('给我起草一段说明')
  assert.equal(hub.get(c.id).route,'api')
  assert.equal(hub.get(c.id).model,identity(local))
  assert.equal(hub.get(c.id).text,'给我起草一段说明')
  assert.equal(hub.approval,null)
})
test('T3 requires one matching approval, editing, cancellation and replay cannot queue work',async t=>{
  const {hub,dir}=setup(t)
  hub.generate=async()=>'{"kind":"t3"}'
  const text='删除项目旧文件',submit=()=>hub.submit({text,route:'auto',intentModel:identity(local)})
  const first=await submit()
  assert.match(first.reason,/删除/)
  assert.equal(hub.snapshot().jobs.length,0)
  hub.setProject(dir)
  const approve=(key,changes)=>hub.approve({key,text,project:dir,...changes})
  assert.throws(()=>approve(first.approval),'changing project invalidates the pending approval')
  assert.throws(()=>approve(first.approval,{text:'不同任务'}))
  assert.throws(()=>approve(first.approval,{project:'D:\\other'}))
  hub.cancelSubmission()
  assert.throws(()=>approve(first.approval))
  const b=await submit()
  const result=approve(b.approval)
  assert.equal(hub.get(result.id).text,text)
  assert.throws(()=>approve(b.approval))
  for(const route of ['chain','codex','cursor','antigravity','t3']){
    const pending=await hub.submit({route,text:'修改代码',model:'default',project:dir})
    assert.ok(pending.approval)
    hub.approval.until=0
    assert.throws(()=>hub.approve({key:pending.approval,text:'修改代码',project:dir}))
  }
  assert.equal(hub.snapshot().jobs.length,1)
})
test('project switch and preview downshift cannot approve a different job',async t=>{
  const {hub,dir}=setup(t)
  hub.setProject(dir)
  const text='实现一个活动页',opts={route:'t3',text,project:dir}
  const a=await hub.submit(opts)
  assert.ok(a.canPreview)
  const sub=mkdtempSync(path.join(dir,'task-'))
  hub.setProject(sub); hub.setProject(dir)
  assert.throws(()=>hub.approve({text,key:a.approval,project:dir}))
  const b=await hub.submit(opts)
  const id=hub.approve({key:b.approval,text,project:dir,previewOnly:true}).id
  assert.equal(hub.get(id).preview,true)
  assert.throws(()=>hub.approve({key:b.approval,text,project:dir}))
  const c=await hub.submit({...opts,route:'cursor',model:'default'})
  assert.equal(c.canPreview,false)
  assert.throws(()=>hub.approve({key:c.approval,text,project:dir,previewOnly:true}))
})
test('unclear and cancelled submissions leave no queue or desktop side effects',async t=>{
  const {hub,effects}=setup(t)
  const submit=()=>hub.submit({text:task,route:'auto',intentModel:identity(local)})
  hub.generate=async()=>'{"kind":"clarify"}'
  assert.ok((await submit()).clarify)
  assert.ok((await hub.submit({text:'打开 QQ 群聊',route:'auto'})).clarify)
  let release
  hub.generate=()=>new Promise(resolve=>{release=resolve})
  const inflight=submit()
  hub.cancelSubmission()
  release(reply)
  await assert.rejects(inflight)
  assert.equal(hub.snapshot().jobs.length,0)
  assert.equal(effects.length,0)
})
test('model can request opening only when text explicitly asks for it',()=>{
  const result='{"kind":"files","names":["课程笔记"],"type":"folder","action":"open"}'
  assert.equal(decode(result,task).plan.search,true)
  assert.equal(decode(result,'请把课程笔记打开').plan.search,false)
  assert.equal(decode(result,'课程笔记只查找，不要打开').plan.search,true)
})


test('reject conflicting local actions and unwarranted picker, clear any hidden reviewer on auto routing',async t=>{
  const {hub,effects}=setup(t)
  assert.throws(()=>decode('{"kind":"pick","folder":false}',task))
  assert.equal(decode('{"kind":"pick","folder":false}','我想挑几个文件').plan.kind,'pick')
  hub.generate=async(_cfg,messages)=>messages[1].content.includes('QQ')?'{"kind":"qq","name":"课程群"}':reply
  for(const text of ['删除课程笔记后打开目录','delete 课程笔记 then open folder','打开 QQ 群聊 课程群并发送消息']){
    const r=await hub.submit({route:'auto',text,intentModel:identity(local)})
    assert.ok(r.clarify)
  }
  assert.equal(effects.length,0)
  hub.generate=async()=>'{"kind":"api"}'
  const j=await hub.submit({route:'auto',text:'写一段祝福语',review:identity(remote),intentModel:identity(local)})
  assert.equal(hub.get(j.id).review,'')
})


test('rules-only auto discards stale model choices and does not execute compound local requests',async t=>{
  const {hub,dir,effects}=setup(t)
  hub.setProject(dir)
  for(const text of ['打开并删除文件夹 a','C:\\a.txt 删除']){
    const r=await hub.submit({route:'auto',text})
    assert.ok(r.clarify||r.approval)
  }
  assert.equal(effects.length,0)
  const text='重构测试模块'
  const pending=await hub.submit({route:'auto',model:'previous',review:identity(remote),text,project:dir})
  assert.equal(pending.review,'')
  assert.equal(pending.model,'')
  const {id}=hub.approve({key:pending.approval,text,project:dir})
  assert.equal(hub.get(id).review,'')
})
