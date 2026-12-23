const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {Store,range}=require('../lib/core.cjs')
const {DatabaseSync}=require('node:sqlite')
const {validate,collect,browser,git}=require('../lib/plugins.cjs')
const {startup}=require('../lib/startup.cjs')
const {tools,run}=require('../lib/tools.cjs')
const {execFileSync}=require('node:child_process')
function tmp(t){
  const d=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-test-'))
  t.after(()=>fs.rmSync(d,{recursive:true,force:true}))
  return d
}
test('local day, Monday boundaries, leap month and DST-safe next midnight',()=>{
  assert.equal(range('2027-01-03','week').first,'2026-12-28')
  assert.equal(range('2027-01-03','week').last,'2027-01-03')
  assert.equal(range('2024-02-29','month').last,'2024-02-29')
  assert.equal(range('2026-12-31','month',1).first,'2027-01-01')
  assert.throws(()=>range('2026-02-30','month'))
  const s=new Store(':memory:'),r=range('2026-03-08','day')
  s.put('git','Git',[r.start-1,r.start,r.end-1,r.end].map(ts=>({ts,title:'test'})))
  assert.equal(s.query({date:r.first}).total,2)
  assert.equal(s.query({date:r.first,unit:'month'}).total,4)
})
test('idempotence, transaction rollback, Unicode fuzzy + exact rank',()=>{
  const s=new Store(':memory:')
  const rows=['开发 AI 组件','开发组件','开组','ＡＩ','其他'].map((title,i)=>({title,ts:1+i,key:i}))
  for(let i=0;i<2;i++)s.put('git','Git',rows)
  assert.throws(()=>s.put('git','Git',[{title:'X',ts:5},{title:'',ts:0}]))
  assert.equal(s.query({all:true}).total,5)
  assert.equal(s.query({all:true,q:'开组'}).rows[0].title,'开组')
  assert.equal(s.query({all:true,q:'开组'}).total,3)
  assert.equal(s.query({all:true,q:'开组',exact:true}).total,1)
  assert.equal(s.query({all:true,q:'ai',exact:true}).total,1)
  assert.equal(s.query({all:true,q:'开发ai组'}).total,1)
  assert.equal(s.query({all:true,q:'git',exact:true}).total,5)
})
test('live SQLite history with uncheckpointed WAL, URL path kept, token redacted',t=>{
  const file=path.join(tmp(t),'History'),db=new DatabaseSync(file)
  try {
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE urls(id,title,url); CREATE TABLE visits(id,url,visit_time); INSERT INTO urls VALUES(1,'Doc','https://example.com/private?token=value'); INSERT INTO visits VALUES(1,1,11644473601000000)")
  const rows=browser(file)
  assert.equal(rows[0].ts,1000)
  assert.equal(rows[0].detail,'https://example.com/private?token=REDACTED')
  assert.ok(!JSON.stringify(rows).includes('token=value'))
  assert.equal(db.prepare('pragma integrity_check').get().integrity_check,'ok')
  db.exec('INSERT INTO visits VALUES(2,1,11644473602000000)')
  assert.equal(browser(file).length,2)
  db.exec("INSERT INTO urls VALUES(2,'Project','https://user:pass@example.com:8443/docs/section/page?q=dev&tab=2#item');INSERT INTO visits VALUES(3,2,11644473603000000)")
  assert.equal(browser(file)[0].detail,'https://example.com:8443/docs/section/page?q=dev&tab=2#item')
  db.exec("UPDATE urls SET url='https://example.com/doc?id=42&accessToken=123&clientSecret=456#/view?jwt=789&tab=1' WHERE id=2")
  assert.equal(browser(file)[0].detail,'https://example.com/doc?id=42&accessToken=REDACTED&clientSecret=REDACTED#/view?jwt=REDACTED&tab=1')
  } finally {db.close()}
})
test('read real Git commit including Unicode',t=>{
  const dir=tmp(t)
  const call=args=>execFileSync('git',['-C',dir,...args],{windowsHide:true})
  call(['init','-q'])
  call(['-c','user.name=Test','-c','user.email=test@example.invalid','commit','--no-gpg-sign','--allow-empty','-m','本地测试'])
  assert.equal(git(dir)[0].title,'本地测试')
})
test('VS Code metadata only and folder adapter',t=>{
  const d=tmp(t)
  fs.mkdirSync(path.join(d,'abc'))
  fs.writeFileSync(path.join(d,'abc','entries.json'),JSON.stringify({resource:'file:///C:/project/main.ts',entries:[{id:'a',timestamp:45}]}))
  assert.equal(collect('code',d)[0].title,'main.ts')
  assert.equal(collect('folder',path.join(d,'abc'))[0].title,'entries.json')
})
test('invalid privilege fields, schema, input limit and valid extension',t=>{
  const p=validate(require('../plugins/reading.json'))
  for(const bad of [{api:2},{exec:'abc'},{adapter:'cmd'},{id:'__proto__'},{fields:{title:'__proto__',time:'ts'}}])assert.throws(()=>validate({...p,...bad}))
  const file=path.join(tmp(t),'test.json')
  fs.writeFileSync(file,'[{"book":"A","finished":100,"notes":"B"}]')
  assert.deepEqual(collect('reading',file,p),[{title:'A',ts:100,detail:'B'}])
  fs.writeFileSync(file,'{}')
  assert.throws(()=>collect('reading',file,p))
  assert.throws(()=>run('outline','x'.repeat(100001),validate(require('../plugins/outline.json'))))
})
test('all built-in text tools produce meaningful outputs',()=>{
  const cases={
    json:['[1]','[\n  1\n]'],dedupe:['a\na','a'],count:['你','字符 1 · 汉字 1 · 英文单词 0 · 行数 1'],
    base64:['hi','aGk='],unbase64:['aGk=','hi'],url:[' ','%20'],unurl:['%20',' '],
    uuid:['',/^[\da-f-]{36}$/],hash:['Hello',/^185f8db3/],time:['1700000000',/2023-11-14/],
    sort:['b\na','a\nb'],whitespace:['a   b','a b'],csv:['id\n3',/"id": "3"/]
  }
  for(const [id] of tools){
    const [input,expected]=cases[id],out=run(id,input)
    if(expected instanceof RegExp)assert.match(out,expected)
    else assert.equal(out,expected)
  }
  assert.throws(()=>run('unbase64','!!'))
})
test('startup does not remove foreign or modified shortcuts, detects missing target',t=>{
  const dir=tmp(t),target=path.join(dir,'App.exe')
  fs.writeFileSync(target,'')
  const shell={writeShortcutLink:(file,mode,info)=>{fs.writeFileSync(file,JSON.stringify(info));return true},readShortcutLink:f=>JSON.parse(fs.readFileSync(f))}
  const a=startup(dir,shell)
  a.add(target);assert.throws(()=>a.add(target))
  fs.unlinkSync(target)
  assert.equal(a.list()[0].exists,false)
  const link=path.join(dir,fs.readdirSync(dir)[0])
  fs.writeFileSync(link,JSON.stringify({target,description:'foreign'}))
  assert.throws(()=>a.remove(target));assert.ok(fs.existsSync(link))
})

test('installed startup uses the installer link and rejects foreign targets',t=>{
  const root=tmp(t),target=path.join(root,'Daylog.exe'),file=path.join(root,'拾光 Daylog.lnk')
  fs.writeFileSync(target,'')
  const shell={writeShortcutLink:(f,_,info)=>{fs.writeFileSync(f,JSON.stringify(info));return true},readShortcutLink:f=>JSON.parse(fs.readFileSync(f))}
  const auto=startup(root,shell,target)
  const info={target,description:'Daylog-managed:拾光 Daylog.lnk',args:''}
  fs.writeFileSync(file,JSON.stringify(info))
  assert.deepEqual(auto.list(),[{target,exists:true}])
  assert.throws(()=>auto.add(target))
  auto.remove(target)
  assert.ok(!fs.existsSync(file))
  auto.add(target)
  assert.ok(fs.existsSync(file))
  assert.equal(shell.readShortcutLink(file).appUserModelId,'local.daylog.manager')
  for(const changes of [{target:path.join(root,'other.exe')},{args:'--arg'},{description:''}]){
    fs.writeFileSync(file,JSON.stringify({...info,...changes}))
    assert.deepEqual(auto.list(),[])
    assert.throws(()=>auto.remove(target))
  }
})

test('monthly breakdown, export escaping and stable pagination',()=>{
  const s=new Store(':memory:')
  const date='2026-12-22'
  const ts=+new Date(date+'T02:00:00')
  s.put('chrome','Chrome',Array.from({length:45},(_,i)=>({ts:ts+i,title:'a '+i})))
  s.put('git','Git',[{ts:ts-1,title:'<img src=x> [test](file)'}])
  const r=s.query({date,unit:'month'})
  assert.equal(r.report.count,46)
  assert.equal(r.report.daily.length,1)
  assert.equal(r.report.daily[0].highlights[0],'<img src=x> [test](file)')
  assert.ok(!r.report.markdown.includes('<img'))
  assert.equal(s.query({all:true,source:'chrome',page:1,q:'a'}).rows.length,5)
  assert.equal(s.query({date,source:'git',q:'test'}).total,1)
})
test('worker source lifecycle: disabled default, import, refresh, disable, persist, clear',async t=>{
  const {Worker}=require('node:worker_threads')
  const folder=tmp(t),file=path.join(folder,'index.sqlite'),input=path.join(folder,'books.json')
  const start=()=>new Worker(path.resolve('lib/worker.cjs'),{workerData:{file}})
  let worker=start(),n=0
  function call(action,arg) {
    return new Promise((resolve,reject)=>{
      worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
      worker.postMessage({action,arg,n:++n})
    })
  }
  try{
    await call('install',path.resolve('plugins/reading.json'))
    const id='reading'
    assert.equal((await call('state')).sources[id],undefined)
    fs.writeFileSync(input,JSON.stringify([{book:'Demo',finished:Date.now()}]))
    await call('enable',{id,enabled:true,path:input})
    await call('sync')
    assert.equal((await call('query',{all:true})).total,1)
    fs.writeFileSync(input,'invalid')
    assert.ok((await call('sync'))[0].error)
    await call('enable',{id,enabled:false})
    assert.deepEqual(await call('sync'),[])
    await worker.terminate()
    worker=start()
    assert.equal((await call('query',{all:true})).total,1)
    await call('clear',{id})
    assert.equal((await call('query',{all:true})).total,0)
    await call('uninstall',{id})
    assert.equal((await call('state')).plugins.length,0)
  }finally{await worker.terminate()}
})
test('reserved source IDs, failed shortcut verification, normalization and timestamp',t=>{
  for(const id of ['note','code','git','folder','chrome','edge']){
    assert.throws(()=>validate({...require('../plugins/reading.json'),id}))
  }
  const d=tmp(t),exe=path.join(d,'demo.exe')
  fs.writeFileSync(exe,'')
  const shell={writeShortcutLink:(f,_,v)=>{fs.writeFileSync(f,JSON.stringify(v));return true},readShortcutLink:f=>({...JSON.parse(fs.readFileSync(f)),args:'extra'})}
  const auto=startup(d,shell)
  assert.throws(()=>auto.add(exe))
  assert.deepEqual(fs.readdirSync(d),['demo.exe'])
  shell.readShortcutLink=f=>JSON.parse(fs.readFileSync(f))
  auto.add(d+'/child/../demo.exe')
  assert.equal(auto.list().length,1)
  auto.remove(exe.toUpperCase())
  assert.equal(auto.list().length,0)
  assert.equal(run('time',' 1700000000 '),run('time','1700000000'))
  assert.throws(()=>run('time','not-a-date'))
})
