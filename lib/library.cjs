'use strict'
const {Worker}=require('node:worker_threads')
const {randomUUID}=require('node:crypto')
const path=require('node:path')
const valid=s=>typeof s==='string'&&s.length<=512&&!s.includes('\0')
const lower=s=>s.trim().toLowerCase()
const allowedSize=5*1024*1024
function library({request,pick,defaults,blocked,active}){
  let epoch=0,stop,generation,idleWorker,idleTimer
  const choices=new Map()
  function invalidate(){
    epoch++
    stop?.()
    choices.clear()
  }
  function clear(){
    invalidate()
    clearTimeout(idleTimer)
    idleWorker?.terminate().catch(()=>{})
    idleWorker=null
  }
  function execute(data){
    // Reuse the idle thread for this account only. Results and document text
    // stay request-scoped. Switching accounts still tears down the worker.
    clearTimeout(idleTimer)
    const worker=idleWorker||new Worker(path.join(__dirname,'library-worker.cjs'))
    idleWorker=null
    worker.ref()
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>finish('查找时间过长，请选择更小的目录'),15000)
      let done=false
      function finish(error,value){
        if(done)return
        done=true
        clearTimeout(timer)
        if(stop===cancel)stop=null
        worker.off('message',receive)
        worker.off('error',fail)
        worker.off('exit',exit)
        if(error){
          worker.terminate().catch(()=>{})
          reject(Error(error))
        }else{
          idleWorker=worker
          worker.unref()
          idleTimer=setTimeout(()=>{
            if(idleWorker===worker){idleWorker=null;worker.terminate().catch(()=>{})}
          },45000)
          idleTimer.unref()
          resolve(value)
        }
      }
      const cancel=()=>finish('已停止查找')
      stop=cancel
      const fail=e=>finish(e.message),exit=()=>finish('查找已中断'),receive=r=>finish(r.error,r.data)
      worker.on('error',fail)
      worker.on('exit',exit)
      worker.on('message',receive)
      try{worker.postMessage(data)}catch(e){fail(e)}
    })
  }
  async function handle(action,arg={},session){
    if(!active(session))throw Error('请重新登录')
    if(generation!==session){clear();generation=session}
    if(action==='libraryCancel'){invalidate();return}
    if(action==='libraryRead'||action==='libraryChoose'){epoch++;stop?.()}
    else if(action==='librarySearch')invalidate()
    else clear()
    const ticket=epoch
    const check=()=>{
      if(ticket!==epoch||!active(session))throw Error('资料查询已过期，请重试')
    }
    const name=arg.name??'',query=arg.query??''
    if(!valid(name)||!valid(query))throw Error('请缩短文件名或问题至 512 字内')
    const denied=blocked().filter(Boolean)
    if(action==='libraryRead'){
      const item=choices.get(arg.id)
      let bytes
      if(arg.bytes!==undefined){
        if(!(arg.bytes instanceof Uint8Array)||arg.bytes.byteLength>allowedSize||!require('./library-index.cjs').readable(name))throw Error('请选择 5 MB 以内的文本资料')
        bytes=arg.bytes
      }else if(!item)throw Error('请从最新的查找结果中选择资料')
      else if(item.source)bytes=await request('libraryBytes',{id:item.id})
      check()
      const result=await execute({task:'read',item,blocked:denied,bytes,query,mode:arg.mode,offset:arg.offset})
      check()
      return result
    }
    let locations=await request('libraryLocations')
    check()
    if(action==='libraryChoose'||action==='libraryForget'){
      if(action==='libraryChoose'){
        const selected=await pick(arg.folder===true)
        check()
        if(!selected)return null
        choices.clear()
        if(!arg.folder&&!require('./library-index.cjs').readable(path.basename(selected)))throw Error('请选择可读的非敏感文本文件')
        if(path.parse(selected).root===selected)throw Error('请选择具体的文件夹')
        locations=[selected,...locations.filter(p=>lower(p)!==lower(selected))]
        if(locations.length>24)throw Error('最多添加 24 个位置，请先移除不再使用的位置')
      }else locations=locations.filter(p=>p!==arg.location)
      check()
      return request('librarySave',locations)
    }
    if(action!=='librarySearch')throw Error('无效的资料操作')
    const directories=defaults().filter(Boolean)
    const roots=[...new Set([...locations,...directories])]
    const across=!name.trim()&&!!query.trim()
    const [result,history]=await Promise.all([
      execute({task:'search',name:name.trim(),query:query.trim(),deep:arg.deep===true,roots,blocked:denied}),
      across?[]:request('libraryMedia')
    ])
    check()
    const items=[]
    function add(item){
      const id=randomUUID()
      choices.set(id,item)
      const {name,path,size,mtimeMs,hits,source}=item
      items.push({id,name,path,size,mtimeMs,hits,source})
    }
    result.items.forEach(add)
    const matches=history.filter(row=>lower(row.name).includes(lower(name)))
    matches.sort((a,b)=>Number(lower(b.name)===lower(name))-Number(lower(a.name)===lower(name)))
    matches.slice(0,100).forEach(add)
    return {items,locations,directories,limited:!!result.limited||matches.length>100,scanned:result.scanned}
  }
  return {handle,clear}
}
module.exports={library}
