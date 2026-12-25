'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {CopyApprovals}=require('../lib/copy-approvals.cjs')
const job={from:'source',to:'target',bytes:123,tree:true,tool:{operation:'copy'},files:[{rel:'a',out:'b'}]}
function preview(store,token){
  const controller=new AbortController()
  let card
  const answer=store.ask({token,signal:controller.signal,generation:1},job,event=>{card=event.copyPreview})
  return {answer,card,controller,approve:{token,key:card.key,approved:true}}
}
test('chat preview accepts one decision for the original conversation and session only',async()=>{
  const store=new CopyApprovals()
  const a=preview(store,'A'),b=preview(store,'B')
  assert.notEqual(a.card.key,b.card.key)
  assert.deepEqual(a.card.examples,['a → b'])
  assert.throws(()=>store.answer({...a.approve,token:'B'},1),/失效/)
  assert.throws(()=>store.answer(a.approve,2),/失效/)
  assert.throws(()=>store.answer({...a.approve,approved:'true'},1),/失效/)
  store.answer({...a.approve,approved:false},1)
  assert.equal(await a.answer,false)
  assert.throws(()=>store.answer(a.approve,1),/失效/)
  store.answer(b.approve,1)
  assert.equal(await b.answer,true)
  assert.throws(()=>store.answer(b.approve,1),/失效/)
})
test('stop, reload, and failed delivery do not permit subsequent decisions',async()=>{
  const store=new CopyApprovals()
  const a=preview(store,'A'),b=preview(store,'B')
  a.controller.abort()
  assert.equal(await a.answer,false)
  store.cancelAll()
  assert.equal(await b.answer,false)
  for(const p of [a,b])assert.throws(()=>store.answer(p.approve,1),/失效/)
  await assert.rejects(store.ask({signal:new AbortController().signal},job,()=>{throw Error('closed')}),/closed/)
  assert.equal(store.pending.size,0)
})
