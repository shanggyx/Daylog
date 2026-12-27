'use strict'
// Coalesce only adjacent edits of the same draft. The request stays pending
// until the actual write finishes. Reads, deletes and thread changes flush
// synchronously into the same FIFO as ordinary operations.
function draftBuffer(send,{quiet=300,limit=1500}={}){
  let pending
  function flush(){
    const job=pending
    if(!job)return
    pending=null
    clearTimeout(job.idle)
    clearTimeout(job.deadline)
    try{job.resolve(send(job.data))}
    catch(error){job.reject(error)}
  }
  function edit(key,data){
    if(pending&&pending.key!==key)flush()
    if(!pending){
      const job={key,data}
      job.promise=new Promise((resolve,reject)=>{job.resolve=resolve;job.reject=reject})
      job.deadline=setTimeout(flush,limit)
      pending=job
    }
    pending.data=data
    clearTimeout(pending.idle)
    pending.idle=setTimeout(flush,quiet)
    return pending.promise
  }
  return {edit,flush,get pending(){return !!pending}}
}
// File lookup and archived attachments never read the composer. Keep them
// independent of pending draft writes. Changes, account switches and actual
// draft reads still have to observe the last edit in the worker's FIFO.
function chatRequestQueue(post,generation){
  const drafts=draftBuffer(arg=>post('chatDraft',arg))
  function request(action,arg){
    if(action==='chatDraft'&&typeof arg?.id==='string'&&typeof arg.text==='string'&&arg.text.length>0&&arg.text.length<=12000){
      return drafts.edit(generation()+'/'+arg.id,arg)
    }
    if(action!=='libraryLocations'&&action!=='libraryMedia'&&action!=='libraryBytes')drafts.flush()
    return post(action,arg)
  }
  return {request,flush:drafts.flush}
}
module.exports={draftBuffer,chatRequestQueue}
