'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {Worker}=require('node:worker_threads')
const {randomBytes}=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const {browsers}=require('../lib/windows-paths.cjs')
const {decode,publicIP,preview,sanitize,extract}=require('../lib/web-visit.cjs')
function temp(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'daylog825-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:4}))
  return base
}
test('only installed browsers are offered, never an orphaned profile',t=>{
  const dir=temp(t),env={LOCALAPPDATA:dir,'ProgramFiles(x86)':path.join(dir,'x86')}
  function file(p){
    const file=path.join(dir,p)
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,'')
  }
  file('Google/Chrome/User Data/Default/History')
  assert.deepEqual(browsers(env),[])
  file('Google/Chrome/Application/chrome.exe')
  assert.deepEqual(browsers(env),['chrome'])
  file('x86/Microsoft/Edge/Application/msedge.exe')
  assert.deepEqual(browsers(env),['chrome','edge'])
})
test('legacy Chrome link is enriched only for the exact visit, mixed picks revalidate atomically',async t=>{
  const base=temp(t),file=path.join(base,'db.sqlite'),history=path.join(base,'History'),key=randomBytes(32)
  const {Store}=require('../lib/core.cjs')
  require('../lib/vault.cjs').connect(file,key,'create').close()
  const store=new Store(file,key)
  const ts=1700000000000,url='https://example.org/a/b?q=1&x=%20#test'
  store.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?)').run('note','note','note',ts,'note',url)
  const add=store.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?)')
  const ids=[1,2].map(id=>require('node:crypto').createHash('sha256').update(JSON.stringify(['chrome',[id,ts,'example.org']])).digest('hex'))
  for(const id of ids)add.run(id,'chrome','Chrome',ts,'same','example.org')
  store.set('sources',{chrome:{enabled:true,path:history}})
  store.db.close()
  const db=new DatabaseSync(history)
  db.exec("CREATE TABLE visits(id INTEGER,url INTEGER,visit_time INTEGER);CREATE TABLE urls(id INTEGER,title TEXT,url TEXT);INSERT INTO visits VALUES(1,1,13344473600000000)")
  db.prepare("INSERT INTO urls VALUES(1,'same',?)").run(url)
  db.close()
  const w=new Worker(path.resolve('lib/worker.cjs'),{workerData:{file,key,signedIn:true}})
  const call=(action,arg)=>new Promise((resolve,reject)=>{
    w.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    w.postMessage({n:1,action,arg})
  })
  try{
    const link=id=>call('browserVisit',{id})
    await assert.rejects(link('note'))
    await assert.rejects(link(ids[0]))
    await call('loadSaved',{id:'chrome'})
    assert.equal(await link(ids[0]),'')
    assert.equal((await call('syncOne',{id:'chrome'})).count,1)
    assert.equal(await link(ids[0]),url)
    assert.equal(await link(ids[1]),'')
    assert.equal((await call('query',{all:true,source:'chrome'})).total,2)
    await assert.rejects(call('connectRoots',{type:'folder',paths:[base],repos:[base]}),/Git/)
    assert.equal((await call('state')).sources.folder,undefined)
  }finally{await w.terminate()}
})
test('web visits preserve anchors and ordinary parameters but strip credentials',()=>{
  assert.equal(sanitize('https://u:p@example.com/foo?q=x&sid=a&pwd=b#f?access_token=y').href,
    'https://example.com/foo?q=x&sid=REDACTED&pwd=REDACTED#f?access_token=REDACTED')
  for(const bad of ['example.org','file:///C:/a','javascript:alert(1)','https://ex\nample.com'])assert.throws(()=>sanitize(bad))
})
test('preview pins public addresses, refuses unsafe redirects, redactions, and private networks',async()=>{
  for(const ip of ['0.0.0.0','127.0.0.1','172.23.0.1','192.168.1.2','169.254.169.254','::1','100.64.1.1','10.1.1.1'])assert.equal(publicIP(ip),false)
  const base='https://example.org/',dns=async()=>[{address:'8.8.8.8'}]
  let requests=0
  const get=async(url,ip)=>{
    assert.equal(ip,'8.8.8.8')
    requests++
    if(url.pathname==='/')return {redirect:'/next'}
    return {html:'<title>A &amp; B</title><script><p>secret</p></script><p>Test <b>Page</b></p>'}
  }
  assert.deepEqual(await preview(base,dns,get),{title:'A & B',summary:'Test Page'})
  assert.equal(decode(Buffer.from('d6d0cec4','hex'),'text/html; charset=gbk'),'中文')
  assert.equal(extract('<meta name="description" content="Hello">').summary,'Hello')
  await assert.rejects(preview(base,async()=>[{address:'127.0.0.1'}],get))
  for(const url of ['file:///x',base+'?sid=a',base+'?sig=REDACTED',base+'logout','https://user:p@example.org/','https://example.org:81/'])await assert.rejects(preview(url,dns,get))
  assert.equal(requests,2)
  const fake=async()=>[{address:'198.18.0.1'}]
  await assert.rejects(preview('http://example.org/',fake,get))
  await assert.rejects(preview('https://198.18.0.1/',fake,get))
  assert.equal((await preview(base,fake,async()=>({html:'<title>TLS</title>'}))).title,'TLS')
  let count=0
  await assert.rejects(preview(base,dns,async()=>{count++;return {redirect:'http://127.0.0.1/'}}))
  assert.equal(count,1)
})
