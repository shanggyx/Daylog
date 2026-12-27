'use strict'
const fs=require('node:fs'),path=require('node:path')
const {folderSteps,ignored,normalized}=require('./roots.cjs')
const maxPaths=4096,refreshAfter=6*3600000

function recordChange(tree,event,name){
  if(!name||path.isAbsolute(name)||name.includes('\0'))return false
  const parts=normalized(name).split(path.sep)
  if(parts.some(n=>!n||n==='.'||n==='..'||n.includes(':')||/~\d/.test(n)))return false
  if(parts.some((n,i)=>n.startsWith('.')||i<parts.length-1&&ignored.has(n.toLowerCase())))return true
  for(const part of parts.slice(0,-1)){
    if(tree.get(part)===null)return true
    if(!tree.has(part))tree.set(part,new Map())
    tree=tree.get(part)
  }
  // A directory arriving under an existing name can contain entirely new files.
  if(event==='rename')tree.set(parts.at(-1),null)
  return true
}
function identity(root){
  const stat=fs.lstatSync(root,{bigint:true})
  if(!stat.isDirectory()||stat.isSymbolicLink()||normalized(fs.realpathSync.native(root))!==normalized(path.resolve(root)))
    throw Error('同步路径已改变或指向链接，请重新选择目录')
  return stat.dev+':'+stat.ino
}
// Scoped to a single authenticated worker. No filenames or watch state on disk.
class FolderSync {
  constructor({watch=require('./folder-monitor.cjs').watch,onDirty=()=>{},now=Date.now}={}){
    this.onDirty=onDirty
    this.watch=watch
    this.now=now
    this.active=new Map()
  }
  drop(id){
    const state=this.active.get(id)
    this.active.delete(id)
    state?.watcher.close()
  }
  start(id,root,recursive,key){
    const state={root,recursive,key,since:this.now(),tree:new Map(),events:0}
    const invalidate=()=>{if(this.active.get(id)===state)this.drop(id)}
    try{
      const watcher=this.watch(root,{recursive,persistent:false},(event,name)=>{
        if(this.active.get(id)!==state)return
        if(++state.events>maxPaths||!['rename','change'].includes(event)||!recordChange(state.tree,event,name))invalidate()
      })
      state.watcher=watcher
      this.active.set(id,state)
      watcher.on('dirty',()=>{if(this.active.get(id)===state)this.onDirty(id)})
      watcher.on('error',invalidate)
      watcher.on('close',()=>{if(this.active.get(id)===state)this.active.delete(id)})
      return state
    }catch{invalidate()}
  }
  *scan(id,root,{recursive,blocked,force=false,label},emit,pause){
    try{
      const key=identity(root)
      this.active.get(id)?.watcher.flush?.()
      let state=this.active.get(id)
      const age=state?this.now()-state.since:0
      if(force||!state?.index||state.key!==key||state.root!==root||state.recursive!==recursive||state.label!==label||age<0||age>=refreshAfter){
        this.drop(id)
        // Watch before scanning so writes during traversal are seen next time.
        if(!root.startsWith('\\\\'))state=this.start(id,root,recursive,key)
        else state=undefined
      }
      const previous=state?.index
      if(previous&&!state.events&&!state.retry?.size)return {found:previous.count,skipped:0,changed:0,listed:0,incremental:true}
      const changes=state?.tree
      // Retry only the ancestors of unreadable paths. Other branches stay indexed.
      if(previous)for(const rel of state.retry||[]){
        let branch=changes
        for(const part of rel?normalized(rel).split(path.sep):[]){
          if(!branch.has(part))branch.set(part,new Map())
          branch=branch.get(part)
          if(!branch)break
        }
      }
      if(state){state.tree=new Map();state.events=0}
      const retry=new Set()
      const onSkip=rel=>{if(retry.size<=maxPaths)retry.add(rel)}
      const result=yield* folderSteps(root,{recursive,blocked,previous,changes,emit,onSkip,pause})
      if(identity(root)!==key)throw Error('扫描期间目录被替换，请重新同步')
      const {index,found,skipped,listed,changed}=result
      if(retry.size>maxPaths)this.drop(id)
      else if(state){state.index=index;state.label=label;state.retry=retry}
      return {found,skipped,listed,changed,incremental:!!previous}
    }catch(e){this.drop(id);throw e}
  }
  run(id,root,options,write){
    let result
    try{
      write(emit=>{result=this.scan(id,root,options,emit,()=>false).next().value})
      return result
    }catch(e){this.drop(id);throw e}
  }
  async refresh(id,root,options,write){
    try{
      return await write((emit,pause)=>this.scan(id,root,options,emit,pause))
    }catch(e){this.drop(id);throw e}
  }
}
// Reduce the next batch after slow directory reads or encryption. The worker
// can serve a time-window query between batches without spinning the UI thread.
async function slices(start){
  let budget=256,left=budget,began=performance.now()
  const iter=start(force=>--left<=0||((force||left%32===0)&&performance.now()-began>=8))
  for(;;){
    const result=iter.next()
    if(result.done)return result.value
    const used=Math.max(1,budget-left),elapsed=Math.max(1,performance.now()-began)
    budget=Math.min(2048,Math.max(32,Math.round(used*8/elapsed)))
    left=budget
    await new Promise(resolve=>setImmediate(resolve))
    began=performance.now()
  }
}
module.exports={FolderSync,slices}
