'use strict'
// One optional local reminder per workspace. The clock is evaluated on resume
// and on focus, so no backlog is created when Daylog is closed.
;(function(root){
 const pad=n=>String(n).padStart(2,'0')
 const day=d=>[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')
 const valid=t=>typeof t==='string'&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)
 function due(value,now=new Date()){
  return !!value&&valid(value.time)&&value.dismissed!==day(now)&&
    pad(now.getHours())+':'+pad(now.getMinutes())>=value.time
 }
 function change(prev,req,now=new Date()){
  if(req?.action==='disable')return null
  if(req?.action==='dismiss'){
   if(!due(prev,now)||req.time!==prev.time||req.title!==prev.title||req.date!==day(now))
    throw Error('提醒已变更，请重新打开。')
   return {...prev,dismissed:day(now)}
  }
  if(req?.action!=='save'||!valid(req.time))throw Error('请填写有效的提醒时间。')
  const title=typeof req.title==='string'?req.title.trim():''
  if(!title||title.length>100||/[\x00-\x1f]/.test(title))throw Error('提醒内容应为 1 至 100 个字。')
  return {title,time:req.time,dismissed:prev?.title===title&&prev.time===req.time?prev.dismissed||'':''}
 }
 function suggest(raw){
  const s=String(raw||'').normalize('NFKC').trim()
  if(!s||s.length>240||/不要|别再|别提醒|取消|停止|关闭|不用|如何|怎么|翻译|示例|模板|代码|(?:密钥|密码|token|secret|sk-|api[_ ]?key)|[【】\n]|\b(?:don't|do not|cancel|stop|disable|translate)\b/i.test(s))return
  const direct=/^\/(?:提醒|remind)(?:$|\s)/i.test(s)
  if(!direct&&(!/(?:每天|每日|每晚|每早|every day|daily)/i.test(s)||!/(?:提醒我|提醒下我|提醒一下|设置.{0,6}提醒|remind me)/i.test(s)))return
  const match=/(凌晨|上午|早上|早晨|中午|下午|傍晚|晚上|今晚|每晚)?\s*([0-9]{1,2}|[零一二两三四五六七八九十]{1,3})(?::(\d{2})|[点时](?:(半)|([0-9]{1,2})分?)?)(?:\s*(am|pm)\b)?/i.exec(s)
  let time=''
  if(match){
   const number=n=>n==='两'?2:'零一二三四五六七八九'.indexOf(n)
   const [a,b]=match[2].split('十')
   let h=/^\d+$/.test(a)?Number(a):b==null?number(a):(a?number(a):1)*10+(b?number(b):0)
   if(/下午|傍晚|晚上|今晚|每晚|pm/i.test(match[1]||match[6])&&h>0&&h<12)h+=12
   if(/凌晨|上午|早上|am/i.test(match[1]||match[6])&&h===12)h=0
   const candidate=pad(h)+':'+pad(match[3]||match[5]||(match[4]?30:0))
   if(valid(candidate))time=candidate
  }
  const title=s.replace(match?.[0]||'',' ').replace(/^\/(?:提醒|remind)\s*/i,'').replace(/^(?:请|帮我|给我|麻烦|设置(?:一个)?)*/,'')
   .replace(/(?:每天|每日|每晚|每早|提醒一下我|提醒下我|提醒一下|提醒我|提醒|every day|daily|remind me(?: to)?)/ig,' ')
   .replace(/^[，,。: \t]+|[，,。: \t]+$/g,'').trim()
  return {title:title.slice(0,100),time}
 }
 const logic={due,change,suggest,day}
 if(typeof module!=='undefined'){module.exports=logic;return}
 let handle,owner,shown,ignoring=false
 const currentAccount=()=>owner!=null&&!sessionInfo?.locked&&owner===sessionInfo?.generation
 function refresh(){
  clearTimeout(handle)
  const badge=document.getElementById('dailyBadge')
  if(!badge)return
  const ready=currentAccount(),item=ready?state?.dailyReminder:null
  const now=new Date(),active=due(item,now)
  badge.disabled=!ready
  badge.classList.toggle('due',active)
  const label=active?'每日提醒已到时间，点击查看':'每日提醒'
  badge.title=label;badge.setAttribute('aria-label',label)
  // Bind dismissal to the reminder and local date actually shown, even across midnight.
  shown=active?{...item,action:'dismiss',date:day(now)}:null
  const banner=document.getElementById('dailyBanner'),message=document.getElementById('dailyMessage')
  banner.hidden=!active
  const text=active?item.time+' · '+item.title:''
  if(message.textContent!==text)message.textContent=text
  if(item)handle=setTimeout(refresh,60050-(+now%60000))
 }
 function bind(){owner=sessionInfo?.generation;refresh()}
 async function ignore(){
  if(!shown||ignoring||!currentAccount()||modal.open)return
  const own=owner,req=shown
  ignoring=true
  try{
   change(state.dailyReminder,req)
   const saved=await call('dailyReminder',req)
   if(own===owner&&currentAccount())state.dailyReminder=saved
  }catch(e){
   if(own===owner&&currentAccount())fail(e)
  }finally{
   ignoring=false
   refresh()
  }
 }
 function open(proposal){
  if(modal.open||ignoring||!currentAccount())return
  const previous=state.dailyReminder,at=new Date(),own=owner
  const show=due(previous,at)&&!proposal
  const value=proposal||previous||{time:'18:00',title:'回顾今天的工作'}
  const text=show?'今天的提醒':previous?'编辑每日提醒':'设置每日提醒'
  const status=!previous?'每日提醒已关闭。':
   show?previous.time+' · '+previous.title:
   previous.dismissed===day(at)?'今天已处理，明天再提醒。':'今天将在 '+previous.time+' 提醒。'
  dialog(text,'<section id="dailyForm">'+
   (!proposal?'<p class="dailyInfo">'+esc(status)+'</p>':'')+
   (proposal&&previous?'<p class="dailyInfo">保存后将替换当前提醒（'+esc(previous.time)+' · '+esc(previous.title)+'）。</p>':'')+
   '<label>每天的时间<input aria-label="每天的时间" type="time" id="dailyTime" required value="'+esc(value.time)+'"></label>'+
   '<label>提醒内容<input id="dailyText" required maxlength="100" placeholder="例如，回顾今天的工作" value="'+esc(value.title)+'"></label>'+
   '<p class="sub">到点后在顶栏下方显示提醒。当天晚些时候登录也能看到，内容不会发送给模型。</p></section>',
   (previous&&!proposal?'<button class="tiny" id="dailyOff">关闭提醒</button>':'')+grow+
   (show?'<button class="outline" id="dailyDone">今天已处理</button>':'')+
   '<button class="primary" id="dailySave">'+(previous?'保存修改':'开启提醒')+'</button>')
  const form=$('#dailyForm'),time=$('#dailyTime'),title=$('#dailyText')
  let busy=false
  const current=()=>currentAccount()&&owner===own
  async function apply(action){
   if(busy||!current()||!form.isConnected||!modal.open)return
   busy=true
   try{
    const req=action==='dismiss'?{...previous,action,date:day(at)}:{action,time:time.value,title:title.value}
    change(previous,req)
    const saved=await call('dailyReminder',req)
    if(!current())return
    state.dailyReminder=saved
    refresh()
    if(form.isConnected&&modal.open){
     modal.close()
     notify(action==='disable'?'已关闭每日提醒':action==='dismiss'?'今天已处理，明天再提醒':'已设置每天 '+saved.time+' 提醒')
    }
    if(view==='settings')await render()
   }catch(e){if(current()&&form.isConnected&&modal.open)fail(e)}
   finally{busy=false}
  }
  $('#dailySave').onclick=()=>apply('save')
  if($('#dailyOff'))$('#dailyOff').onclick=()=>apply('disable')
  if($('#dailyDone')){
   $('#dailyDone').onclick=()=>apply('dismiss')
   form.oninput=()=>{$('#dailyDone').disabled=true}
  }
  if(!time.value)time.focus()
  else if(!title.value)title.focus()
 }
 window.addEventListener('focus',refresh)
 document.addEventListener('visibilitychange',refresh)
 root.DailyReminder={...logic,open,bind,refresh,ignore}
})(globalThis)
