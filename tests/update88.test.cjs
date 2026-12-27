'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto')
const {Accounts}=require('../lib/accounts.cjs')
const {navigation,issue,consume}=require('../lib/handoff.cjs')
const {makePatch,publish}=require('../release.cjs')
const {online,downloadPatch}=require('../lib/update.cjs')
const {compatible,stage,select,filePath}=require('../lib/patch.cjs')
const target='0.9.1'
function tmp(t,close=()=>{}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-update88-'))
  t.after(()=>{close();fs.rmSync(root,{recursive:true,force:true})})
  return root
}
test('one-use handoff restores the exact workspace and page, renews automatic login without creating saved credentials',async t=>{
  let now=100000
  const instances=[],root=tmp(t,()=>instances.forEach(a=>a.db.close()))
  const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  function open(){
    const a=new Accounts(root,safe,()=>now)
    instances.push(a)
    return a
  }
  const a=open()
  const credentials={name:'first',password:'River!Paper5473',remember:true,days:2}
  const act=(op,arg)=>a.dispatch(op,arg,a.generation,null,async()=>{})
  await act('register',credentials)
  const original=a.status().expires
  const pos={view:'history',date:'2026-12-23',filters:{q:'find',source:'git',page:3,exact:true},scroll:151}
  const token=issue(a,target,pos)
  const next=open()
  now+=1500
  assert.deepEqual(consume(next,target,token),navigation(pos))
  assert.equal(next.user.id,a.user.id)
  assert.deepEqual(next.master,a.master)
  assert.equal(next.status().expires,original+1500)
  assert.equal(consume(open(),target,token),undefined)
  for(const [version,elapsed,change] of [[target,120001,false],['0.9.2',0,false],[target,0,true],[target,-1,false]]){
    const old=issue(a,target,pos)
    now+=elapsed
    const receiver=open()
    assert.equal(consume(receiver,version,change?old+'x':old),undefined)
    assert.ok(receiver.status().locked)
    now-=elapsed
    assert.equal(consume(receiver,target,old),undefined)
  }
  const discarded=issue(a,target,pos)
  consume(open(),target,null)
  assert.equal(consume(open(),target,discarded),undefined)
  now=original-100
  const expiring=issue(a,target,pos)
  now+=200
  assert.equal(consume(open(),target,expiring),undefined)
  await act('logout')
  await act('login',{...credentials,remember:false})
  const unsaved=open()
  assert.ok(consume(unsaved,target,issue(a,target,{view:'settings',tab:'disk'})))
  assert.equal(unsaved.status().saved,false)
  const revoked=issue(a,target,pos)
  await act('updateProfile',{...credentials,newPassword:'Turtle97!Bluebird'})
  assert.equal(consume(open(),target,revoked),undefined)
  assert.equal(navigation({view:'../../foo',filters:{page:-2}}).view,'home')
})
test('signed code-only package stages, commits and recovers after a failed or modified update',async t=>{
  const dir=tmp(t),base=path.join(dir,'resources/app')
  const {privateKey,publicKey}=crypto.generateKeyPairSync('ed25519')
  for(const rel of ['ui','lib','plugins','tests/smoke.cjs','main.cjs','preload.cjs','node_modules/fflate/umd/index.js','node_modules/lucide/dist/umd/lucide.min.js','node_modules/pdfjs-dist/build/pdf.min.mjs','node_modules/pdfjs-dist/build/pdf.worker.min.mjs']){
    fs.cpSync(path.resolve(rel),path.join(base,rel),{recursive:true})
  }
  fs.writeFileSync(path.join(base,'lib/publisher.pem'),publicKey.export({format:'pem',type:'spki'}))
  fs.writeFileSync(path.join(base,'package.json'),JSON.stringify({version:target}))
  const patch=await makePatch(dir,dir,target)
  const setup=path.join(dir,'full.bin')
  // Keep the signed fixture larger than the real patch as the application grows.
  fs.writeFileSync(setup,Buffer.alloc(patch.bytes+1024))
  await publish(privateKey,setup,target,patch)
  const offer=await online(()=>new Response(fs.readFileSync(path.join(dir,'latest.json'))),'0.9.0',publicKey)
  fs.writeFileSync(path.join(base,'runtime.json'),JSON.stringify({version:'0.9.0',runtime:patch.runtime}))
  const zip=await downloadPatch(url=>{
    assert.ok(url.endsWith('/v0.9.1/Daylog-App-0.9.1-x64.zip'))
    return new Response(fs.readFileSync(path.join(dir,'Daylog-App-0.9.1-x64.zip')))
  },offer)
  assert.equal(offer.patch.bytes,zip.length)
  assert.ok(compatible(base,offer))
  assert.equal(compatible(base,{...offer,bytes:zip.length}),false)
  assert.equal(compatible(base,{...offer,bytes:zip.length-1}),false)
  assert.equal(compatible(base,{...offer,patch:{...patch,runtime:'different'}}),false)
  assert.throws(()=>stage(base,offer,Buffer.from('invalid')))
  assert.throws(()=>stage(base,{...offer,manifest:offer.manifest.replace('0.9.1','0.9.3')},zip))
  for(const name of ['../main.cjs','ui/..','ui/../app','app.exe','C:\\setup.exe'])assert.throws(()=>filePath(name))
  const attempt=stage(base,offer,zip)
  attempt.arm()
  assert.ok(select(base,true))
  assert.equal(select(base,false),undefined)
  assert.equal(compatible(base,offer),false)
  attempt.cancel()
  stage(base,offer,zip).arm()
  const ready=select(base,true)
  ready.commit()
  assert.equal(select(base,false).entry,ready.entry)
  fs.appendFileSync(ready.entry,'// changed')
  assert.equal(select(base,false),undefined)
})
