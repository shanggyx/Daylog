'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const {parse}=require('../ui/recap-intent.js')
const {plan}=require('../ui/route-task.js')
const {due,change,suggest}=require('../ui/daily-reminder.js')
const {range}=require('../lib/core.cjs')
const {run}=require('../lib/tools.cjs')
const sunday=new Date(2026,11,27,18).getTime()

test('工作回顾使用具体日期，非法日期不能回退到当天',()=>{
 for(const s of ['/recap 2026-12-24','我12月24日做了什么','/recap 2026年12月24日','/recap 2026/12/24']){
  assert.equal(parse(s,sunday).date,'2026-12-24',s)
  assert.equal(plan(s).route,'recap')
 }
 assert.equal(parse('2024-2-29',sunday).date,'2024-02-29')
 for(const s of ['2026-2-29','2月30日','2026年13月14日','/recap 2026-12-25 到 2026-12-01','上周三和上周五']){
  assert.ok(parse(s,sunday).error,s)
 }
 assert.notEqual(plan('打开 2026-12-24.txt').route,'recap')
 assert.equal(plan('【工作回顾 · 昨天】今天我做了什么').route,'clarify')
 assert.throws(()=>run('time','2026-02-29'),/日期无效/)
 assert.match(run('time','2024-02-29'),/2024-02-29/)
})
test('自定义日期用当地日期，包含范围两端，支持跨周、跨年和闰日',()=>{
 for(const [s,a,b,n] of [
  ['上周一到本周三','2026-12-14','2026-12-23',10],
  ['上周一至周五','2026-12-14','2026-12-18',5],
  ['last friday through this monday','2026-12-18','2026-12-21',4],
  ['12月30日到1月2日','2025-12-30','2026-01-02',4],
  ['2024-02-28 ~ 2024-03-01','2024-02-28','2024-03-01',3],
  ['2024-03-09 至 2024-03-11','2024-03-09','2024-03-11',3],
  ['2026-12-01 至 2026-12-23','2026-12-01','2026-12-23',23]]){
  const v=parse(s,sunday),r=range('',v.unit,0,0,sunday,v.custom)
  assert.deepEqual([r.first,r.last,v.custom.amount],[a,b,n],s)
 }
})
test('每日提醒只生成本机草稿，不能当场回顾、定时发送或者覆盖',()=>{
 const first=plan('每天晚上九点提醒我总结今天的工作')
 assert.equal(first.route,'reminder')
 assert.deepEqual(first.proposed,{time:'21:00',title:'总结今天的工作'})
 assert.equal(suggest('每天上午十点半提醒我休息').time,'10:30')
 assert.equal(suggest('每天 06:05 提醒我跑步').time,'06:05')
 assert.equal(plan('每晚九点提醒我休息',true).route,'reminder')
 assert.equal(plan('不要每天晚上九点提醒我总结今天的工作').route,'clarify')
 assert.equal(plan('取消每日提醒').route,'clarify')
 assert.notEqual(plan('请帮我写每日提醒的模板').route,'reminder')
 assert.notEqual(plan('今天我做了什么').route,'reminder')
 assert.equal(suggest('/remind 25:70 review').time,'')
})
test('错过当天时间后补显示，当天处理一次，不能误清其他账户的提醒',()=>{
 const value=change(null,{action:'save',time:'18:30',title:'复盘'})
 assert.equal(due(value,new Date(2026,11,27,18,29)),false)
 const late=new Date(2026,11,27,23,59)
 assert(due(value,late))
 const req={...value,action:'dismiss',date:'2026-12-27'}
 const saved=change(value,req,late)
 assert(!due(saved,late))
 assert(!due(saved,new Date(2026,11,28,0,1)))
 assert(due(saved,new Date(2026,11,28,18,30)))
 assert.throws(()=>change(saved,req,late))
 assert.throws(()=>change({...value,title:'另一个项目'},req,late))
 assert.throws(()=>change(value,req,new Date(2026,11,28,20)))
 assert.throws(()=>change(null,{action:'save',title:'测试',time:'24:00'}))
 assert.equal(change(saved,{action:'disable'}),null)
})

test('手动回顾的最近一小时与实时一分钟彼此独立',()=>{
 const {intent}=require('../lib/assistant.cjs')
 for(const phrase of ['最近一小时','最近 1 小时','最近 1 分钟']){
  const expected=phrase.includes('小时')?3600000:60000
  for(const p of [parse(phrase,sunday),intent(phrase,'history')]){
   const r=range(p.date,p.unit,0,0,sunday,p.custom)
   assert.equal(r.end-r.start,expected,phrase)
  }
 }
 assert.equal(parse('last hour',sunday).custom.scale,'hour')
})
