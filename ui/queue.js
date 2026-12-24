'use strict'
// Only live File objects are queued. No content is read or uploaded before dispatch.
const chatQueues=new Map()
const pendingChats=(id=threadId)=>chatQueues.get(id)||[]
const composerBusy=()=>chatJob&&(chatJob.before||chatJob.id!==threadId)
const readyChat=item=>!item.held&&!item.when
function scheduleField(when){
  const d=new Date(when||Date.now()+600000)
  const value=new Date(+d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)
  return `<label class="schedule-field">定时发送 · 本机时间<input id="queueDate" type="datetime-local" value="${value}"></label>
    <p class="sub">仅本次运行有效。到点时若已切到其他页面或对话，消息会等待你确认。</p>`
}
function checkScheduled(now=Date.now()){
  if(!state||switching||sessionInfo?.locked)return
  for(const [id,list] of chatQueues){
    const due=list.filter(t=>t.when&&t.when<=now)
    if(!due.length)continue
    const paused=list.some(readyChat)&&!chatJob
    const canRun=viewingChat(id)&&!modelJob&&!moving&&!restoring&&!saving&&!voiceSession&&!paused&&
      (!chatJob||chatJob.id===id&&!chatJob.cancelled&&!chatJob.before)&&$('#chatInput')?.dataset.thread===id
    for(const item of due){
      const send=canRun&&item.provider===providerId()&&now-item.when<60000
      item.when=0
      if(!send)item.held='定时已到'
    }
    list.sort((a,b)=>queueRank(a)-queueRank(b))
    if(due.some(t=>t.held))chatNotice(id,'due').catch(()=>{})
    if(!chatJob&&due.some(readyChat))advanceQueue(id)
    paintQueue()
  }
  armNextChat()
}
function queueRank(item){return item.held?Infinity:item.when||0}
function armNextChat(){
  let next=0
  for(const list of chatQueues.values())for(const t of list){
    if(t.when&&(!next||next>t.when))next=t.when
  }
  call('chatTimer',next).catch(fail)
}
window.daylog.onScheduled(generation=>{
  if(sessionInfo?.generation===generation)checkScheduled()
})
function setPending(id,list){
  if(list.length)chatQueues.set(id,list)
  else chatQueues.delete(id)
  armNextChat()
}
function queueMarkup(id){
  const list=pendingChats(id)
  if(!list.length)return ''
  const running=chatJob?.id===id
  const ready=list.filter(readyChat).length
  const timed=list.filter(t=>t.when).length
  const status=ready?(running?'等待发送':'已暂停')+' · '+ready:timed?'定时发送 · '+timed:'待处理'
  return `<div class="queue-head"><span>${icon('list-ordered')}${status}</span>
    ${!chatJob&&ready?btn('queueResume',icon('play')+'继续发送','link'):''}
    </div><div class="queue-list">${list.map((item,i)=>{
    const name=item.files.map(file=>file.name).join('、')
    const action=(a,g,label)=>actionIcon(a,g,label,item.key)
    const now=running?'立即插队':'立即发送'
    return `<div class="queue-row" data-key="${item.key}">
      <span class="queue-index">${item.when?icon('clock-3'):item.held?icon('pause'):i+1}</span>
      <span class="clip grow" title="${esc(item.question)}">${item.when?'<b>'+dateText(item.when)+' '+time(item.when)+' · </b>':item.held?'<b>'+esc(item.held)+' · </b>':''}${esc(item.question)}</span>
      ${name?'<span class="queue-files" title="'+esc(name)+'">'+icon('paperclip')+item.files.length+'</span>':''}
      ${i>0&&readyChat(item)?action('queueFirst','arrow-up-to-line','排到下一条，不打断当前回复'):''}
      <button class="queue-now" data-do="queueNow" data-val="${item.key}" title="${running?'停止当前生成，先发送这条消息。被打断的问题可手动重试。':'先发送这条消息，再继续队列'}">${icon('corner-down-right')}${now}</button>
      ${action('queueEdit','pencil','编辑排队消息')}${action('queueRemove','trash-2','移出队列')}
    </div>`
  }).join('')}</div>`
}
function paintQueue(){
  const box=$('#chatQueue')
  paintSignals()
  if(!box||view!=='chat')return
  box.innerHTML=queueMarkup(threadId)
  $('.thread-list').innerHTML=threadRows(workspace.threads,threadId)
  filterThreads()
  $('[data-do=newChat]').innerHTML=newChatLabel()
  const send=$('[data-do=sendChat]')
  if(send)send.innerHTML=sendLabel()
  draw()
}
function newChatLabel(){
  const n=pendingChats('').filter(item=>!item.when).length
  return icon('plus')+'新建对话'+(n?' · '+n+' 条待发':'')+chatSignals('')
}
function sendLabel(){
  return chatJob||pendingChats().some(readyChat)?'排队'+icon('list-plus'):'发送'+icon('arrow-up')
}
function stopChat(interrupt=false){
  const job=chatJob
  if(!job||job.cancelled)return
  job.cancelled=true
  job.interrupt=interrupt
  if(job.requesting)return call('cancelModel',{token:job.token})
}
function queueAction(action,key){
  const list=pendingChats(),i=list.findIndex(item=>item.key===key),item=list[i]
  if(composerBusy()||chatJob?.cancelled)return notify('请等待当前操作结束')
  if(action==='queueSchedule'){
    if(!$('#chatInput').value.trim()&&!attached().length)return notify('请先输入消息或添加附件')
    dialog('定时发送',scheduleField(),btn('dismiss','取消','outline')+btn('queueSetTime','加入定时队列','primary'))
    return
  }
  if(action==='queueSetTime'){
    const when=new Date($('#queueDate').value).getTime()
    if(!(when>Date.now()))return notify('请选择将来的时间')
    modal.close()
    return sendChat(undefined,when)
  }
  if(action==='queueResume')return advanceQueue(threadId)
  if(!item)return
  if(item.held==='定时已到')call('dueSeen',threadId).catch(()=>{})
  if(action==='queueEdit'){
    dialog('编辑排队消息',`<label>消息内容<textarea id="queueText" rows="6" maxlength="12000">${esc(item.question)}</textarea></label>${item.when||item.held==='定时已到'?scheduleField(item.when):''}
      <p class="sub">${esc(JSON.parse(item.provider)[2])} · ${item.files.length} 个附件 · 保留原有引用设置</p>`,
      btn('dismiss','取消','outline')+btn('queueSave','保存','primary',key))
    $('#queueText').focus()
    return
  }
  if(action==='queueSave'){
    const text=$('#queueText').value.trim()
    if(!text)return notify('请输入消息内容')
    if($('#queueDate')){
      const when=new Date($('#queueDate').value).getTime()
      if(!(when>Date.now()))return notify('请选择将来的时间')
      item.when=when
      item.held=''
      list.sort((a,b)=>queueRank(a)-queueRank(b))
    }
    item.question=text
    item.draft=text
    modal.close()
  }else if(action==='queueRemove')list.splice(i,1)
  else if(action==='queueFirst'||action==='queueNow'){
    if(item.provider!==providerId())return notify('请先切回排队时的模型 · '+JSON.parse(item.provider)[2])
    item.when=0
    item.held=''
    list.unshift(...list.splice(i,1))
    if(action==='queueNow'){
      if(!chatJob){
        if(!advanceQueue(threadId))paintQueue()
        return
      }
      paintQueue()
      return stopChat(true)
    }
  }
  setPending(threadId,list)
  paintQueue()
}
function advanceQueue(id){
  const list=pendingChats(id)
  if(chatJob||view!=='chat'||threadId!==id||modal.open||switching||!list.length||!readyChat(list[0]))return false
  if(list[0].provider!==providerId()){
    notify('队列暂停，请切回原模型 · '+JSON.parse(list[0].provider)[2])
    return false
  }
  const next=list.shift()
  setPending(id,list)
  runChat(id,next).catch(fail)
  return true
}
function clearComposer(id){
  chatFiles.delete(id)
  chatEdits.delete(id)
  saveChatDraft(id,'')
  if(chatTarget!=='off')chatTarget='auto'
  $('#chatTarget').value=chatTarget
  const field=$('#chatInput'),fresh=field.cloneNode(false)
  fresh.value=''
  field.replaceWith(fresh)
  installChatUndo(fresh,id)
  showChatFiles()
  showCommands('')
  updateEditor()
  fresh.focus()
}
async function sendChat(revision,when=0){
  if(voiceSession)return notify('请先完成语音输入')
  if(view!=='chat'||$('#chatInput')?.dataset.thread!==threadId||composerBusy()||switching)return
  const id=threadId,list=pendingChats(id)
  if(revision&&(chatJob||list.length))return notify('请先处理当前队列')
  if(!revision&&engine.mode==='rules')return modelSettings()
  const files=revision?[]:[...attached()]
  const draft=$('#chatInput').value
  const question=revision?.question||draft.trim()||(files.length?'请分析所附资料，归纳要点。':'')
  if(!question)return notify('请输入一条消息')
  if(list.length>=30)return notify('队列已满，请先处理已有消息')
  const item={key:crypto.randomUUID(),when,files,provider:revision?.profile||providerId(),target:chatTarget,question,draft}
  if(!revision)clearComposer(id)
  if(!when&&!chatJob&&!list.some(readyChat))return runChat(id,item,revision)
  list.push(item)
  list.sort((a,b)=>queueRank(a)-queueRank(b))
  setPending(id,list)
  paintQueue()
}
function adoptThread(id){
  // The first successful answer assigns an ID to the new conversation.
  for(const map of [chatQueues,chatFiles,chatEdits,draftsByThread]){
    if(map.has('')){map.set(id,map.get(''));map.delete('')}
  }
  const draft=draftsByThread.get(id)||''
  saveChatDraft(id,draft)
  saveChatDraft('','')
  if(!threadId){
    threadId=id
    const input=$('#chatInput')
    if(input)input.dataset.thread=id
  }
}
async function runChat(id,item,revision){
  const job=chatJob={...item,id,sentAt:Date.now(),before:revision?.before,ids:[],partial:'',token:crypto.randomUUID()}
  let advance=false
  try{
    await renderChat(id)
    checkJob(job)
    const inputs=await prepareInputs(job)
    checkJob(job)
    job.requesting=true
    const result=await call('chatSend',{id,sentAt:job.sentAt,before:job.before,question:item.question,token:job.token,target:item.target,provider:item.provider,inputs,ids:job.ids})
    if(!id&&!revision)adoptThread(result)
    if(view==='chat'&&threadId===id&&revision){
      remember();threadId=result;chatTarget='auto'
    }
    if(threadId===result)chatSearch=''
    id=result
    job.id=result
    await chatNotice(result,'reply').catch(()=>{})
    advance=!revision&&(!job.cancelled||job.interrupt)
  }catch(e){
    if(job.ids.length)await call('mediaAbort',job.ids).catch(fail)
    if(revision){
      const original=workspace.turns?.find(t=>t.num===job.before)
      if(view==='chat'&&threadId===id&&original&&!modal.open)revisionDialog({...original,question:item.question},revision.edit,revision.profile)
    }else{
      const list=pendingChats(id)
      if(!list.length&&threadId===id&&!draftsByThread.get(id)&&!attached(id).length&&chatTarget===(item.target==='off'?'off':'auto')){
        if(item.files.length)chatFiles.set(id,item.files)
        saveChatDraft(id,item.draft)
        chatTarget=item.target
      }else{
        item.held=job.cancelled?'已中断':'发送失败'
        setPending(id,[...list,item])
      }
      advance=job.interrupt
    }
    if(!job.interrupt)notify(e.message)
  }finally{
    if(chatJob===job)chatJob=null
    paintSignals()
    if(!(advance&&advanceQueue(id))){
      if(view==='chat')await renderChat(id)
      else refreshWarning().catch(fail)
    }
  }
}
async function renderChat(id){
  if(view!=='chat')return
  await render(false,undefined,threadId===id)
  if(view==='chat'&&threadId===id&&!modal.open)$('#chatInput')?.focus()
}

window.addEventListener('beforeunload',event=>{
  if(!switching&&(chatQueues.size||chatJob)){
    event.preventDefault()
    event.returnValue=false
  }
})
