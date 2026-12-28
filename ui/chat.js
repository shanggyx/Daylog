'use strict'
let mdOpen=false,previewOpen=true,previewTimer,commandIndex=0,commandList=[],jumpTo=0
const draftWrites=new Map(),draftIndicators=new Map(),unsavedDrafts=new Set()
function draftLabel(id){
  if(unsavedDrafts.has(id))return '未保存，请重试'
  if(draftIndicators.has(id))return ''
  if(draftWrites.has(id))return '保存中…'
  return draftsByThread.get(id)?'草稿已保存':''
}
function drawDraftLabel(id){
  const el=$('#draftStatus')
  if(el&&threadId===id){
    el.textContent=draftLabel(id)
    el.disabled=!!activeChat()||!unsavedDrafts.has(id)
  }
}
function actionIcon(action,glyph,title,value='',cls=''){
  return `<button type="button" class="tiny ${cls}" data-do="${action}" data-val="${esc(value)}" aria-label="${esc(title)}" title="${esc(title)}">${icon(glyph)}</button>`
}
function saveChatDraft(id,text){
  const retry=unsavedDrafts.has(id)
  draftsByThread.set(id,text)
  unsavedDrafts.delete(id)
  const write=call('chatDraft',{id,text})
  draftWrites.set(id,write)
  // Persist every edit immediately. Only debounce the visual feedback.
  clearTimeout(draftIndicators.get(id))
  draftIndicators.set(id,setTimeout(()=>{
    draftIndicators.delete(id)
    drawDraftLabel(id)
  },350))
  drawDraftLabel(id)
  write.then(()=>{
    if(draftWrites.get(id)!==write)return
    draftWrites.delete(id)
    drawDraftLabel(id)
    if(retry&&threadId===id)notify('草稿已保存')
  },err=>{
    if(draftWrites.get(id)!==write)return
    draftWrites.delete(id)
    clearTimeout(draftIndicators.get(id))
    draftIndicators.delete(id)
    unsavedDrafts.add(id)
    drawDraftLabel(id)
    notify('草稿未保存 · '+err.message)
  })
}
function versionControls(t){
  const options=t.versions||[],index=options.findIndex(s=>s.num===t.num)
  if(options.length<2||index<0)return ''
  const arrow=(step,title)=>actionIcon('chatVersion',step<0?'chevron-left':'chevron-right',title,options[(index+step+options.length)%options.length].id)
  return '<div class="versions">'+arrow(-1,'上一版本')+(index+1)+' / '+options.length+arrow(1,'下一版本')+'</div>'
}
function replyTiming(t){
  if(t.elapsed==null&&t.first==null)return ''
  const duration=ms=>ms<1000?ms+' ms':(ms/1000).toFixed(1)+' s'
  const first='首次响应 '+(t.first==null?'null':duration(t.first))+' · '
  const text=first+'总耗时 '+(t.elapsed==null?'null':duration(t.elapsed))
  return `<button type="button" class="tiny timing" popovertarget="timing-${t.num}" title="${esc(text)}" aria-label="查看响应耗时" aria-describedby="timing-${t.num}">${icon('timer')}</button>
    <div id="timing-${t.num}" class="timing-detail" popover>${esc(text)}</div>`
}
function messageTime(stamp,label){
  if(!Number.isSafeInteger(stamp)||stamp<=0)return ''
  const d=new Date(stamp)
  if(!Number.isFinite(d.getTime()))return ''
  const date=[d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')
  const clock=pad(d.getHours())+':'+pad(d.getMinutes())
  const full=label+' · '+date+' '+clock+':'+pad(d.getSeconds())
  return `<time datetime="${d.toISOString()}" title="${full}" aria-label="${full}">${date===homeDate()?'':date+' '}${clock}</time>`
}
function turnMarkup(t){
  const toolId=t.label?.startsWith('工具箱#')?t.label.slice(4):''
  const builtin=t.label?.startsWith('内置工具#')
  const match=builtin||t.label?.startsWith('用户工具#')
  const label=match?t.label.slice(0,4):toolId?'工具箱':t.label
  const chain=builtin?t.label.slice(5):''
  const system=['transfer','startup'].includes(chain)
  const action=builtin?btn(system?'tool':'builtinChain',system?(chain==='transfer'?'移动文件夹':'开机自启'):'打开工具','outline',chain):''
  const save=builtin&&!system&&t.files?.length===1&&t.answer.startsWith('已运行')?btn('saveChatTool','另存完整结果','outline',t.num):''
  const choices=match&&!builtin?t.label.slice(5).split(',').map(id=>state.plugins.find(p=>p.id===id&&state.sources[id]?.enabled)).filter(Boolean):[]
  const launch=toolId&&state.sources[toolId]?.enabled&&state.plugins.some(p=>p.id===toolId)?btn('tool','立即使用','link',toolId):''
  const versions=versionControls(t),sent=messageTime(t.sentAt,'发送')
  const model=match?'拾光本机':t.provider?JSON.parse(t.provider)[2]:'拾光助手'
  const op=(a,g,l)=>actionIcon(a,g,l,t.num)
  return `<article class="exchange" data-turn="${t.num}">
    <div class="ask">
      <div class="question"><div class="question-content"><div class="formatted"></div>${fileActions(t)}</div></div>
      <div class="turn-actions"><div class="message-tools">${op('copyQuestion','copy','复制问题')+op('editTurn','pencil','编辑并生成新版本')}</div>${versions}${sent}</div>
    </div>
    <div class="response">
      <div class="assistant-label">${icon('sparkles')}<span class="clip">${esc(model)}${label?' · '+esc(label):''}</span>${t.excluded?'<small>已排除上下文</small>':''}</div>
      <div class="answer formatted"></div>
      ${match?'<div class="tool-choices">'+save+action+choices.map(p=>btn('tool',esc(p.name)+' ↗','secondary',p.id)).join('')+btn('nav','打开工具箱','link','tools')+'</div>':''}
      <div class="turn-actions"><div class="message-tools">
        ${op('copyReply','copy','复制回答')+op('retryTurn','refresh-cw','换模型或重新生成')+op('forkTurn','git-fork','从此处分支到新对话')+op('excludeTurn',t.excluded?'eye':'eye-off',t.excluded?'恢复上下文':'从上下文排除此轮')}
      ${replyTiming(t)}${launch}${label==='工具箱'?btn('nav','打开工具箱','link','tools'):''}</div>${messageTime(t.created,'回复完成')}</div>
    </div></article>`
}
function threadRows(threads,current){
  return threads.map(t=>`<div class="thread-row ${t.id===current?'selected':''}">
    <button data-do="selectThread" draggable="true" title="${esc(t.title)} · 拖动排序或按 Alt + ↑ / ↓ · 拖入输入框引用" data-val="${t.id}">
      ${icon(t.pinned?'pin':'message-square')}<span class="clip">${esc(t.title)}</span>${pendingChats(t.id).some(item=>!item.when)?'<small>队列 '+pendingChats(t.id).filter(item=>!item.when).length+'</small>':unsavedDrafts.has(t.id)?'<small>未保存</small>':t.hasDraft?'<small>草稿</small>':''}${chatSignals(t.id)}
    </button>${actionIcon('extraCopyThread','link','复制会话链接',t.id,'thread-copy')}${actionIcon('pinThread',t.pinned?'pin-off':'pin',t.pinned?'取消置顶':'置顶对话',t.id,'pin')}
  </div>`).join('')||'<div class="empty">暂无对话</div>'
}
function chatEditor(current,waiting){
  return `<div id="commands" hidden></div>
    <div id="formatBar" hidden>${formatOptions.map(([k,g,l])=>actionIcon('format',g,l,k)).join('')}${grow}${btn('mdPreview','预览','tiny')}</div>
    <div id="editorPanes">
      <textarea id="chatInput" spellcheck="false" data-thread="${esc(current)}" maxlength="12000" rows="3" placeholder="输入消息，或输入 / 查看命令" ${waiting?'disabled':''}></textarea>
      <div id="mdPreview" class="formatted" hidden></div>
    </div>`
}
// On hybrid Windows devices touch can be available even when hover is supported.
document.addEventListener('pointerdown',e=>{
  const selected=['touch','pen'].includes(e.pointerType)?e.target.closest('.messages .ask,.exchange .response'):null
  document.querySelector('.messages .touch-tools')?.classList.remove('touch-tools')
  selected?.classList.add('touch-tools')
})
// A reply can finish mid-keystroke. Preserve the live editor, IME composition and selection.
function refreshConversation(){
  const input=$('#chatInput')
  if(!input||input.disabled||composerBusy()||input.dataset.thread!==threadId||$('#chatTarget').value!==chatTarget||
     input.value!==(draftsByThread.get(threadId)||''))return false
  const template=document.createElement('template')
  template.innerHTML=chatView()
  for(const selector of ['.chat-head','.threads','.conversation-bar','.messages','#chatQueue','.send-group']){
    $(selector).replaceWith(template.content.querySelector(selector))
  }
  drawDraftLabel(threadId)
  return true
}
function mountChat(preserve){
  const input=$('#chatInput'),id=workspace.active?.id||''
  if(!preserve){
    input.value=draftsByThread.get(id)||''
    installChatUndo(input,id)
  }
  const turns=new Map(workspace.turns.map(t=>[String(t.num),t]))
  for(const row of document.querySelectorAll('.exchange')){
    const t=turns.get(row.dataset.turn)
    paintMarkdown(row.querySelector('.question .formatted'),t.question)
    paintMarkdown(row.querySelector('.answer'),t.answer)
    replaceThreadLinks(row)
  }
  updateEditor()
  draw()
  syncChatScroll()
  showChatFiles()
  if(jumpTo){
    document.querySelector('[data-turn="'+jumpTo+'"]')?.scrollIntoView({block:'start'})
    jumpTo=0
  }
}
function updateEditor(){
  const input=$('#chatInput')
  if(!input)return
  const bar=$('#formatBar'),preview=$('#mdPreview')
  bar.hidden=!mdOpen
  input.rows=mdOpen?6:3
  preview.hidden=!mdOpen||!previewOpen
  $('#editorPanes').classList.toggle('split',!preview.hidden)
  $('[data-do=toggleMD]').classList.toggle('chosen',mdOpen)
  $('[data-do=mdPreview]').classList.toggle('chosen',previewOpen)
  if(!preview.hidden){
    if(input.value)paintMarkdown(preview,input.value)
    else preview.textContent='Markdown 实时预览'
    draw()
  }
}
const chatShortcuts=[
  ['回顾','按时间和来源回顾自己的活动','calendar-days','localRecap'],
  ['整理','预览、分类或恢复本机文件','folder-open','localShelf'],
  ['移除','选择文件并移到可恢复区','trash-2','localRemove'],
  ['资料','查询本机文本资料','book-open','library'],
  ['goal','创建持续目标','target','extraGoal'],
  ['docker','临时运行 Python','box','extraDocker'],
  ['md','切换 Markdown 编辑','square-pen','toggleMD'],
  ['model','选择或配置模型','sliders-horizontal','modelSettings'],
  ['context','查看上下文范围','layers','showContext'],
  ['attach','添加文件、图片、音频或视频','paperclip','attach'],
  ['today','回顾今天的工作','calendar-days','suggest','today'],
  ['plan','拆解任务','list-checks','suggest','plan'],
  ['tool','描述一个新工具','wrench','suggest','tool'],
  ['new','新建对话','plus','newChat']
]
function showCommands(value){
  const box=$('#commands')
  if(!box)return
  commandList=/^\/[\w\u4e00-\u9fff]*$/.test(value)?chatShortcuts.filter(([key,label])=>key.startsWith(value.slice(1).toLowerCase())||label.includes(value.slice(1))):[]
  box.hidden=!commandList.length
  commandIndex=0
  box.innerHTML=commandList.map(([key,label,glyph],i)=>btn('chatCommand',icon(glyph)+'<b>/'+key+'</b>'+label,i?'':'chosen',key)).join('')
  if(!box.hidden)draw()
}
async function runCommand(key){
  const entry=commandList.find(row=>row[0]===key)
  if(!entry||composerBusy())return
  if(activeChat()&&!['toggleMD','attach','suggest'].includes(entry[3]))return notify('请先等待当前回复完成')
  const input=$('#chatInput')
  if(entry[3]==='suggest')input.select()
  else changeChatText(input,()=>{input.value=''})
  await act(entry[3],entry[4])
}
function chatKeys(e){
  if(e.target.id!=='chatInput'||e.isComposing||e.keyCode===229)return
  const box=$('#commands')
  if(!box.hidden&&['ArrowDown','ArrowUp','Escape','Enter','Tab'].includes(e.key)&&!e.shiftKey){
    e.preventDefault()
    if(e.key==='Escape'){box.hidden=true;return}
    if(e.key==='Enter'||e.key==='Tab')return runCommand(commandList[commandIndex][0]).catch(fail)
    commandIndex=(commandIndex+commandList.length+(e.key==='ArrowUp'?-1:1))%commandList.length
    Array.from(box.children).forEach((b,i)=>b.classList.toggle('chosen',i===commandIndex))
    box.children[commandIndex].scrollIntoView({block:'nearest'})
    return
  }
  if(e.ctrlKey&&e.shiftKey&&e.code==='KeyM'){e.preventDefault();return act('toggleMD').catch(fail)}
  const format=({KeyB:'bold',KeyI:'italic',KeyE:'inline',KeyK:'link'})[e.code]
  if(mdOpen&&e.ctrlKey&&format){e.preventDefault();e.stopImmediatePropagation();return insertFormat(format)}
  if(e.key==='Enter'&&!e.shiftKey&&(!mdOpen||e.ctrlKey)){
    e.preventDefault()
    if(!e.repeat)sendChat().catch(fail)
  }
}
document.addEventListener('keydown',chatKeys)

async function contextPanel(){
  if(engine.mode==='rules')return modelSettings()
  const id=threadId,question=$('#chatInput').value
  const preview=await call('chatPreview',{id,question,provider:providerId(),target:chatTarget})
  if(view!=='chat'||id!==threadId)return
  const {included,used,budget,limit,truncated,fresh}=preview
  const summary=fresh?'本次将单独处理历史、工具或引用资料，不带入之前的问答。':
    '只带入同一服务的最近 '+limit+' 轮，切换服务后上下文会中断。附件、工具与系统提示另计。'
  dialog('本次上下文',`<div class="context-info">
    <div class="flex"><b>${included.length} 轮问答</b>${grow}${used.toLocaleString()} / ${budget.toLocaleString()} 字符</div>
    <progress value="${used}" max="${budget}"></progress><p class="sub">${summary}${truncated?' 超长问答已截取。':''}</p>
    ${preview.notes?'<details class="context-memory"><summary>将引用 '+preview.notes.length+' 字个人记忆 · 自动整理，点击核对</summary>'+esc(preview.notes)+'<p class="sub">只用于本地模型。发送「忘记所有记忆」可清空自动记忆并停用旧版记忆。</p></details>':''}
    ${workspace.turns.map((t,i)=>`<div class="context-row"><small>${i+1}</small><span class="grow clip">${esc(t.question)}</span><small>${t.excluded?'已排除':included.includes(t.num)?'将带入':'未带入'}</small>${btn('excludeTurn',t.excluded?'恢复':'排除','link',t.num)}</div>`).reverse().join('')}
  </div>`,btn('dismiss','完成','primary'))
}
function revisionDialog(turn,edit,selected=turn.provider){
  if(!profilesCache.length)return modelSettings()
  dialog(edit?'编辑并重新发送':'重新生成回答',`<div class="revision">
    <label>本次模型<select id="revisionModel">${modelOptions()}</select></label>
    <label>问题<textarea rows="5" maxlength="12000" id="revisionText" spellcheck="false" ${edit?'':'readonly'}>${esc(turn.question)}</textarea></label>
    <p class="sub">本次选择不改变默认模型。只发送本轮文字和同一服务下的前文。${turn.files.length?'原附件不随新版本发送。':''}不会重新调用工具或读取历史。成功后保留原对话，可用消息旁的箭头切换版本。</p>
  </div>`,btn('dismiss','取消','outline')+btn('sendRevision',edit?'发送新版本':'重新生成','primary',turn.num))
  if(profilesCache.some(c=>modelKey(c)===selected))$('#revisionModel').value=selected
  if(edit)$('#revisionText').focus()
}
async function chatAction(a,v){
  const current=threadId
  const row=workspace.turns?.find(t=>String(t.num)===v)
  if(a==='copyQuestion')return act('copy',row.question)
  if(a==='copyCode')return
  if(a==='retryDraft')return activeChat()?notify('请先等待回复完成'):saveChatDraft(current,$('#chatInput').value)
  if(!['chatCommand','format','toggleMD','mdPreview','showContext','pinThread','forkTurn','chatVersion','excludeTurn','editTurn','retryTurn','sendRevision'].includes(a))return featureAction(a,v)
  if(composerBusy()||(activeChat()&&!['toggleMD','mdPreview','format','chatCommand'].includes(a))||voiceSession)return notify('请先完成当前输入或回复')
  if(pendingChats().length&&['editTurn','retryTurn','sendRevision'].includes(a))return notify('请先处理排队消息')
  switch(a){
    case 'chatCommand':return runCommand(v)
    case 'format':return insertFormat(v)
    case 'toggleMD':case 'mdPreview':
      if(a==='toggleMD')mdOpen=!mdOpen
      else previewOpen=!previewOpen
      updateEditor();$('#chatInput').focus();return
    case 'showContext':return contextPanel()
    case 'pinThread':await call('chatPin',{id:v});break
    case 'forkTurn':{
      const child=await call('chatFork',{id:current,num:row.num})
      if(view!=='chat'||current!==threadId)return
      remember();threadId=child;chatSearch='';chatTarget='auto'
      await render();notify('已创建独立分支，原对话保留');return
    }
    case 'chatVersion':{
      const target=workspace.turns.flatMap(t=>t.versions||[]).find(s=>s.id===v)
      if(!target)return
      remember();threadId=v;chatSearch='';chatTarget='auto';jumpTo=target.num
      return render()
    }
    case 'excludeTurn':{
      const panel=modal.open
      await call('chatExclude',{id:current,num:row.num})
      if(view!=='chat'||current!==threadId)return
      jumpTo=row.num
      await render()
      if(panel&&modal.open)return contextPanel()
      return
    }
    case 'editTurn':case 'retryTurn':return revisionDialog(row,a==='editTurn')
    case 'sendRevision':{
      const question=$('#revisionText').value.trim(),profile=$('#revisionModel').value
      if(!question)return notify('请输入问题')
      if(!profile)return notify('请选择模型')
      const edit=!$('#revisionText').readOnly
      modal.close()
      return sendChat({before:row.num,question,profile,edit})
    }
  }
  if(view==='chat')await render()
}
