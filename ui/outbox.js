'use strict'
const chatJobs=new Map()
const activeChat=(id=threadId)=>chatJobs.get(id)
const queueWrites=new Set()
const queueErrors=new Set()
const queueBusy=()=>queueWrites.size||queueErrors.size
function trackQueue(item,work){
  const write=(item.write||Promise.resolve()).catch(()=>{}).then(work)
  item.write=write
  queueWrites.add(write)
  write.then(()=>queueErrors.delete(item.key),e=>{
    queueErrors.add(item.key)
    item.held='保存失败'
    item.originalTime=item.when||item.originalTime
    item.when=0
    for(const list of chatQueues.values())if(list.includes(item))list.sort((a,b)=>queueRank(a)-queueRank(b))
    notify('待发消息未保存 · '+e.message)
    paintQueue()
  }).finally(()=>queueWrites.delete(write))
  return write
}
function persistItem(id,item,rank){
  const {key,question,provider,target,when,originalTime}=item
  trackQueue(item,async()=>{
    const ids=[]
    try{
      if(!item.stored)for(const file of item.files){
        const head=new Uint8Array(await file.slice(0,512).arrayBuffer())
        const uid=await call('mediaBegin',{head,name:file.name,size:file.size})
        ids.push(uid)
        for(let pos=0;pos<file.size;pos+=2097152){
          const chunk=new Uint8Array(await file.slice(pos,pos+2097152).arrayBuffer())
          await call('mediaChunk',{id:uid,chunk})
        }
      }
      item.stored=await call('queuePut',{key,id,provider,question,target,when,originalTime,rank,ids,sounds:item.sounds})
    }catch(e){
      if(ids.length)await call('mediaAbort',ids).catch(()=>{})
      throw e
    }
  })
}
function persistOrder(id,list){
  list.forEach((item,i)=>{if(!item.removing)persistItem(id,item,i)})
}
async function restoreQueues(){
  for(const item of await call('queueList')){
    const list=pendingChats(item.id)
    const originalTime=item.when||item.originalTime
    list.push({...item,stored:item.files,draft:item.question,held:originalTime?'原定 '+new Date(originalTime).toLocaleString():'已恢复',originalTime,when:0})
    chatQueues.set(item.id,list)
  }
}
async function readSavedFile(file,job){
  const parts=[]
  for(let pos=0;pos<file.size;pos+=2097152){
    checkJob(job)
    parts.push(new Blob([await call('fileChunk',{id:file.id,offset:pos})]))
    if(!/^(video|image|audio)\//.test(file.type||file.mime)&&!/[.](wav|aac|m4a|mp3|flac|ogg|opus|weba|zip|docx|xlsx|pptx|pdf|mp4|mov|mkv|avi|webm|jpg|png|jpeg|gif|bmp|webp)$/i.test(file.name))break
  }
  return new File(parts,file.name,{type:file.type||file.mime})
}
