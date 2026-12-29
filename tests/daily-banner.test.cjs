'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
const {change}=require('../ui/daily-reminder.js')
const source=fs.readFileSync(require.resolve('../ui/daily-reminder.js'),'utf8')

function fixture(){
 const badge={classList:{toggle(name,value){badge[name]=value}},setAttribute(){}}
 const elements={dailyBadge:badge,dailyBanner:{},dailyMessage:{}}
 const events={},requests=[],errors=[]
 const env={
  now:new Date(2026,11,29,17,59),sessionInfo:{generation:1},state:{dailyReminder:null},modal:{open:false},
  Date:class extends Date{constructor(){super(env.now)}},
  document:{getElementById:id=>elements[id],addEventListener:(key,fn)=>events[key]=fn},
  window:{addEventListener:(key,fn)=>events[key]=fn},
  setTimeout(fn){env.tick=fn},clearTimeout(){env.tick=null},
  fail:e=>errors.push(e.message),
  async call(action,req){
   assert.equal(action,'dailyReminder')
   requests.push(req)
   return change(env.state.dailyReminder,req,env.now)
  }
 }
 vm.runInNewContext(source,env)
 function check(active){
  assert.equal(badge.due,active)
  assert.equal(elements.dailyBanner.hidden,!active)
  assert.equal(elements.dailyMessage.textContent,active?'18:00 · <复盘>':'')
 }
 return {env,badge,events,requests,errors,check,ui:env.DailyReminder}
}

test('铃铛常驻，横幅和橙点同步出现，忽略后当天不再显示',async()=>{
 const {env,badge,ui,events,check,requests,errors}=fixture()
 ui.bind()
 assert.equal(badge.disabled,false)
 check(false)
 env.state.dailyReminder={time:'18:00',title:'<复盘>'}
 ui.bind()
 check(false)
 env.now.setHours(18,0)
 env.tick()
 check(true)
 await Promise.all([ui.ignore(),ui.ignore()])
 assert.equal(requests.length,1)
 assert.equal(env.state.dailyReminder.dismissed,'2026-12-29')
 ui.bind()
 events.focus()
 check(false)
 assert.equal(badge.disabled,false)
 env.now.setDate(30)
 events.visibilitychange()
 check(true)
 env.state.dailyReminder=null
 ui.bind()
 check(false)
 assert.equal(badge.disabled,false)
 assert.deepEqual(errors,[])
})

test('过夜后点击旧横幅不会忽略新一天的提醒，跨账户时清除提醒内容',async()=>{
 const {env,ui,badge,check,errors,requests}=fixture()
 env.state.dailyReminder={time:'18:00',title:'<复盘>'}
 env.now.setHours(22)
 ui.bind()
 check(true)
 env.now.setDate(30)
 await ui.ignore()
 assert.equal(requests.length,0)
 assert.match(errors[0],/提醒已变更/)
 check(true)
 const pending=ui.ignore()
 env.sessionInfo={generation:2,locked:true}
 ui.refresh()
 check(false)
 assert.equal(badge.disabled,true)
 env.sessionInfo.locked=false
 env.state={dailyReminder:null}
 ui.bind()
 await pending
 assert.equal(env.state.dailyReminder,null)
 check(false)
})

test('忽略保存失败时仍可查看并重试',async()=>{
 const {env,ui,check,errors}=fixture()
 env.now.setHours(20)
 env.state.dailyReminder={time:'18:00',title:'<复盘>'}
 ui.bind()
 const save=env.call
 env.call=async()=>{throw Error('未保存')}
 await ui.ignore()
 assert.deepEqual(errors,['未保存'])
 check(true)
 env.call=save
 await ui.ignore()
 check(false)
})
