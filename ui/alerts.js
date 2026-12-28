'use strict'
let lastBadge=-1
function updateChatBadge(){
  const count=state?.unread?.length||0
  if(count===lastBadge)return
  lastBadge=count
  let image=null
  if(count){
    const c=document.createElement('canvas')
    c.width=c.height=32
    const g=c.getContext('2d')
    g.fillStyle='#1769cf'
    g.beginPath();g.arc(16,16,16,0,Math.PI*2);g.fill()
    g.fillStyle='#fff'
    g.textAlign='center'
    g.font='bold '+(count>99?13:count>9?17:21)+'px Segoe UI'
    g.fillText(count>99?'99+':String(count),16,23)
    image=c.toDataURL()
  }
  call('chatBadge',image).catch(()=>{lastBadge=-1})
}
function signalMarkup(id){
  const global=id===undefined
  const unread=(state?.unread||[]).filter(t=>global||t.id===id).length
  const timed=(global?[...chatQueues.values()].flat():pendingChats(id)).some(m=>m.when)
  const running=global?chatJobs.size:activeChat(id)
  const waiting=job=>job?.preview&&!job.decision
  const pending=global?[...chatJobs.values()].some(waiting):waiting(running)
  const mark=(type,title,content='')=>'<span class="'+type+'" role="img" aria-label="'+title+'" title="'+title+'">'+content+'</span>'
  return (timed?mark('chat-timed','有定时消息',icon('clock-3')):'')+
    (pending?mark('chat-timed','等待确认',icon('shield-question')):running?mark('chat-working','正在生成'):'')+
    (unread?mark('chat-unread','回复已完成 · '+unread+' 个对话未读'):'')
}
function chatSignals(id){
  return '<span class="chat-signals" '+(id===undefined?'':'data-thread="'+esc(id)+'"')+'>'+signalMarkup(id)+'</span>'
}
function paintSignals(){
  if(!state||switching)return
  for(const box of document.querySelectorAll('.chat-signals'))box.innerHTML=signalMarkup(box.dataset.thread)
  updateChatBadge()
  draw()
}
function viewingChat(id){
  return !switching&&view==='chat'&&threadId===id&&!modal.open
}
async function chatNotice(id,kind){
  // Main also checks the real window focus and the active account's preference.
  const data=await call('chatNotice',{id,kind,covered:!viewingChat(id)})
  if(!switching&&state&&!viewingChat(id)){state.unread=data.unread;paintSignals()}
}
const readingReplies=new Set()
function seeChat(){
  if(!state||!viewingChat(threadId)||document.hidden||!document.hasFocus())return
  const id=threadId,num=workspace.turns?.at(-1)?.num
  if(pendingChats(id).some(t=>t.held==='定时已到'))call('dueSeen',id).catch(()=>{})
  if(!id||workspace.active?.id!==id||!num||readingReplies.has(num)||
    !state.unread?.some(t=>t.id===id&&t.num===num)||!$('.exchange[data-turn="'+num+'"]'))return
  readingReplies.add(num)
  call('chatSeen',{id,num}).then(()=>{
    if(switching)return
    state.unread=state.unread.filter(t=>t.id!==id||t.num!==num)
    paintSignals()
  }).catch(fail).finally(()=>readingReplies.delete(num))
}
async function openReply({id,generation}){
  if(switching||sessionInfo?.locked||generation!==sessionInfo?.generation||!state)return
  if(modal.open||moving||restoring||saving||voiceSession)return notify('请先完成当前操作，再从 AI 对话查看消息')
  if(id&&!(await call('chatList')).some(t=>t.id===id))return notify('对话已删除')
  if(switching||!state||sessionInfo?.locked||modal.open||moving||restoring||saving||voiceSession||generation!==sessionInfo?.generation)return
  if(!viewingChat(id)){
    remember()
    chatTarget='auto'
  }
  stopModels()
  threadId=id
  chatSearch=''
  view='chat'
  await render()
}
window.daylog.onOpenChat(target=>openReply(target).catch(fail))
window.addEventListener('focus',()=>setTimeout(seeChat,0))
document.addEventListener('visibilitychange',seeChat)
document.addEventListener('close',seeChat,true)
