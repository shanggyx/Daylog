'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto')
const {online,download,discard,schedule}=require('../lib/update.cjs')
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519')
const data=Buffer.from('fixture')
const release={version:'0.8.12',bytes:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')}
function manifest(attrs={}){
  const payload=JSON.stringify({product:'local.daylog.manager',...release,...attrs})
  const signature=crypto.sign(null,Buffer.from(payload),privateKey).toString('base64')
  return JSON.stringify({payload,signature})
}
test('public stable manifest uses pinned identity and only offers a newer release',async()=>{
  const get=async(url,options)=>{
    assert.equal(url,'https://github.com/shanggyx/Daylog/releases/latest/download/latest.json')
    assert.equal(options.credentials,'omit')
    return new Response(manifest())
  }
  assert.deepEqual(await online(get,'0.8.9',publicKey),release)
  assert.equal(await online(get,release.version,publicKey),null)
  assert.equal(await online(get,'1.0.0',publicKey),null)
  for(const body of [manifest().replace('12','13'),manifest({version:'../13'}),manifest({bytes:0}),manifest({product:'unknown'}),'x'.repeat(16385)])
    await assert.rejects(online(()=>new Response(body),'0.8.4',publicKey))
  await assert.rejects(online(()=>new Response('',{status:503}),'0.8.4',publicKey),/503/)
})
test('streamed update is version-bound and verified, failed or cancelled downloads leave no executable',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-test-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const progress=[]
  const result=await download(url=>{
    assert.equal(url,'https://github.com/shanggyx/Daylog/releases/download/v0.8.12/Daylog-Setup-0.8.12-x64.exe')
    return new Response(new ReadableStream({start(c){c.enqueue(data.subarray(0,3));c.enqueue(data.subarray(3));c.close()}}))
  },release,dir,p=>progress.push(p))
  assert.deepEqual(progress,[42,100])
  assert.deepEqual(fs.readFileSync(result.setup),data)
  discard(result)
  for(const body of ['short','1234567','much too large'])
    await assert.rejects(download(()=>new Response(body),release,dir),/校验|大小/)
  const cancel=new AbortController()
  const job=download((url,{signal})=>new Promise((resolve,reject)=>{
    signal.addEventListener('abort',()=>reject(Error('aborted')))
    cancel.abort()
  }),release,dir,()=>{},cancel.signal)
  await assert.rejects(job,/aborted/)
  assert.deepEqual(fs.readdirSync(dir),[])
})
test('startup, 12 hour interval, resume after sleep, no concurrent scans and retry after 30 minutes',async()=>{
  let now=1000,count=0
  const tick=schedule(async()=>{if(++count===3)throw Error('offline')},()=>now)
  await Promise.all([tick(),tick()])
  now+=12*3600000-1
  await tick()
  assert.equal(count,1)
  now++
  await tick()
  assert.equal(count,2)
  now+=24*3600000
  await tick()
  now+=30*60000-1
  await tick()
  assert.equal(count,3)
  now++
  await tick()
  assert.equal(count,4)
})
