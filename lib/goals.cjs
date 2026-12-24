'use strict'
const {randomUUID}=require('node:crypto')
const path=require('node:path')
const fs=require('node:fs')
function canonical(p){
  try{return fs.realpathSync.native(p).toLowerCase()}catch{
    const dir=path.dirname(p)
    return dir===p?path.resolve(p).toLowerCase():path.join(canonical(dir),path.basename(p).toLowerCase())
  }
}
function overlaps(a,b){
  if(!a||!b)return false
  const x=canonical(a),y=canonical(b)
  const inside=(from,to)=>{const r=path.relative(from,to);return !path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)}
  return inside(x,y)||inside(y,x)
}
function holds(job){
  return job.project&&!job.preview&&!job.reviewStarted&&['starting','running','waiting','attention','paused'].includes(job.status)
}
class Goals{
  constructor(hub){
    this.hub=hub
    this.timer=setInterval(()=>{try{this.tick()}catch(e){console.error('目标调度暂停',e.message)}},15000)
    this.timer.unref()
  }
  list(){
    return this.hub.db.prepare("SELECT v FROM task_pref WHERE k LIKE 'goal:%'").all().map(r=>JSON.parse(r.v))
  }
  save(g){
    this.hub.db.prepare('INSERT OR REPLACE INTO task_pref VALUES(?,?)').run('goal:'+g.id,JSON.stringify(g))
  }
  change({action,id,model,text,minutes,limit}){
    const goals=this.list()
    if(action==='create'){
      if(goals.length>=20||typeof text!=='string'||!text.trim()||text.length>2000||![5,15,60,1440,10080].includes(minutes)||!Number.isInteger(limit)||limit<1||limit>30)throw Error('请检查目标、周期和上限（最多 20 个目标）')
      this.hub.profile(model)
      this.save({id:randomUUID(),text:text.trim(),model,minutes,limit,round:0,next:Date.now(),status:'active'})
    }else{
      const goal=goals.find(g=>g.id===id)
      if(!goal)throw Error('目标不存在')
      if(action==='remove')this.hub.db.prepare('DELETE FROM task_pref WHERE k=?').run('goal:'+id)
      else if(action==='pause')this.save({...goal,status:'paused'})
      else if(action==='resume'&&goal.round<goal.limit&&goal.status==='paused'){
        this.hub.profile(goal.model)
        this.save({...goal,status:'active',next:Date.now(),note:''})
      }else throw Error('目标状态已变化')
    }
    this.tick()
  }
  tick(now=Date.now()){
    for(const g of this.list()){
      if(g.status!=='active')continue
      const last=g.last&&this.hub.get(g.last)
      if(last&&['queued','starting','running','waiting','localRunning','reviewing'].includes(last.status))continue
      if(last&&last.status!=='done'&&!g.ack){
        this.save({...g,status:g.round>=g.limit?'finished':'paused',note:'上轮中断，请先核对回执',ack:true})
        continue
      }
      if(g.round>=g.limit||last?.answer?.trim().endsWith('[DONE]')){
        this.save({...g,status:'finished'})
        continue
      }
      if(g.next>now)continue
      const text='持续目标 · 第 '+(g.round+1)+' 轮／'+g.limit+' 轮：'+g.text+
        '\n在上轮基础上继续推进，提供可核对的文字成果。目标达成时以 [DONE] 结尾。不能操作电脑，请勿声称已经执行。'+
        (last?.answer?'\n上轮回执：'+last.answer.slice(-3200):'')
      this.hub.db.exec('BEGIN IMMEDIATE')
      try{
        const id=this.hub.add({text,route:'api',model:g.model})
        this.save({...g,round:g.round+1,last:id,next:now+g.minutes*60000,ack:false})
        this.hub.db.exec('COMMIT')
      }catch(e){
        this.hub.db.exec('ROLLBACK')
        this.save({...g,status:'paused',note:e.message})
      }
    }
  }
}
module.exports={Goals,holds,overlaps}
