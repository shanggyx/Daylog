'use strict'
const fs=require('node:fs'),path=require('node:path')
const {scanFolder,ignored,normalized}=require('./roots.cjs')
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
  constructor({watch=require('./folder-monitor.cjs').watch,now=Date.now}={}){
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
      watcher.on('error',invalidate)
      watcher.on('close',()=>{if(this.active.get(id)===state)this.active.delete(id)})
      return state
    }catch{invalidate()}
  }
  run(id,root,{recursive,blocked,force=false,label},write){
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
      if(previous&&!state.events)return {found:previous.count,skipped:0,changed:0,listed:0,incremental:true}
      const changes=state?.tree
      if(state){state.tree=new Map();state.events=0}
      let result
      write(emit=>{
        result=scanFolder(root,{recursive,blocked,previous,changes,emit})
        if(identity(root)!==key)throw Error('扫描期间目录被替换，请重新同步')
      })
      const {index,found,skipped,listed,changed}=result
      if(skipped)this.drop(id)
      else if(state){state.index=index;state.label=label}
      return {found,skipped,listed,changed,incremental:!!previous}
    }catch(e){this.drop(id);throw e}
  }
}
module.exports={FolderSync}
