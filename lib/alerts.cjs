'use strict'
// A toast belongs to a single login generation. Never put account data on the lock screen.
function chatAlerts({Notification,nativeImage},windowFor,valid,smoke=false){
  const active=new Map()
  let timer
  function arm(when,generation){
    if(!valid(generation))return
    clearInterval(timer)
    if(!Number.isSafeInteger(when)||when<=0)return
    // Main-process timers keep running when Chromium throttles a minimized renderer.
    timer=setInterval(()=>{
      const win=windowFor()
      if(!valid(generation)||!win||win.isDestroyed()){clearInterval(timer);return}
      if(Date.now()<when)return
      clearInterval(timer)
      win.webContents.send('daylog-scheduled',generation)
    },500)
    timer.unref()
  }
  function close(id,kind){
    for(const type of kind?[kind]:['reply','due']){
      const key=type+':'+id,old=active.get(key)
      active.delete(key)
      old?.close()
    }
  }
  function dismiss(){
    const notes=[...active.values()]
    active.clear()
    for(const note of notes)note.close()
  }
  function badge(data){
    const win=windowFor()
    if(smoke||process.platform!=='win32'||!win||win.isDestroyed())return
    if(data&&(typeof data!=='string'||data.length>12000||!/^data:image\/png;base64,[a-zA-Z0-9+/=]+$/.test(data)))return
    win.setOverlayIcon(data?nativeImage.createFromDataURL(data):null,data?'有未读回复':'')
  }
  function clear(){clearInterval(timer);dismiss();badge(null)}
  function show({id,kind,covered},generation){
    const win=windowFor()
    if(!win||win.isDestroyed()||!valid(generation)||!['reply','due'].includes(kind))return false
    if(typeof id!=='string'||!(kind==='due'&&id==='')&&!/^[a-f0-9-]{36}$/.test(id))return false
    if(!covered&&win.isVisible()&&win.isFocused()&&!win.isMinimized())return false
    if(smoke){win.webContents.send('daylog-test-notice',{id,kind});return true}
    if(!Notification.isSupported())return false
    const key=kind+':'+id
    close(id,kind)
    const due=kind==='due'
    const note=new Notification({
      title:due?'拾光 · 定时消息待确认':'拾光 · AI 回复已完成',
      body:due?'点击返回对话，确认后发送。':'你有一条新回复，点击查看。',silent:true
    })
    active.set(key,note)
    note.on('click',()=>{
      if(active.get(key)!==note||win.isDestroyed()||!valid(generation))return
      active.delete(key)
      if(win.isMinimized())win.restore()
      win.show()
      win.focus()
      win.webContents.send('daylog-open-chat',{id,generation})
    })
    const forget=()=>{if(active.get(key)===note)active.delete(key)}
    note.on('close',forget)
    note.on('failed',forget)
    try{note.show();return true}catch{forget();return false}
  }
  return {show,close,dismiss,clear,arm,badge:(data,generation)=>{if(valid(generation))badge(data)}}
}
module.exports={chatAlerts}
