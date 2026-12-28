const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('daylog',{
  call:(action,arg,generation,requestId)=>ipcRenderer.invoke('daylog',action,arg,generation,requestId),
  onLiveChange:fn=>ipcRenderer.on('daylog-live',(_,generation)=>fn(generation)),
  onUpdate:fn=>ipcRenderer.on('daylog-update',(_,status)=>fn(status)),
  onFingerReady:fn=>ipcRenderer.on('daylog-finger-ready',()=>fn()),
  onLock:fn=>ipcRenderer.on('daylog-lock',()=>fn()),
  onProgress:fn=>ipcRenderer.on('daylog-progress',(_,progress)=>fn(progress)),
  onScheduled:fn=>ipcRenderer.on('daylog-scheduled',(_,generation)=>fn(generation)),
  onOpenChat:fn=>ipcRenderer.on('daylog-open-chat',(_,target)=>fn(target)),
  onDelta:fn=>ipcRenderer.on('daylog-delta',(_,delta)=>fn(delta)),
  onSize:fn=>ipcRenderer.on('daylog-size',(_,maximized)=>fn(maximized)),
  onNavigate:fn=>ipcRenderer.on('daylog-nav',(_,direction)=>fn(direction))
})
