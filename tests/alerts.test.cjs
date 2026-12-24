'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {EventEmitter}=require('node:events')
const {chatAlerts}=require('../lib/alerts.cjs')
function setup(){
  const calls=[]
  let current=1,minimized=false
  const win={
    isDestroyed:()=>false,isFocused:()=>true,isVisible:()=>true,isMinimized:()=>minimized,
    restore:()=>calls.push('restore'),show:()=>calls.push('show'),focus:()=>calls.push('focus'),
    setOverlayIcon:()=>{},webContents:{send:(channel,data)=>calls.push({channel,data})}
  }
  const notes=[]
  class Notification extends EventEmitter{
    static isSupported(){return true}
    constructor(options){super();this.options=options}
    show(){notes.push(this)}
    close(){this.emit('close')}
  }
  const service=chatAlerts({Notification},()=>win,g=>g===current)
  const request={id:require('node:crypto').randomUUID(),kind:'reply',title:'private title',body:'private content'}
  return {service,request,calls,notes,minimize:()=>{minimized=true},switchUser:()=>current++}
}
test('no toast for visible chat, generic text when covered or minimized, click opens the right thread',()=>{
  const {service,request,calls,notes,minimize}=setup()
  assert.equal(service.show(request,1),false)
  assert.ok(service.show({...request,covered:true},1))
  assert.doesNotMatch(JSON.stringify(notes[0].options),/private/)
  minimize()
  assert.ok(service.show(request,1))
  notes[0].emit('click')
  assert.deepEqual(calls,[])
  notes[1].emit('click')
  assert.deepEqual(calls,['restore','show','focus',{channel:'daylog-open-chat',data:{id:request.id,generation:1}}])
})
test('closed, disabled and previous-login notices cannot navigate',()=>{
  const {service,request,calls,notes,switchUser}=setup()
  const show=()=>service.show({...request,kind:'due',covered:true},1)
  show()
  service.close(request.id)
  show()
  service.dismiss()
  show()
  switchUser()
  for(const n of notes)n.emit('click')
  assert.equal(show(),false)
  assert.deepEqual(calls,[])
})

test('background scheduler fires once for the active generation and is cleared on logout',async()=>{
  const {service,calls,minimize}=setup()
  minimize()
  service.arm(Date.now()+50,1)
  await new Promise(r=>setTimeout(r,750))
  assert.deepEqual(calls,[{channel:'daylog-scheduled',data:1}])
  service.arm(Date.now()+50,1)
  service.clear()
  await new Promise(r=>setTimeout(r,650))
  assert.equal(calls.length,1)
})
