'use strict'
const {Worker,workerData,MessageChannel,receiveMessageOnPort,parentPort}=require('node:worker_threads')
const {EventEmitter}=require('node:events')
const fs=require('node:fs'),path=require('node:path')
const {ignored,normalized}=require('./roots.cjs')
const maxPaths=4096
// File enumeration and SQLite encryption are synchronous in the account worker.
// Drain Windows notifications on a separate event loop, shared by its folders.
if(workerData?.daylogFolderMonitor===true)parentPort.on('message',({port,signal,root,recursive,token})=>{
  let watcher,failed=false,pending=new Map()
  const stop=()=>{if(!failed)parentPort.postMessage(token);failed=true;pending.clear();watcher?.close()}
  const notify=()=>{Atomics.store(signal,0,failed?-1:1);Atomics.notify(signal,0)}
  port.on('close',stop)
  port.on('message',()=>{
    if(!failed){port.postMessage([...pending]);pending.clear()}
    notify()
  })
  try{
    watcher=fs.watch(root,{recursive},(event,name)=>{
      if(failed)return
      if(!name||!['rename','change'].includes(event))return stop()
      const parts=normalized(name).split(path.sep)
      if(parts.some(p=>p==='..'||p==='.'||!p))return stop()
      if(parts.some((p,i)=>p.startsWith('.')||i<parts.length-1&&ignored.has(p.toLowerCase())))return
      if(!pending.size)parentPort.postMessage(token)
      if(pending.get(name)!=='rename')pending.set(name,event)
      if(pending.size>maxPaths)stop()
    })
    watcher.on('error',stop)
    watcher.on('close',()=>{failed=true})
  }catch{stop()}
  notify()
})

let service,serial=0
function watch(root,{recursive},onChange){
  if(!service){
    const worker=new Worker(__filename,{workerData:{daylogFolderMonitor:true}})
    service={worker,clients:new Set()}
    const release=()=>{
      if(service?.worker!==worker)return
      const clients=service.clients
      service=undefined
      for(const client of clients)client.close()
    }
    worker.on('message',token=>{
      if(service?.worker===worker)for(const c of service.clients)if(c.token===token)c.emit('dirty')
    })
    worker.on('error',release)
    worker.on('exit',release)
    worker.unref()
  }
  const owner=service,client=new EventEmitter()
  const {port1,port2}=new MessageChannel()
  const signal=new Int32Array(new SharedArrayBuffer(4))
  client.token=++serial
  owner.clients.add(client)
  client.close=()=>{
    if(!owner.clients.delete(client))return
    port1.close()
    client.emit('close')
    if(!owner.clients.size&&owner===service){
      service=undefined
      void owner.worker.terminate()
    }
  }
  function ready(){
    Atomics.wait(signal,0,0,2000)
    if(Atomics.load(signal,0)===1)return true
    client.close()
    return false
  }
  try{
    owner.worker.postMessage({token:client.token,port:port2,signal,root,recursive},[port2])
    if(!ready())throw Error('目录监听不可用')
  }catch(e){client.close();throw e}
  client.flush=()=>{
    Atomics.store(signal,0,0)
    port1.postMessage('take')
    if(!ready())return
    const batch=receiveMessageOnPort(port1)?.message
    if(!batch)return client.close()
    for(const [name,event] of batch)onChange(event,name)
  }
  return client
}
module.exports={watch}
