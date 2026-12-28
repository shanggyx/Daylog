'use strict'
const {randomUUID}=require('node:crypto')

// Only the main process retains the executable plan. The renderer can answer
// the exact preview once, never substitute its own file or destination.
class Approvals {
  pending=new Map()
  ask(context,job,send){
    return this.request(context,key=>send({token:context.token,copyPreview:{
      key,from:job.from,to:job.to,tree:job.tree,count:job.files.length,bytes:job.bytes,summary:job.tool.summary,
      examples:job.tree?job.files.slice(0,5).map(f=>f.rel===f.out?f.rel:f.rel+' → '+f.out):[]
    }}))
  }
  request({token,generation,signal},show){
    signal.throwIfAborted()
    const key=randomUUID()
    return new Promise((resolve,reject)=>{
      const finish=value=>{
        if(!this.pending.delete(key))return
        signal.removeEventListener('abort',abort)
        resolve(value)
      }
      const abort=()=>finish(false)
      this.pending.set(key,{token,generation,finish})
      signal.addEventListener('abort',abort,{once:true})
      try{
        show(key)
      }catch(e){
        reject(e)
        finish(false)
      }
    })
  }
  answer({token,key,approved},generation){
    const pending=this.pending.get(key)
    if(!pending||pending.generation!==generation||pending.token!==token||typeof approved!=='boolean')
      throw Error('确认已失效，请重新操作')
    pending.finish(approved)
  }
  cancelAll(){
    for(const pending of this.pending.values())pending.finish(false)
  }
}
module.exports={Approvals,CopyApprovals:Approvals}
