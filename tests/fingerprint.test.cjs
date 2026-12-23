'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {verifyFingerprint}=require('../lib/fingerprint.cjs')

function reader(hr,matched,reason=0){
  const win=Object.assign(new EventEmitter(),{isFocused:()=>true,isDestroyed:()=>false})
  let closed=0,cancelled=0
  const api={func:signature=>{
    if(signature.includes('WinBioCancel'))return ()=>cancelled++
    return {async(handle,identity,subtype,unit,match,detail,callback){
      assert.equal(subtype,255)
      assert.equal(unit.length,4)
      assert.equal(match.length,1)
      assert.equal(detail.length,4)
      unit.writeUInt32LE(1)
      detail.writeUInt32LE(reason)
      match[0]=matched
      setImmediate(()=>callback(null,hr|0))
    }}
  }}
  const controller=new AbortController()
  const pending=verifyFingerprint(win,controller.signal,()=>({api,handle:1,identity:Buffer.alloc(128),close:()=>closed++}))
  return {pending,win,controller,check:n=>{
    assert.equal(closed,1)
    assert.equal(cancelled,n)
    assert.equal(win.listenerCount('blur'),0)
  }}
}
test('WinBioVerify uses non-null outputs and requires both S_OK and a match',async()=>{
  const success=reader(0,1)
  assert.equal(await success.pending,true)
  success.check(0)
  for(const [hr,matched,reason,message] of [[0,0,0,/不匹配/],[0x80098005,1,0,/不匹配/],[0x80098008,0,7,/擦干/],[0x80004003,0,0,/80004003/],[0x80098010,0,0,/设备忙/]]){
    const f=reader(hr,matched,reason)
    await assert.rejects(f.pending,message)
    f.check(0)
  }
})
test('cancellation and focus loss reject even a late match and release the reader',async()=>{
  for(const byUser of [true,false]){
    const f=reader(0,1)
    if(byUser)f.controller.abort()
    f.win.emit('blur')
    await assert.rejects(f.pending,/取消/)
    f.check(1)
  }
})
