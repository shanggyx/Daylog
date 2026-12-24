'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const os=require('node:os'),fs=require('node:fs'),path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {randomBytes}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const {Store}=require('../lib/core.cjs')
const {collect}=require('../lib/plugins.cjs')
const {appId,launchId,repairDevelopmentShortcut}=require('../lib/branding.cjs')
function temp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog819-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}
test('installed app, development shell and smoke runner have distinct Windows identities',t=>{
  assert.equal(launchId(true,false),appId)
  assert.equal(new Set([appId,launchId(false,false),launchId(false,true)]).size,3)
  if(process.platform!=='win32')return
  const root=temp(t),file=path.join(root,'Electron.lnk')
  fs.writeFileSync(file,'')
  const target=path.join(root,'node_modules/electron/dist/electron.exe')
  const details={target,appUserModelId:appId}
  const writes=[]
  const shell={readShortcutLink:()=>details,writeShortcutLink:(...args)=>{writes.push(args);return true}}
  fs.writeFileSync(path.join(root,'package.json'),'{"name":"other"}')
  assert.equal(repairDevelopmentShortcut(shell,root),false)
  fs.writeFileSync(path.join(root,'package.json'),'{"name":"daylog-manager","productName":"Daylog"}')
  details.args='--custom'
  assert.equal(repairDevelopmentShortcut(shell,root),false)
  details.args=''
  assert.ok(repairDevelopmentShortcut(shell,root))
  assert.deepEqual(writes,[[file,'update',{appUserModelId:launchId(false,false)}]])
})
test('encrypted sync counts early records before pagination, rolls back a failed stream, and skips unchanged ciphertext',t=>{
  let db
  t.after(()=>db?.db.close())
  const root=temp(t),file=path.join(root,'vault'),key=randomBytes(32)
  require('../lib/vault.cjs').connect(file,key,'create').close()
  db=new Store(file,key)
  const first=new Date('2020-02-03T12:30:00').getTime()
  const late=new Date('2025-06-01T00:00:00').getTime()
  const emit=add=>{
    for(let i=0;i<10005;i++)add({title:'new',key:i,ts:late+i})
    add({title:'early',key:'early',ts:first})
  }
  db.visible.add('folder')
  assert.equal(db.put('folder','folder',emit),10006)
  const changes=()=>db.db.prepare('SELECT total_changes() AS n').get().n
  const before=changes()
  db.put('folder','folder',emit)
  assert.equal(changes(),before)
  assert.throws(()=>db.put('folder','folder',add=>{add({title:'bad',ts:first});throw Error('interrupted')}),/interrupted/)
  for(const unit of ['hour','day','week','month','year']){
    const q=db.query({date:'2020-02-03',unit,hour:12})
    assert.equal(q.report.count,1)
    assert.equal(q.rows[0].title,'early')
  }
  assert.equal(db.query({date:'2025-01-01',unit:'year'}).report.count,10005)
  assert.equal(db.query({all:true,page:250}).rows.length,6)
  assert.equal(db.query({all:true}).total,10006)
})
test('browser and VS Code stream more than 10,000 rows including the oldest',t=>{
  const root=temp(t),file=path.join(root,'History'),db=new DatabaseSync(file)
  db.exec("CREATE TABLE urls(id INTEGER PRIMARY KEY,title,url); CREATE TABLE visits(id,url,visit_time); INSERT INTO urls VALUES(1,'Test','https://example.org/'); WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<10003) INSERT INTO visits SELECT i,1,11644473600000000+1000*i FROM n")
  db.close()
  fs.mkdirSync(path.join(root,'a'))
  fs.writeFileSync(path.join(root,'a','entries.json'),JSON.stringify({resource:'file:///C:/test.md',entries:Array.from({length:10003},(_,i)=>({timestamp:i+1}))}))
  for(const source of ['chrome','code']){
    let count=0,min=Infinity
    collect(source,source==='code'?root:file,null,r=>{count++;min=Math.min(min,r.ts)})
    assert.equal(count,10003)
    assert.equal(min,1)
  }
})
test('Git batches cross two page boundaries and include the root commit',t=>{
  const root=temp(t)
  const git=(args,input)=>execFileSync('git',['-C',root,...args],{windowsHide:true,input})
  git(['init','-q','-b','main'])
  let input=''
  for(let i=0;i<10001;i++)input+='commit refs/heads/main\ncommitter Test <test@example.invalid> '+(1500000000+i)+' +0000\ndata 4\ntest\n\n'
  git(['fast-import','--quiet'],input)
  const rows=collect('git',root)
  assert.equal(new Set(rows.map(r=>r.key)).size,10001)
  assert.equal(rows.at(-1).ts,1500000000000)
})
