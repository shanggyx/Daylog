'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {Worker}=require('node:worker_threads')
const {randomUUID,randomBytes}=require('node:crypto')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {connect}=require('../lib/vault.cjs')
const {location}=require('../lib/media.cjs')

function account(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-library-media-'))
  const file=path.join(dir,'db.sqlite'),key=randomBytes(32)
  connect(file,key,'create').close()
  let worker
  const start=()=>{worker=new Worker(require.resolve('../lib/worker.cjs'),{workerData:{file,key,signedIn:true}})}
  const close=()=>worker?.terminate()
  t.after(async()=>{await close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:3})})
  function send(action,arg){
    return new Promise((resolve,reject)=>{
      const fail=e=>{worker.off('message',finish);reject(e)}
      const finish=m=>{worker.off('error',fail);if(m.error)reject(Error(m.error));else resolve(m.data)}
      worker.once('message',finish).once('error',fail)
      worker.postMessage({n:1,action,arg})
    })
  }
  async function upload(name,bytes){
    const id=await send('mediaBegin',{name,size:bytes.length,head:bytes.subarray(0,16)})
    for(let i=0;i<bytes.length;i+=524288)await send('mediaChunk',{id,chunk:bytes.subarray(i,i+524288)})
    return id
  }
  return {dir,file,key,start,close,send,upload}
}

test('资料位置按账户加密保存，拒绝相对路径和损坏的设置',async t=>{
  const a=account(t),b=account(t)
  a.start();b.start()
  const dir=path.join(a.dir,'private-root-marker')
  await a.send('librarySave',[dir,dir])
  await assert.rejects(a.send('librarySave',[dir,'relative-dir']),/绝对路径/)
  await assert.rejects(a.send('librarySave',[null]),/绝对路径/)
  await assert.rejects(a.send('librarySave',dir),/绝对路径/)
  await a.close()
  assert(!fs.readFileSync(a.file).includes('private-root-marker'))
  a.start()
  assert.deepEqual(await a.send('libraryLocations'),[dir])
  assert.deepEqual(await b.send('libraryLocations'),[])
  await a.send('librarySave',[])
  assert.deepEqual(await a.send('libraryLocations'),[])
})

test('仅已提交的本账户文本可读取，排队、已删除及其他账户不可见，聊天分支去重',async t=>{
  const a=account(t),b=account(t)
  a.start();b.start()
  const bytes=Buffer.from('encrypted text marker 你好\n'.repeat(10500))
  const note=await a.upload('toolkit.txt',bytes)
  const bin=await a.upload('archive.zip',bytes)
  const sensitive=await a.upload('passwords.txt',bytes)
  const queued=await a.upload('queued.txt',bytes)
  const chat=await a.upload('chat.txt',bytes)
  assert.deepEqual(await a.send('libraryMedia'),[])
  await assert.rejects(a.send('libraryBytes',{id:note}))
  const event=await a.send('note',{title:'note',detail:'',attachments:[note,bin,sensitive]})
  const provider='["test"]'
  const thread=await a.send('chatCommit',{question:'check',answer:'ok',provider,ids:[chat]})
  const [turn]=await a.send('chatRead',{id:thread})
  const branch=await a.send('chatFork',{id:thread,num:turn.num})
  const key=randomUUID()
  await a.send('queuePut',{id:thread,key,provider,question:'queued',target:'auto',when:0,rank:1,ids:[queued]})
  const rows=await a.send('libraryMedia')
  assert.deepEqual(rows.map(r=>[r.name,r.source]),[['chat.txt','chat'],['toolkit.txt','note']])
  assert(rows.every(r=>r.size===bytes.length&&Number.isFinite(r.mtimeMs)))
  assert(!fs.readFileSync(location(a.file,note)).includes('encrypted text marker'))
  for(const id of [note,chat]){
    const data=await a.send('libraryBytes',{id})
    assert(data instanceof Uint8Array)
    assert(bytes.equals(data))
    await assert.rejects(b.send('libraryBytes',{id}))
  }
  for(const id of [queued,bin,sensitive,'../db.sqlite',randomUUID()])await assert.rejects(a.send('libraryBytes',{id}))
  await a.send('queueDrop',key)
  await a.send('removeNote',{id:event})
  await assert.rejects(a.send('libraryBytes',{id:note}))
  await a.send('chatDelete',{id:thread})
  assert(bytes.equals(await a.send('libraryBytes',{id:chat})))
  await a.send('chatDelete',{id:branch})
  await assert.rejects(a.send('libraryBytes',{id:chat}))
  assert.deepEqual(await a.send('libraryMedia'),[])
})

test('5 MiB 边界可读取，更大或磁盘文件损坏时不中途返回明文',async t=>{
  const a=account(t)
  a.start()
  const bytes=Buffer.alloc(5*1024*1024+1,65)
  const ok=await a.upload('limit.txt',bytes.subarray(1))
  const large=await a.upload('larger.txt',bytes)
  await a.send('note',{title:'boundary',detail:'',attachments:[ok,large]})
  assert.deepEqual((await a.send('libraryMedia')).map(r=>r.id),[ok])
  assert(bytes.subarray(1).equals(await a.send('libraryBytes',{id:ok})))
  await assert.rejects(a.send('libraryBytes',{id:large}))
  fs.truncateSync(location(a.file,ok),52)
  await assert.rejects(a.send('libraryBytes',{id:ok}),/完整/)
})

test('只返回最近 500 个允许检索的附件，老记录也不能通过 ID 读取',async t=>{
  const a=account(t)
  const db=connect(a.file,a.key)
  const old=randomUUID()
  try{
    db.exec('BEGIN')
    const add=db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)')
    const save=db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?)')
    for(let i=0;i<502;i++){
      const event=randomUUID()
      save.run(event,'note','n',i+1,'n','')
      add.run(i===0?old:randomUUID(),event,i===501?'not-text.zip':'file-'+i+'.txt','application/octet-stream',3)
    }
    db.exec('COMMIT')
  }finally{db.close()}
  a.start()
  const rows=await a.send('libraryMedia')
  assert.equal(rows.length,500)
  assert.equal(rows[0].name,'file-500.txt')
  assert.equal(rows.at(-1).name,'file-1.txt')
  await assert.rejects(a.send('libraryBytes',{id:old}),/不可用/)
})

test('从资料查找结果解密读取已存的随手记附件，拒绝原始 ID 和过期结果',async t=>{
  const a=account(t)
  a.start()
  const id=await a.upload('toolkit.txt',Buffer.from('Testing the daylogfixture marker for a saved attachment.\n'))
  await a.send('note',{title:'test',detail:'',attachments:[id]})
  const {library}=require('../lib/library.cjs')
  const api=library({request:a.send,pick:()=>null,defaults:()=>[],blocked:()=>[],active:()=>true})
  t.after(()=>api.clear())
  const found=await api.handle('librarySearch',{name:'toolkit.txt'},1)
  assert.equal(found.items.length,1)
  const [item]=found.items
  assert.equal(item.source,'note')
  assert.equal(item.name,'toolkit.txt')
  assert.notEqual(item.id,id)
  assert.equal(item.path,undefined)
  assert(!JSON.stringify(found).includes('daylogfixture'))
  await assert.rejects(api.handle('libraryRead',{id},1))
  const result=await api.handle('libraryRead',{id:item.id,query:'daylogfixture'},1)
  assert.equal(result.rows.length,1)
  assert.match(result.rows[0].text,/daylogfixture marker/)
  await assert.rejects(api.handle('libraryRead',{id:item.id},2))
})
