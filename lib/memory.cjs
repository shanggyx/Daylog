'use strict'
const {randomUUID}=require('node:crypto')
class Memory {
  constructor(store){
    this.store=store
    this.temp=[]
  }
  read(){
    const {entries,projects}=this.store.get('memory',{entries:[],projects:{}})
    return {entries:entries.concat(this.temp),projects}
  }
  forgetThread(id){
    const {entries,projects}=this.read()
    if(projects[id]){
      delete projects[id]
      this.store.set('memory',{projects,entries:entries.filter(x=>x.kind!=='temp')})
    }
    this.temp=this.temp.filter(e=>e.thread!==id)
  }
  change({action,id,thread,project='',kind,text,cloud,enabled=true}){
    const {entries,projects}=this.read()
    const index=entries.findIndex(e=>e.id===id)
    if(typeof project!=='string'||project.length>64)throw Error('项目名最多 64 字')
    project=project.trim()
    if(action==='bind'){
      if(!thread||!this.store.db.prepare('SELECT 1 FROM threads WHERE id=?').get(thread))throw Error('请先打开已有对话')
      if(project)projects[thread]=project
      else delete projects[thread]
    }else{
      if((id||action==='delete')&&index<0)throw Error('记忆已失效')
      if(action==='delete')entries.splice(index,1)
      else{
        if(!['preference','fact','project','temp'].includes(kind)||typeof text!=='string'||!text.trim()||text.length>500)throw Error('记忆限 1 至 500 字')
        if(kind==='project'&&!project)throw Error('请输入项目名')
        if(kind==='temp'&&!thread)throw Error('临时记忆需要打开一个已有对话')
        const entry={id:id||randomUUID(),kind,project:kind==='project'?project:'',thread:kind==='temp'?thread:'',text:text.trim(),enabled:enabled===true,cloud:cloud===true}
        if(id)entries[index]=entry
        else entries.push(entry)
      }
    }
    if(entries.length>100)throw Error('最多保存 100 条记忆')
    this.store.set('memory',{projects,entries:entries.filter(x=>x.kind!=='temp')})
    this.temp=entries.filter(x=>x.kind==='temp')
    return this.read()
  }
  context({id,provider}){
    const {entries,projects}=this.read(),cloud=JSON.parse(provider)[0]==='cloud'
    return entries.filter(x=>x.enabled&&(!cloud||x.cloud)&&(!x.project||x.project===projects[id])&&(!x.thread||x.thread===id))
      .map(x=>x.text).join('\n').slice(0,4000)
  }
}
module.exports={Memory}
