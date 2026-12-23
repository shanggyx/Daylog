'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {randomBytes,scryptSync}=require('node:crypto')
const {Worker}=require('node:worker_threads')
const {Accounts}=require('../lib/accounts.cjs')
const {Store}=require('../lib/core.cjs')
const {Media,location}=require('../lib/media.cjs')
const {chunks,block,subkey}=require('../lib/crypto.cjs')
const {copyWorkspace}=require('../lib/storage.cjs')
const {DatabaseSync}=require('node:sqlite')
const credentials={name:'alice',password:'Orbit!mercury4'}
function setup(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-vault-'))
  const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  const a=new Accounts(root,safe)
  t.after(()=>{a.db.close();fs.rmSync(root,{recursive:true,force:true})})
  return {a,root,call:(action,arg)=>a.dispatch(action,arg,a.generation,null,async()=>{})}
}
test('legacy password migrates once, corrupt input leaves originals, authenticated ranges and ciphertext relocation',async t=>{
  const {a,root,call}=setup(t)
  const file=path.join(root,'daylog.sqlite'),old=new Store(file)
  const salt=randomBytes(16),first={name:'legacy',password:'old-pass'}
  const verifier=scryptSync(first.password,salt,32,{N:32768,r:8,p:3,maxmem:67108864})
  old.db.prepare('INSERT INTO accounts VALUES(?,?,?,?,?)').run('owner','legacy','legacy',salt,verifier)
  a.configured=true
  const bytes=randomBytes(2*block+51),m=new Media(old,file)
  const id=m.begin({size:bytes.length,name:'secret-document.bin'})
  m.append({id,chunk:bytes});m.save('Secret marker 98122','',[id])
  old.db.close()
  fs.truncateSync(location(file,id),10)
  await assert.rejects(call('login',first),/附件/)
  assert.equal(a.vault('owner'),undefined)
  assert.equal(a.db.prepare('SELECT title FROM events').get().title,'Secret marker 98122')
  fs.writeFileSync(location(file,id),bytes)
  await call('login',first)
  assert.ok(!fs.existsSync(location(file,id)))
  assert.notDeepEqual(a.db.prepare('SELECT salt FROM accounts').get().salt,salt)
  const vault=a.file(),key=subkey(a.master,'media')
  const encrypted=location(vault,id)
  for(const f of [file,vault,encrypted]){
    const b=fs.readFileSync(f)
    for(const p of ['Secret marker 98122','secret-document.bin',bytes.subarray(0,32)])assert.ok(!b.includes(p))
  }
  assert.deepEqual(Buffer.concat([...chunks(encrypted,key,id,bytes.length,block-5,block+6)]),bytes.subarray(block-5,block+7))
  assert.throws(()=>new Store(vault,randomBytes(32)))
  const target=await copyWorkspace(root,root)
  const dest=path.join(target.root,path.basename(vault)),restored=new Store(dest,a.master)
  assert.equal(restored.query({all:true}).rows[0].title,'Secret marker 98122')
  assert.deepEqual(Buffer.concat([...chunks(location(dest,id),key,id,bytes.length)]),bytes)
  restored.db.close()
  const damaged=fs.readFileSync(encrypted)
  damaged[29]^=1;fs.writeFileSync(encrypted,damaged)
  assert.throws(()=>Array.from(chunks(encrypted,key,id,bytes.length)))
  await call('logout');await call('login',first)
  assert.equal(a.file(),vault)
})
test('one-use recovery, explicit saved login, weak password rejection and isolation',async t=>{
  const {a,call}=setup(t)
  for(const password of ['Password123!','qwertyuiop12','Alice!ABC23832','zzzzzzzzzzzz'])await assert.rejects(call('register',{...credentials,password}),/密码过弱/)
  await call('register',{...credentials,remember:true})
  const original=Buffer.from(a.master)
  const {code}=await call('recoveryCode',credentials)
  await call('logout')
  assert.ok(a.status().locked)
  await call('useSaved',{name:credentials.name})
  assert.deepEqual(a.master,original)
  await call('logout')
  const reset={name:credentials.name,code,password:'April!Orchid570'}
  await assert.rejects(call('resetPassword',{...reset,code:'not valid'}))
  await call('resetPassword',reset)
  assert.ok(a.status().locked)
  await assert.rejects(call('useSaved',reset))
  await assert.rejects(call('resetPassword',reset))
  await assert.rejects(call('login',credentials))
  await call('login',reset)
  assert.deepEqual(a.master,original)
  await call('register',{name:'bob',password:'Comet!Thunder82'})
  assert.notDeepEqual(a.master,original)
})
test('real encrypted worker: opt-in history, session-only browser, live tool install/update/uninstall',async t=>{
  const {a,root,call}=setup(t)
  await call('register',credentials)
  const file=a.file(),key=a.master,history=path.join(root,'History')
  const src=new DatabaseSync(history)
  src.exec("CREATE TABLE urls(id,title,url);CREATE TABLE visits(id,visit_time,url);INSERT INTO urls VALUES(1,'ephemeralTitle','https://example.com/page');INSERT INTO visits VALUES(1,13370000000000000,1)")
  src.close()
  const worker=new Worker(path.resolve('lib/worker.cjs'),{workerData:{file,key,signedIn:true}})
  t.after(()=>worker.terminate())
  const send=(action,arg)=>new Promise((resolve,reject)=>{
    worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    worker.postMessage({action,arg,n:1})
  })
  await send('enable',{id:'chrome',enabled:true,path:history})
  assert.equal((await send('query',{all:true})).total,0)
  await send('syncOne',{id:'chrome'})
  const row=(await send('query',{all:true})).rows[0]
  assert.equal(row.title,'ephemeralTitle')
  await send('omit',{id:row.id,omit:true})
  assert.equal((await send('query',{all:true,included:true})).total,0)
  const f=path.join(root,'tool.json')
  const p={api:1,id:'custom',name:'custom',kind:'tool',adapter:'lines',prefix:'x'}
  fs.writeFileSync(f,JSON.stringify(p))
  await send('installTool',{path:f})
  assert.equal(await send('run',{id:p.id,text:'hi'}),'xhi')
  fs.writeFileSync(f,JSON.stringify({...p,version:'2.0.0',prefix:'y'}))
  await send('updateTool',{id:p.id,path:f})
  assert.equal(await send('run',{id:p.id,text:'hi'}),'yhi')
  await send('uninstall',{id:p.id})
  await assert.rejects(send('run',{id:p.id,text:'hi'}))
  await worker.terminate()
  const reopened=new Store(file,key)
  try{
    assert.equal(reopened.db.prepare('SELECT count(*) n FROM events').get().n,0)
    assert.equal(reopened.db.prepare("SELECT count(*) n FROM blocks WHERE bucket='events'").get().n,0)
  }finally{reopened.db.close()}
})


test('locked History on Windows reads only stable committed data without disk copies', {skip:process.platform!=='win32'},t=>{
  const {root}=setup(t)
  const {browser}=require('../lib/plugins.cjs')
  const file=path.join(root,'History'),db=new DatabaseSync(file)
  try{
    db.exec(`PRAGMA journal_mode=PERSIST; PRAGMA locking_mode=EXCLUSIVE;
      CREATE TABLE urls(id,title,url);CREATE TABLE visits(id,visit_time,url);
      INSERT INTO urls VALUES(1,'本地测试','https://example.org/a?token=abcdef');
      INSERT INTO visits VALUES(1,11644473601000000,1); BEGIN EXCLUSIVE;
      INSERT INTO visits VALUES(2,11644473602000000,1)`)
    const files=fs.readdirSync(root)
    const before=fs.readFileSync(file)
    const rows=browser(file)
    assert.equal(rows.length,1)
    assert.equal(rows[0].title,'本地测试')
    assert.equal(rows[0].detail,'https://example.org/a?token=REDACTED')
    assert.deepEqual(fs.readFileSync(file),before)
    assert.deepEqual(fs.readdirSync(root),files)
    db.exec('COMMIT')
    assert.equal(browser(file).length,2)
    db.exec('BEGIN EXCLUSIVE; DELETE FROM visits; ROLLBACK')
    assert.equal(browser(file).length,2)
  }finally{db.close()}
})
test('locked WAL and a nonzero rollback journal are never read as a standalone database', {skip:process.platform!=='win32'},t=>{
  const {root}=setup(t)
  const {browser}=require('../lib/plugins.cjs')
  const file=path.join(root,'History'),db=new DatabaseSync(file)
  try{
    db.exec('CREATE TABLE urls(id,title,url); CREATE TABLE visits(id,visit_time,url); BEGIN EXCLUSIVE')
    for(const suffix of ['-journal','-wal']){
      fs.writeFileSync(file+suffix,Buffer.alloc(512,1),{flag:'wx'})
      try{assert.throws(()=>browser(file),/正在写入/)}
      finally{fs.unlinkSync(file+suffix)}
    }
    db.exec('ROLLBACK; PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=WAL; BEGIN EXCLUSIVE; INSERT INTO visits VALUES(1,11644473601000000,1)')
    assert.throws(()=>browser(file),/正在写入/)
    db.exec('ROLLBACK')
  }finally{db.close()}
})
test('missing browser history has a distinct error and is never created',t=>{
  const file=path.join(setup(t).root,'missing')
  assert.throws(()=>require('../lib/plugins.cjs').browser(file),/找不到浏览器历史/)
  assert.ok(!fs.existsSync(file))
})

const dayMs=86400000
test('quick login renews the original duration across restarts, viewing the login page does not',async t=>{
  const {root,a,call}=setup(t)
  const start=Date.now()
  let now=start
  a.now=()=>now
  const initial=await call('register',{...credentials,remember:true})
  assert.equal(initial.days,30)
  assert.equal(initial.expires,start+30*dayMs)
  await call('logout')
  const b=new Accounts(root,a.safe,()=>now)
  try{
    const act=(action,arg)=>b.dispatch(action,arg,b.generation,null,async()=>{})
    now=initial.expires-1
    assert.deepEqual(b.status().remembered,[{name:'alice',expires:initial.expires}])
    const renewed=await act('useSaved',{name:'alice',days:365,remember:true})
    assert.equal(renewed.expires,now+30*dayMs)
    assert.equal(renewed.days,30)
    await act('logout')
    now=initial.expires+dayMs
    assert.deepEqual(a.status().remembered,[{name:'alice',expires:renewed.expires}])
    const next=await act('useSaved',{name:'alice'})
    assert.equal(next.expires,now+30*dayMs)
    await act('logout')
    now=next.expires
    await assert.rejects(act('useSaved',{name:'alice'}),/失效/)
    assert.deepEqual(b.status().remembered,[])
    assert.equal(a.vault('owner').saved,null)
    assert.equal((await act('login',credentials)).saved,false)
  }finally{b.db.close()}
})
test('failed, expired during login, or revoked credentials never renew',async t=>{
  const {a,call}=setup(t)
  let now=Date.now()
  a.now=()=>now
  const {expires}=await call('register',{...credentials,remember:true,days:7})
  await call('logout')
  const before=a.vault('owner').saved
  const login=stop=>a.dispatch('useSaved',{name:'alice'},a.generation,null,stop)
  now+=dayMs
  await assert.rejects(login(async()=>{throw Error('stop failed')}),/stop failed/)
  assert.deepEqual(a.vault('owner').saved,before)
  await assert.rejects(login(async()=>{a.db.exec('UPDATE vaults SET saved=NULL')}),/失效/)
  assert.equal(a.vault('owner').saved,null)
  a.db.prepare('UPDATE vaults SET saved=?').run(before)
  await assert.rejects(login(async()=>{now=expires}),/失效/)
  assert.equal(a.vault('owner').saved,null)
  assert.equal(a.status().locked,true)
})
test('changing duration needs password, rejects invalid days, clears legacy, revoked and future tokens',async t=>{
  const {a,call}=setup(t)
  const now=Date.now()
  a.now=()=>now
  await call('register',credentials)
  await assert.rejects(call('setRemember',{password:'incorrect',days:365}),/不正确/)
  for(const days of [0,366,1.1,'30',null])await assert.rejects(call('setRemember',{...credentials,days}),/有效期/)
  assert.equal(a.status().saved,false)
  assert.equal((await call('setRemember',{...credentials,days:365})).expires,now+365*dayMs)
  await call('forgetPassword')
  assert.equal(a.status().saved,false)
  await call('logout')
  await assert.rejects(call('useSaved',credentials),/失效/)
  await call('login',{...credentials,remember:true,days:1})
  await call('logout')
  const raw=JSON.parse(a.safe.decryptString(Buffer.from(a.vault('owner').saved)))
  a.now=()=>now-1
  assert.deepEqual(a.status().remembered,[])
  a.now=()=>now
  a.db.prepare('UPDATE vaults SET saved=?').run(a.safe.encryptString(raw.key))
  assert.equal(a.status().expired,true)
  assert.equal(a.vault('owner').saved,null)
})
test('active expiry denies new work, drops late results, locks once and invalidates the generation',async t=>{
  const {a,call}=setup(t)
  let now=Date.now()
  a.now=()=>now
  const {generation,expires}=await call('register',{...credentials,remember:true,days:1})
  let finish,stops=0
  const stop=async()=>{stops++}
  const pending=a.dispatch('query',{},generation,()=>new Promise(resolve=>{finish=resolve}),stop)
  now=expires
  assert.equal(a.status().locked,true)
  await assert.rejects(call('query',{}),/过期/)
  await assert.rejects(call('setRemember',credentials),/过期/)
  assert.equal(await a.expire(stop),false)
  finish('sensitive')
  await assert.rejects(pending,/过期/)
  assert.equal(await a.expire(stop),true)
  assert.equal(await a.expire(stop),false)
  assert.equal(stops,1)
  assert.equal(a.master,null)
  assert.equal(a.generation,generation+1)
  assert.equal(a.vault('owner').saved,null)
})


test('reauthenticated profile change clears both saved credential and its old session deadline',async t=>{
  const {a,call}=setup(t)
  let now=Date.now()
  a.now=()=>now
  const {expires}=await call('register',{...credentials,remember:true,days:1})
  assert.equal((await call('updateProfile',{...credentials,name:'alice2'})).saved,false)
  now=expires
  assert.equal(a.expired(),false)
  assert.equal(a.status().name,'alice2')
  await call('logout')
  assert.deepEqual(a.status().remembered,[])
})

test('fingerprint survives saved login expiry, renews only after a match, revokes on password change',async t=>{
  const {a,call}=setup(t)
  let now=Date.now(),match=true
  a.now=()=>now
  a.verifyFingerprint=async()=>match
  await call('register',{...credentials,remember:true,days:7})
  const master=Buffer.from(a.master)
  await assert.rejects(call('setFingerprint',{password:'wrong'}))
  assert.equal((await call('setFingerprint',credentials)).fingerprint,true)
  await call('logout')
  now+=dayMs*600
  assert.equal(a.status().remembered.length,0)
  assert.deepEqual(a.status().fingerprints,['alice'])
  match=false
  await assert.rejects(call('fingerprintLogin',{name:'alice'}))
  assert.equal(a.user,null)
  match=true
  const login=await call('fingerprintLogin',{name:'alice'})
  assert.equal(login.expires,now+dayMs*7)
  assert.equal(login.saved,true)
  assert.deepEqual(a.master,master)
  await call('forgetPassword')
  await call('logout')
  assert.equal((await call('fingerprintLogin',{name:'alice',remember:true})).saved,false)
  await call('updateProfile',{...credentials,newPassword:'Cambio!Stream77'})
  await call('logout')
  await assert.rejects(call('fingerprintLogin',{name:'alice'}))
})
test('browsing source counts never loads old archives, browser sync exposes only linked history',async t=>{
  const {a,call,root}=setup(t)
  const legacy=new Store(path.join(root,'daylog.sqlite'))
  legacy.put('chrome','Chrome',[{title:'old',ts:Date.now()}])
  legacy.db.close()
  await call('register',credentials)
  const history=path.join(root,'History'),src=new DatabaseSync(history)
  src.exec("CREATE TABLE urls(id,title,url);CREATE TABLE visits(id,visit_time,url);INSERT INTO urls VALUES(1,'fresh','https://example.com/page');INSERT INTO visits VALUES(1,13370000000000000,1)")
  src.close()
  const worker=new Worker(path.resolve('lib/worker.cjs'),{workerData:{file:a.file(),key:a.master,signedIn:true}})
  t.after(()=>worker.terminate())
  const send=(action,arg)=>new Promise((resolve,reject)=>{
    worker.once('message',m=>m.error?reject(Error(m.error)):resolve(m.data))
    worker.postMessage({action,arg,n:1})
  })
  await send('enable',{id:'chrome',enabled:true,path:history})
  assert.equal((await send('state')).pendingCounts.chrome,1)
  assert.equal((await send('sourceCounts')).chrome,0)
  assert.equal((await send('query',{all:true})).total,0)
  await send('syncOne',{id:'chrome'})
  assert.deepEqual((await send('query',{all:true})).rows.map(r=>r.title),['fresh'])
  await send('loadSaved',{id:'chrome'})
  assert.equal((await send('query',{all:true})).total,2)
  await send('clearArchive',{id:'chrome'})
  assert.equal((await send('query',{all:true})).total,1)
  await worker.terminate()
})

test('normal reopen restores only the last workspace once and renews its configured deadline',async t=>{
  const {a,root,call}=setup(t)
  let now=Date.now()
  a.now=()=>now
  await call('register',{...credentials,remember:true})
  const b=new Accounts(root,a.safe,a.now)
  t.after(()=>{if(b.db.isOpen)b.db.close()})
  const second=await call('register',{name:'beta',password:'Mango!window7281',remember:true,days:3})
  assert.equal(await b.restoreOnOpen(),false)
  a.saveForReopen()
  now+=86400000
  assert.equal(await b.restoreOnOpen(),true)
  assert.equal(b.status().name,'beta')
  assert.equal(b.status().expires,second.expires+86400000)
  await b.dispatch('logout',null,b.generation,null,async()=>{})
  b.saveForReopen()
  assert.equal(await b.restoreOnOpen(),false)
  assert.equal(b.status().remembered.length,2)
  now+=5000
  await b.dispatch('useSaved',{name:'beta'},b.generation,null,async()=>{})
  assert.equal(b.status().expires,second.expires+86400000+5000)
  b.saveForReopen()
  b.db.close()
  now+=3*86400000
  const c=new Accounts(root,a.safe,a.now)
  try{
    assert.equal(await c.restoreOnOpen(),false)
    assert.equal(c.status().locked,true)
    assert.equal(c.status().remembered[0].name,'alice')
  }finally{c.db.close()}
})

test('reopen fails closed on opt-out, update, invalid ticket, revocation and password change',async t=>{
  const {a,root,call}=setup(t)
  await call('register',credentials)
  const b=new Accounts(root,a.safe)
  try{
    a.saveForReopen()
    assert.equal(await b.restoreOnOpen(),false)
    await call('setRemember',{...credentials,days:2,automatic:false})
    a.saveForReopen()
    assert.equal(await b.restoreOnOpen(),false)
    await call('setRemember',{...credentials,days:2,automatic:true})
    a.saveForReopen()
    assert.equal(await b.restoreOnOpen(false),false)
    assert.equal(await b.restoreOnOpen(),false)
    a.saveForReopen()
    a.db.exec('UPDATE reopen SET token=randomblob(32)')
    assert.equal(await b.restoreOnOpen(),false)
    a.saveForReopen()
    await call('forgetPassword')
    assert.equal(await b.restoreOnOpen(),false)
    await call('setRemember',{...credentials,days:2})
    a.saveForReopen()
    await call('updateProfile',{...credentials,newPassword:'Windy!meadow034'})
    assert.equal(await b.restoreOnOpen(),false)
    assert.equal(b.status().locked,true)
  }finally{b.db.close()}
})

test('30 days of inactivity, including repeated automatic logins past the original deadline',async t=>{
  const {a,root,call}=setup(t)
  const day=86400000
  let now=Date.now()
  a.now=()=>now
  await call('register',{...credentials,remember:true,days:30})
  a.saveForReopen()
  for(const gap of [29*day,29*day,30*day-1,30*day]){
    now+=gap
    const next=new Accounts(root,a.safe,a.now)
    try{
      assert.equal(await next.restoreOnOpen(),gap<30*day)
      if(gap<30*day){
        assert.equal(next.status().expires,now+30*day)
        next.saveForReopen()
      }else{
        assert.equal(next.status().locked,true)
        assert.deepEqual(next.status().remembered,[])
      }
    }finally{next.db.close()}
  }
})
