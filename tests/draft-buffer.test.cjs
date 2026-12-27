'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {draftBuffer,chatRequestQueue}=require('../lib/draft-buffer.cjs')
test('read-only lookup does not force an early draft write, chat reads and mutations do',async()=>{
  const sent=[]
  let generation=1
  const queue=chatRequestQueue(async(action,data)=>{sent.push([action,data?.text]);return data},()=>generation)
  const edit=text=>queue.request('chatDraft',{id:'one',text})
  const first=edit('想')
  for(const action of ['libraryLocations','libraryMedia','libraryBytes'])await queue.request(action)
  assert.deepEqual(sent.map(x=>x[0]),['libraryLocations','libraryMedia','libraryBytes'])
  const last=edit('想查一下工具')
  await queue.request('chatDraftRead',{id:'one'})
  assert.equal((await first).text,'想查一下工具')
  assert.equal((await last).text,'想查一下工具')
  assert.deepEqual(sent.slice(-2),[['chatDraft','想查一下工具'],['chatDraftRead',undefined]])
  const earlier=edit('账户一')
  generation++
  const later=edit('账户二')
  await queue.request('librarySave')
  await Promise.all([earlier,later])
  assert.deepEqual(sent.slice(-3),[['chatDraft','账户一'],['chatDraft','账户二'],['librarySave',undefined]])
  const written=edit('发出前的最终文本')
  await edit('')
  await written
  assert.deepEqual(sent.slice(-2),[['chatDraft','发出前的最终文本'],['chatDraft','']])
  const close=edit('退出之前')
  queue.flush()
  assert.equal((await close).text,'退出之前')
})

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

test('edits share a durable acknowledgement, not one database write per key',async()=>{
  const writes=[]
  let finish,done=0
  const buffer=draftBuffer(data=>new Promise(resolve=>{writes.push(data);finish=resolve}))
  const pending=Array.from({length:90},(_,i)=>buffer.edit('1/a','字'+i).then(()=>done++))
  assert.equal(writes.length,0)
  buffer.flush()
  assert.deepEqual(writes,['字89'])
  assert.equal(done,0)
  finish()
  await Promise.all(pending)
  assert.equal(done,90)
  assert(!buffer.pending)
})
test('threads stay separate and an explicit flush precedes a read, delete or send',async()=>{
  const writes=[],buffer=draftBuffer(data=>writes.push(data))
  const a=buffer.edit('1/a','第一条'),b=buffer.edit('1/b','第二条'),c=buffer.edit('2/b','其他账户')
  buffer.flush()
  writes.push('删除')
  await Promise.all([a,b,c])
  assert.deepEqual(writes,['第一条','第二条','其他账户','删除'])
})
test('continuous input has a maximum wait, idle input saves without another event',async()=>{
  const writes=[],buffer=draftBuffer(data=>writes.push(data),{quiet:65,limit:110})
  let k=0
  const ticker=setInterval(()=>buffer.edit('a',++k),15)
  try{await wait(205);assert(writes.length>=1)}
  finally{clearInterval(ticker)}
  await buffer.edit('a','最终')
  assert.equal(writes.at(-1),'最终')
})
test('write failure reaches all affected callers and does not poison a retry',async()=>{
  const buffer=draftBuffer(data=>{if(data==='unavailable')throw Error('disk offline');return true})
  const writes=[buffer.edit('a','test'),buffer.edit('a','unavailable')]
  buffer.flush()
  for(const item of writes)await assert.rejects(item,/disk offline/)
  const retry=buffer.edit('a','retry')
  buffer.flush()
  assert.equal(await retry,true)
})
