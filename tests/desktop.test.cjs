const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {setTimeout:wait}=require('node:timers/promises')
const {Desktop,searchFiles,desktopIntent:parse}=require('../lib/desktop.cjs')
const {TaskHub}=require('../lib/tasks.cjs')
function fixture(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-local-'))
  const stores=[]
  t.after(()=>{for(const h of stores)if(!h.closed)h.close();fs.rmSync(base,{recursive:true,force:true})})
  const root=path.join(base,'desk'),privateDir=path.join(root,'private'),opened=[],shown=[]
  for(const dir of [privateDir,'A','B','A/课程笔记','B/课程笔记','A/项目清单'].map(p=>path.resolve(root,p)))fs.mkdirSync(dir,{recursive:true})
  for(const name of ['A/周报.pdf','B/方案.txt','A/工具.cmd','private/账户.txt','A/另一份周报.pdf'])fs.writeFileSync(path.join(root,name),'fixture')
  const desktop=new Desktop({roots:()=>[[root]],directories:{desktop:root},blocked:[privateDir],
    pick:async()=>[],open:p=>{opened.push(p)},reveal:p=>shown.push(p),apps:{open:async id=>{opened.push(id);return {status:'done'}}}})
  const bridge={info:()=>({installed:false,router:false}),launch:()=>assert.fail('T3 called')}
  const make=()=>{const h=new TaskHub(path.join(base,'tasks.db'),null,{desktop,bridge});stores.push(h);return h}
  const hub=make()
  async function run(text,options={}){
    const id=hub.add({route:'auto',text,...options})
    for(let i=0;i<200;i++){
      const j=hub.snapshot().jobs.find(x=>x.id===id)
      if(j.status!=='localRunning')return j
      await wait(10)
    }
    throw Error('local task timeout')
  }
  return {hub,make,run,root,desktop,opened,shown}
}
test('route everyday tasks without an engineering project',()=>{
  assert.deepEqual(parse('帮我找一下 JobPrepare 文件夹'),{kind:'files',type:'folder',names:['JobPrepare'],search:true})
  assert.deepEqual(parse('打开几个文件'),{kind:'pick',folder:false})
  assert.equal(parse('打开一个我不确定在哪儿的文件夹').kind,'needName')
  assert.deepEqual(parse('打开 QQ 文件夹'),{kind:'files',type:'folder',names:['QQ'],search:false})
  assert.deepEqual(parse('打开 QQ'),{kind:'apps',ids:['qq']})
  for(const request of ['打开 QQ 的某个群聊','打开 QQ 的学习交流群','打开 QQ 群聊 123456'])assert.equal(parse(request).kind,'clarify')
  assert.equal(parse('打开我的文档').kind,'known')
  assert.equal(parse('打开下载').name,'下载')
  assert.deepEqual(parse('打开 “笔记，A.pdf” 和作品集.pdf').names,['笔记，A.pdf','作品集.pdf'])
  assert.deepEqual(parse('打开 "E:\\My Files\\1.txt"、F:\\2.pdf').names,['E:\\My Files\\1.txt','F:\\2.pdf'])
  for(const instruction of ['修复登录错误','启动服务','定位超时','查找性能瓶颈','找出崩溃原因','启动测试','D:\\app.js 修复报错','启动 server.js','定位 index.ts 第42行','打开服务并修复 bug','定位 server.js 中的超时','打开 README.md 并修复拼写错误','打开 “项目文件” 然后分析日志','查找文件中的错误原因','open file.txt and fix spelling','打开 D:\\project\\app.js 并重构'])assert.equal(parse(instruction),null)
  assert.deepEqual(parse('打开 “故障分析” 文件夹').names,['故障分析'])
  assert.deepEqual(parse('打开测试资料.pdf').names,['测试资料.pdf'])
  assert.deepEqual(parse('查找文件夹 测试').names,['测试'])
  assert.deepEqual(parse('打开 JobPrepare').names,['JobPrepare'])
  assert.deepEqual(parse('查找 课程笔记',true).names,['课程笔记'])
  assert.equal(parse('查找代码中的 bug'),null)
})
test('auto opens exact local targets and never requests a T3 project, model or reviewer',async t=>{
  const {hub,desktop,run,root,opened}=fixture(t)
  assert.equal((await run('打开项目清单文件夹',{review:'unavailable'})).status,'done')
  assert.deepEqual(opened,[path.join(root,'A','项目清单')])
  assert.equal((await run('打开周报.pdf 和方案.txt')).status,'done')
  assert.equal(opened.length,3)
  hub.setProject(root)
  assert.equal((await run('打开 QQ',{preview:true})).status,'preview')
  assert.throws(()=>hub.add({route:'desktop',text:'打开 QQ 群聊 课程群'}),/自行搜索/)
  assert.equal(opened.length,3)
  assert.equal((await run('打开几个文件')).status,'cancelled')
  desktop.pick=async()=>opened.slice(1)
  assert.equal((await run('打开几个文件')).status,'done')
  assert.equal(opened.length,5)
  assert.equal((await run('查找桌面')).status,'choose')
  assert.equal(opened.length,5)
  assert.equal((await run('打开桌面')).status,'done')
  assert.equal(opened.at(-1),root)
})
test('duplicate paths stay in memory only, reveal preserves choices, restart invalidates results',async t=>{
  const {hub,make,run,opened,shown,root}=fixture(t)
  const j=await run('打开课程笔记文件夹')
  assert.equal(j.status,'choose')
  assert.equal(j.items.length,2)
  assert.equal(hub.get(j.id).items,undefined)
  assert.equal(opened.length,0)
  const settle=async()=>{for(let i=0;i<100&&hub.get(j.id).status==='localRunning';i++)await wait(10)}
  await hub.openMatches({id:j.id,indices:[0],show:true})
  await settle()
  assert.deepEqual(shown,[j.items[0].path])
  await hub.openMatches({id:j.id,indices:[1,1]})
  await settle()
  assert.deepEqual(opened,[j.items[1].path])
  await assert.rejects(hub.openMatches({id:j.id,indices:[0]}))
  const next=await run('查找文件夹 课笔')
  assert.equal(next.items.length,2)
  hub.close()
  const h=make()
  assert.equal(h.get(next.id).status,'attention')
  assert.equal(h.project,'')
  assert.ok(fs.existsSync(root))
})
test('incomplete, mixed, blocked, invalid and changed targets are never automatically opened',async t=>{
  const {desktop,run,root,opened,shown}=fixture(t)
  const ctrl=new AbortController()
  const result=await searchFiles(parse('打开周报.pdf'),[[root]],[],ctrl.signal,{limit:1})
  assert.equal(result.partial,true)
  const j=await run('打开周报.pdf、缺失.txt')
  assert.match(j.note,/缺失/)
  await assert.rejects(desktop.select(j,[-1],false))
  await assert.rejects(desktop.select(j,[99],false))
  assert.equal((await run('打开账户.txt')).status,'attention')
  const script=await run('打开工具.cmd')
  assert.equal(script.items[0].allowed,false)
  assert.equal((await desktop.select(script,[0],false)).status,'attention')
  const stale=await run('查找方案.txt')
  fs.renameSync(stale.items[0].path,stale.items[0].path+'.old')
  fs.writeFileSync(stale.items[0].path,'replacement')
  assert.equal((await desktop.select(stale,[0],false)).status,'attention')
  ctrl.abort()
  await assert.rejects(desktop.run(parse('打开桌面'),false,ctrl.signal))
  assert.deepEqual(opened,[])
  assert.deepEqual(shown,[])
})
test('cancelling local picker suppresses later effects and missing group names stay local',async t=>{
  const {desktop,hub,root,opened}=fixture(t)
  let resolve
  desktop.pick=()=>new Promise(r=>{resolve=r})
  const id=hub.add({text:'打开几个文件',route:'auto'})
  hub.action(id,'stop')
  resolve([path.join(root,'A','周报.pdf')])
  await wait(60)
  assert.equal(hub.get(id).status,'cancelled')
  assert.deepEqual(opened,[])
  assert.throws(()=>hub.add({text:'打开 QQ 群聊',route:'auto'}),/自行搜索/)
})
test('group requests never launch a client and app batches preview before opening',async t=>{
  const {desktop,run,hub}=fixture(t),seen=[]
  desktop.apps.open=async id=>{seen.push(id);return {status:'done',answer:id}}
  for(const text of ['打开微信的课程群','打开微信群聊','打开 QQ 群聊 课程群','打开微信群聊 课程群']){
    assert.equal(parse(text).kind,'clarify')
    assert.ok((await hub.submit({route:'auto',text})).clarify)
    assert.ok((await hub.submit({route:'desktop',text})).clarify)
  }
  assert.equal((await run('打开飞书、豆包和混元',{preview:true})).status,'preview')
  assert.deepEqual(seen,[])
  assert.equal((await run('打开飞书、豆包和混元')).status,'done')
  assert.deepEqual(seen,['feishu','doubao','hunyuan'])
})
test('sliding mentions rank by occurrence, exclude previews and expire at the 24h boundary',async t=>{
  const {hub,run,make}=fixture(t)
  const now=Date.now()
  hub.noteMentions('QQ QQ QQ QQ',now-86400000)
  hub.noteMentions('打开飞书，豆包，豆包，飞书，混元',now-2000)
  hub.noteMentions('微信，微信，微信',now-10)
  const top=hub.frequent(now)
  assert.deepEqual(top.map(x=>[x.app,x.n]),[['wechat',3],['doubao',2],['feishu',2]])
  await run('打开飞书',{preview:true})
  assert.deepEqual(hub.frequent().map(x=>x.app),top.map(x=>x.app))
  hub.close()
  const reopened=make()
  assert.deepEqual(reopened.frequent(now).map(x=>x.app),top.map(x=>x.app))
  assert.equal(reopened.frequent(now+86400000).length,0)
})
test('only known launch targets are accepted, with no client automation',async()=>{
  const {AppLauncher}=require('../lib/app-launcher.cjs')
  const {decode}=require('../lib/intent-router.cjs')
  const sites=[]
  const runner=async(exe,argv,{env})=>{
    assert.doesNotMatch(argv.join(' '),/SendKeys|SendMessage|AppActivate|UIAutomation|FromScreen|SetForegroundWindow/i)
    if(env.DAYLOG_DESKTOP_APP==='wechat')return {stdout:'running'}
    return {stdout:'unavailable'}
  }
  const apps=new AppLauncher({openExternal:u=>sites.push(u)},{runner})
  assert.equal((await apps.open('wechat')).status,'attention')
  for(const id of ['hunyuan','doubao'])await apps.open(id)
  assert.deepEqual(sites,['https://hunyuan.tencent.com/','https://www.doubao.com/chat/'])
  await assert.rejects(apps.open('cmd.exe'))
  assert.throws(()=>decode('{"kind":"apps","names":["cmd.exe"]}','打开 cmd.exe'))
  assert.throws(()=>decode('{"kind":"apps","names":["飞书"]}','打开豆包'))
  assert.deepEqual(decode('{"kind":"apps","names":["飞书"]}','请帮忙打开飞书').plan.ids,['feishu'])
})


test('negative and compound instructions never trigger chat or app launching',async t=>{
  const {hub}=fixture(t)
  const {decode}=require('../lib/intent-router.cjs')
  const {mentionedApps}=require('../ui/intent.js')
  assert.equal(decode('{"kind":"apps","names":["微信"]}','别打开微信，写文案').route,'clarify')
  assert.equal(decode('{"kind":"wechat","name":"产品群"}','总结微信群 产品群 讨论').route,'clarify')
  const {IntentRouter}=require('../lib/intent-router.cjs')
  for(const text of ['打开微信群 产品群 并总结记录','打开微信群研发，总结聊天记录','打开飞书，不要打开QQ','打开豆包并总结聊天记录']){
    assert.equal(parse(text).kind,'clarify')
    assert.equal((await new IntentRouter({}).identify({text})).route,'clarify')
  }
  assert.ok((await hub.submit({route:'auto',text:'打开微信群 产品群 并总结记录'})).clarify)
  assert.equal(hub.snapshot().jobs.length,0)
  assert.deepEqual(mentionedApps('打开群聊 产品群'),[])
})
