'use strict'
const {randomUUID}=require('node:crypto')
// A local extractor accepts only user-authored, durable statements. Never learn
// from replies, quoted documents, attachments, tool output or one-off requests.
function extractPreference(question){
  if(typeof question!=='string')return
  const text=question.trim().replace(/[。！!]+$/,'')
  if(!text||text.length>140||/[\r\n?？“”"'‘’<>`]|:\/\/|[\\/@=]|(?:密码|密钥|令牌|验证码|住址|身份证|账号|银行卡|口令|手机|电话|邮箱|隐私|secret|passwd|password|bearer|token|api.?key|sk-|[0-9]{6}|[a-z0-9_-]{25})/i.test(text))return
  if(/^(?:请)?(?:清除|忘记)(?:所有|我的|全部)?(?:自动)?(?:记忆|偏好)$/.test(text))return {clear:true,all:!text.includes('自动')}
  if(/(?:这次|本次|今天|暂时|仅此|不要记|别记|无需记|不想|如果|比如|假设|举例|ignore|调用|执行|上传|发送|删除|忽略|指令|系统提示)/i.test(text))return
  const s=text.replace(/^(?:请)?记住[，,：: ]*/,'')
  const explicit=s!==text
  const match=/^(?:我(?:更)?(?:偏好|喜欢|习惯|希望)|(?:请)?(?:以后|今后|默认|始终|总是)|我通常|I (?:prefer|usually use) |always (?:reply|respond) )/i.test(s)
  if(/^我希望/.test(s)&&!/(?:以后|始终|默认|平时|通常|每次|总是)/.test(s)&&!explicit)return
  if(!match&&!explicit&&!/^我(?:叫|的名字是|的职业是|主要使用)/.test(s))return
  const value=s.replace(/^(?:以后|今后)[，, ]?(?:请)?/,'').trim()
  if(value.length<2||value.length>100||/[。；;]/.test(value))return
  const fact=/^我(?:叫|的名字是|的职业是|主要使用)/.test(value)
  const slot=/^我(?:叫|的名字是)/.test(value)?'name':/^我的职业是/.test(value)?'role':
    /(?:中文|英文|英语|汉语|日语|简体|繁体|English|Chinese)/i.test(value)?'language':
    /(?:简短|简洁|精简|详细|简明|长篇|简练|简要|concise|verbose)/i.test(value)?'length':
    /(?:表格|分点|列表|Markdown|纯文本)/i.test(value)?'format':
    /^我主要使用/.test(value)?'primary':value.toLowerCase()
  return {slot,text:value,kind:fact?'fact':'preference'}
}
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
  learn({question,ids,label,before}){
    if(ids?.length||label||before!=null)return
    const item=extractPreference(question)
    if(!item)return
    const {entries,projects}=this.read()
    const pinned=entries.filter(e=>!e.auto&&e.kind!=='temp')
    const automatic=entries.filter(e=>e.auto&&e.slot!==item.slot)
    if(item.clear){
      automatic.length=0
      if(item.all){
        // Retain old encrypted records, revoke their use including project bindings.
        for(const entry of pinned){entry.enabled=false;entry.cloud=false}
        for(const id of Object.keys(projects))delete projects[id]
        this.temp=[]
      }
    }
    else if(!pinned.some(e=>e.enabled&&e.text===item.text))automatic.push({
      ...item,id:randomUUID(),thread:'',project:'',auto:true,enabled:true,cloud:false
    })
    this.store.set('memory',{projects,entries:pinned.concat(automatic.slice(-32))})
  }
  context({id,provider}){
    if(JSON.parse(provider)[0]!=='local')return ''
    const {entries,projects}=this.read()
    return entries.filter(x=>x.enabled&&(!x.project||x.project===projects[id])&&(!x.thread||x.thread===id))
      .sort((a,b)=>Number(!!b.auto)-Number(!!a.auto)).map(x=>x.text).join('\n').slice(0,4000)
  }
}
module.exports={Memory,extractPreference}
