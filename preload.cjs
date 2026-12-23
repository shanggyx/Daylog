const {contextBridge,ipcRenderer}=require('electron')
contextBridge.exposeInMainWorld('daylog',{
  call:(action,arg,generation)=>ipcRenderer.invoke('daylog',action,arg,generation),
  onLock:fn=>ipcRenderer.on('daylog-lock',()=>fn()),
  onProgress:fn=>ipcRenderer.on('daylog-progress',(_,progress)=>fn(progress)),
  onDelta:fn=>ipcRenderer.on('daylog-delta',(_,delta)=>fn(delta)),
  onSize:fn=>ipcRenderer.on('daylog-size',(_,maximized)=>fn(maximized)),
  onNavigate:fn=>ipcRenderer.on('daylog-nav',(_,direction)=>fn(direction))
})
