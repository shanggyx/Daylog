'use strict'
const {parentPort,workerData}=require('node:worker_threads')
const index=require('./library-index.cjs')
const {decode,passages}=require('./text-passages.cjs')
function execute(request){
  try{
    const {task,bytes,item,blocked,query,mode,offset}=request
    const data=task==='search'?index.list(request):
      passages(bytes?decode(bytes):index.read(item,blocked),query,{mode,offset,limit:40})
    parentPort.postMessage({data})
  }catch(e){parentPort.postMessage({error:e.message})}
}
if(workerData)execute(workerData)
else parentPort.on('message',execute)
