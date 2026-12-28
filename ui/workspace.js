'use strict'
let settingsTab='general',threadId='',workspace={},moving=false,chatSearch=''
const draftsByThread=new Map()
const accents={orange:['橙','#e85a27'],blue:['蓝','#3377df'],green:['绿','#16806c'],violet:['紫','#815ad6']}
const darkQuery=matchMedia('(prefers-color-scheme: dark)')
function applyTheme(theme){
  const root=document.documentElement
  root.dataset.palette=theme.mode==='system'?(darkQuery.matches?'dark':'light'):theme.mode
  root.style.setProperty('--orange',accents[theme.accent]?.[1]||accents.orange[1])
}
darkQuery.addEventListener('change',()=>{if(state)applyTheme(state.theme)})
let titleRevision=0
async function currentThreads(){
  let revision,threads
  do{
    revision=titleRevision
    threads=await call('chatList')
  }while(revision!==titleRevision)
  return threads
}
async function workspaceData(id){
  if(id==='settings')return call('storage')
  if(id==='center')return call('jobs')
  const selected=threadId,revision=titleRevision
  const threads=await call('chatList')
  const active=threads.find(t=>t.id===selected)
  const key=active?.id||''
  if(!draftsByThread.has(key)){
    const saved=await call('chatDraftRead',{id:key})
    if(!draftsByThread.has(key))draftsByThread.set(key,saved)
  }
  const result={threads,active,intentModel:await call('intentRead'),turns:active?await call('chatRead',{id:selected}):[]}
  if(revision!==titleRevision){
    result.threads=await currentThreads()
    result.active=result.threads.find(t=>t.id===selected)
  }
  return result
}
function item(title,detail,control){
  return '<div class="setting-row"><div class="grow"><h3>'+title+'</h3><p class="sub">'+detail+'</p></div>'+control+'</div>'
}
function settingsView(){
  const theme=state.theme
  const tabs=[['general','外观与模型'],['profile','账户'],['disk','存储']]
  const head=heading('设置',btn('checkUpdate',icon('refresh-cw')+'检查更新','outline')+btn('nav',icon('history')+'更新日志 · v'+releases[0].version,'outline','releases'))+
    '<div class="settings-tabs">'+tabs.map(([id,t])=>btn('tab',t,id===settingsTab?'chosen':'',id)).join('')+'</div>'
  if(settingsTab==='profile'){
    return head+'<section class="card settings-card">'+cardTitle('本机账户')+
    item(esc(sessionInfo.name||'未设置登录'),sessionInfo.name?'当前账户 · '+(sessionInfo.owner?'主账户':'独立工作区'):'创建首个账户后，保留现有的记录与插件。',btn('account',sessionInfo.name?'管理账户':'创建账户','outline'))+
    (sessionInfo.name?item('用户名与密码','修改后需重新绑定指纹和快捷登录，账户数据保留。',btn('editProfile',icon('pencil')+'修改','outline'))+item('恢复码',sessionInfo.recovery?'已设置 · 重新生成将使旧码失效':'尚未设置。忘记密码后，只有恢复码能找回加密数据。',btn('recoveryDialog',sessionInfo.recovery?'重新生成':'生成恢复码','outline'))+rememberSetting()+fingerprintSetting()+item('切换账户','验证目标账户密码后打开独立工作区。',btn('switchUser','切换账户','outline'))+item('退出登录','回到登录页，隐藏当前工作区。',btn('logout','退出登录','outline danger')):'')+'</section>'
  }
  if(settingsTab==='disk'){
    const {root,used,quotas,limits}=workspace
    return head+`<section class="card settings-card">${cardTitle('数据目录')}
    <div class="folder-path">${icon('folder-open')}<span>${esc(root)}</span></div>
    ${item('磁盘空间','扫描文件夹或打开 WinDirStat 快照，逐层查看空间分布。','<button type="button" class="outline" data-disk-open>磁盘分析</button>')}
    ${item('更换存储路径',sessionInfo.owner?'将所有账户的数据库与附件复制到新位置，校验后切换。旧目录保留为备份。':'仅主账户可更改全局存储路径。',sessionInfo.owner?btn('moveData','选择目录','outline'):'')}
    </section><section class="card settings-card">${cardTitle('附件用量','<span class="sub">全部账户共享</span>')}
    ${['files','videos'].map((group,i)=>`<div class="usage"><div class="flex">${icon(i?'film':'files')}<b>${i?'视频':'文件与图片'}</b>${grow}<span>${sizeText(used[group])} / ${sizeText(quotas[group])}</span></div>
    <progress value="${used[group]}" max="${quotas[group]}"></progress><p class="sub">每个${i?'视频':'文件或图片'}最多 ${sizeText(limits[group])}</p></div>`).join('')}
    <p class="sub">删除随手记或对话会释放关联的附件用量。独立备份和另存文件不计入此处。</p>${thresholdRow()}</section>`
  }
  return head+`<section class="card settings-card">${cardTitle('外观')}
    <div class="themes">${[['light','浅色','sun'],['dark','深色','moon'],['system','跟随系统','monitor']].map(([id,t,i])=>btn('theme',`<span class="mock ${id}"><i></i><b></b><em></em></span><span class="flex">${icon(i)}${t}${grow}${theme.mode===id?icon('check-circle-2'):''}</span>`,'theme '+(theme.mode===id?'picked':''),id)).join('')}</div>
    ${item('主题色','应用于按钮、导航与选中项。','<div class="flex swatches">'+Object.entries(accents).map(([id,[name,c]])=>`<button title="${name}色" aria-label="${name}色" data-do="accent" data-val="${id}" style="background:${c}" class="${theme.accent===id?'picked':''}">${theme.accent===id?icon('check'):''}</button>`).join('')+'</div>')}
    ${item('自动检查更新','启动后及每 6 小时检查一次，离线时顺延至恢复联网。安装前需确认。',`<button role="switch" aria-checked="${autoUpdates}" aria-label="自动检查更新" data-do="toggleUpdates" class="alert-switch"><span></span></button>`)}
    <p class="sub" id="updateStatus">${esc(updateStatus)}</p>
    ${item('每日提醒',state.dailyReminder?'每天 '+esc(state.dailyReminder.time)+' 在拾光内提醒。':'设置每天的提醒时间和内容，默认关闭。',btn('dailyReminder',icon('bell')+(state.dailyReminder?'编辑提醒':'设置提醒'),'outline'))}
    ${item('Windows 回复通知','离开对话后提醒你查看新回复或到期消息。弹窗不显示消息正文。',`<button role="switch" aria-checked="${state.desktopAlerts}" aria-label="Windows 回复通知" data-do="toggleAlerts" class="alert-switch"><span></span></button>`)}
    </section><section class="card settings-card">${cardTitle('语言模型','<div class="flex">'+btn('modelSettings',icon('settings-2')+'模型设置','outline')+btn('addApi',icon('plus')+'添加 API 模型','primary')+'</div>')}
    <div class="model-focus flex">${badge('','cpu','#4574ac')}<div><small>当前使用 · ${engineNames[engine.mode]}</small><h3>${esc(engine.model||'本机规则')}</h3><p class="sub">${engine.mode==='rules'?'仅在本机整理历史摘要，AI 对话需选择模型':'用于 AI 对话与历史总结'}</p></div></div>
    ${profilesCache.length?'<h3 class="models-label">已保存的模型 · '+profilesCache.length+'</h3>'+profilesPanel():''}</section>`
}
function profileEditor(){
  dialog('修改用户名与密码',`<form id="profileForm">
    <label>用户名<input name="name" required maxlength="24" value="${esc(sessionInfo.name)}" autocomplete="username"></label>
    <label>当前密码<input type="password" name="password" required maxlength="128" autocomplete="current-password"></label>
    <label>新密码<input type="password" name="newPassword" placeholder="仅改名时留空，密码至少 12 位" maxlength="128" autocomplete="new-password"></label>
    ${strengthBar()}<label>确认新密码<input type="password" name="repeat" maxlength="128" autocomplete="new-password"></label>
    <button class="primary" type="submit">保存修改</button></form>`)
  modal.classList.add('compact')
}
document.addEventListener('submit',async e=>{
  if(e.target.id!=='profileForm')return
  e.preventDefault()
  const form=e.target,fields=Object.fromEntries(new FormData(form))
  if(fields.newPassword!==fields.repeat)return notify('两次输入的新密码不同')
  if(switching)return
  switching=true
  form.querySelector('button[type=submit]').disabled=true
  try{
    sessionInfo=await call('updateProfile',fields)
    accountButton()
    await render();modal.close();notify('账户已更新')
  }catch(e){fail(e)}
  finally{switching=false;form.querySelector('button[type=submit]').disabled=false}
})
window.daylog.onProgress(p=>{
  const progress=$('#moveProgress')
  if(progress){progress.max=p.total||1;progress.value=p.done;$('#moveStatus').textContent=sizeText(p.done)+' / '+sizeText(p.total)}
})
async function changeLocation(){
  if(moving)return
  moving=true
  dialog('迁移数据','<p id="moveStatus">选择目录并确认后开始复制，请勿关闭应用。</p><progress id="moveProgress"></progress>')
  modal.querySelector('[data-do=dismiss]').hidden=true
  try{
    const done=await call('relocate')
    modal.close()
    if(done){await render();notify('已切换到新目录，旧目录保留为备份')}
  }catch(e){modal.close();fail(e)}
  finally{moving=false}
}
document.addEventListener('cancel',e=>{if(moving)e.preventDefault()},true)
function releaseView(){
  return heading('更新日志',btn('checkUpdate',icon('refresh-cw')+'检查更新','primary')+btn('nav',icon('settings-2')+'设置','outline','settings'))+
    '<p class="sub" id="updateStatus">'+esc(updateStatus)+'</p><div class="timeline">'+releases.map((r,i)=>`<section class="release card">
    <div class="flex"><span class="version">v${r.version}</span>${i===0?'<span class="latest">当前版本</span>':''}</div>
    <h2>${esc(r.title)}</h2>${[['features','新增功能','plus-circle'],['fixes','问题修复','check-circle-2']].map(([key,t,ic])=>'<h3 class="flex">'+icon(ic)+t+'</h3><ul>'+r[key].map(v=>'<li>'+esc(v)+'</li>').join('')+'</ul>').join('')}</section>`).join('')+'</div>'
}
function providerId(){return JSON.stringify([engine.mode,engine.base,engine.model])}
function processingLabel(job){
  if(job.preview?.cloud)return job.decision==='approve'?'正在请求模型':'等待你确认'
  return job.preview?'拾光本机 · 用户工具':job.partial?'正在回复':'正在准备回复'
}
function chatApprovalMarkup(job){
  const p=job.preview
  if(!p)return ''
  if(p.cloud){
    if(job.decision)return '<span role="status" class="sub">'+(job.decision==='approve'?'已允许本次发送':'正在取消…')+'</span>'
    const names=(job.stored||job.files).map(file=>file.name)
    return `<section class="copy-preview cloud-preview" role="group" aria-label="确认发送资料">
      <div class="copy-heading">${icon('cloud-upload')}<strong>${esc(p.message)}</strong></div>
      <dl><dt>模型</dt><dd>${esc(p.model)}</dd><dt>发送至</dt><dd>${esc(p.base)}</dd>
        ${names.length?'<dt>附件</dt><dd class="approval-files">'+esc(names.join('、'))+'</dd>':''}
        <dt>随问题发送</dt><dd>${esc(p.scope)}</dd></dl>
      ${p.excerpt?'<details><summary>查看参考资料节选</summary><div class="approval-detail">'+esc(p.excerpt)+'</div></details>':''}
      <div class="copy-footer"><span>仅本次有效</span><div>${btn('declineCloud','取消','outline',p.key)}${btn('approveCloud','允许并发送','primary',p.key)}</div></div>
    </section>`
  }
  const bytes=p.bytes.toLocaleString('zh-CN')+' 字节'
  const files=p.tree?'<details><summary>'+p.count+' 个文件 · '+bytes+'</summary>'+
    p.examples.map(name=>'<div>'+esc(name)+'</div>').join('')+
    (p.count>p.examples.length?'<div>仅展示前 '+p.examples.length+' 项</div>':'')+'</details>':''
  return `<section class="copy-preview" aria-label="确认复制">
    <div class="copy-heading">${icon('files')}<strong>要复制这个${p.tree?'文件夹':'文件'}吗？</strong>${p.tree?'':'<span>'+bytes+'</span>'}</div>
    <dl><dt>从</dt><dd>${esc(p.from)}</dd><dt>到</dt><dd>${esc(p.to)}</dd></dl>
    ${files}
    <div class="copy-footer"><span>保留原件，遇到同名项会停止。</span>
      ${job.decision?'<span role="status">'+(job.decision==='approve'?'正在复制…':'正在取消…')+'</span>':
        '<div>'+btn('declineCopy','取消','outline',p.key)+btn('approveCopy','确认复制','primary',p.key)+'</div>'}
    </div>
  </section>`
}
function paintChatApproval(job){
  if(view!=='chat'||job!==activeChat()||$('#chatInput')?.dataset.thread!==job.id)return
  const out=$('#streamText')
  if(!out)return
  const box=$('.messages'),stick=box.scrollHeight-box.scrollTop-box.clientHeight<80
  $('#processing').textContent=processingLabel(job)
  out.innerHTML=chatApprovalMarkup(job)
  draw()
  if(stick)box.scrollTop=box.scrollHeight
}
async function decideChatApproval(key,approved){
  const job=activeChat()
  if(!job||job.cancelled||job.decision||job.preview?.key!==key)return
  job.decision=approved?'approve':'decline'
  paintSignals()
  paintChatApproval(job)
  try{await call('decideApproval',{key,token:job.token,approved})}
  catch(e){
    if(job.preview?.key!==key)return
    job.decision=null
    paintSignals()
    paintChatApproval(job)
    throw e
  }
}
function chatView(){
  const {threads,active,turns}=workspace
  const current=active?.id||''
  const waiting=activeChat()?.id===current
  const ready=engine.mode!=='rules'
  return `<div class="chat-head">${heading('AI 对话',ready||profilesCache.length?modelChooser():'<span class="model-off">'+icon('unplug')+'未连接模型</span>')}</div>
  <div class="chat-layout">
    <div class="threads card">
      ${btn('newChat',newChatLabel(),'outline')}
      <input type="search" id="threadSearch" placeholder="搜索对话" value="${esc(chatSearch)}">
      <div class="thread-list">${threadRows(threads,current)}</div><p class="sub no-threads" hidden>没有匹配的对话</p>
    </div>
    <div class="splitter" data-panel="threads" aria-valuemin="164" aria-valuemax="420" aria-valuenow="${panelSizes.threads||Math.round(Math.max(165,Math.min(258,innerWidth*.17)))}" role="separator" aria-label="会话栏宽度" aria-orientation="vertical" tabindex="0" title="拖动调整宽度，双击恢复"></div>
    <section class="conversation card">
    <div class="conversation-bar flex"><h3 class="grow clip">${esc(active?.title||'新对话')}</h3>${active?actionIcon('extraCopyThread','link','复制会话链接',current):''}${btn('library',icon('book-open')+'资料问答','tiny')}${btn('showContext',icon('layers')+'上下文','tiny')}${active?actionIcon('renameChat','pencil','重命名对话')+actionIcon('deleteChat','trash-2','删除对话'):''}</div>
    <div class="messages">${(waiting&&activeChat().before?turns.filter(t=>t.num<activeChat().before):turns).map(turnMarkup).join('')}
    ${waiting?'<div class="ask"><div class="question">'+esc(activeChat().question)+'</div><div class="turn-actions pending-time">'+messageTime(activeChat().sentAt,'发送')+'</div></div><div class="response"><div class="assistant-label">'+icon('sparkles')+' <span id="processing">'+processingLabel(activeChat())+'</span></div><div id="streamText" class="answer">'+(chatApprovalMarkup(activeChat())||esc(activeChat().partial))+'</div></div>':''}
    ${!waiting&&!turns.length?`<div class="chat-empty"><span class="spark">${icon('sparkles')}</span><h2>今天想聊点什么？</h2><p>${ready?'可问「toolkit.txt 里有什么？」或拖入文件、文件夹、链接和会话。':'试试直接问「toolkit.txt 里有什么？」或用 /资料 查找本机内容。'}</p>
    <div class="flex">${ready?btn('suggest','今天做了什么？','outline','today')+btn('suggest','拆解任务','outline','plan')+btn('suggest','添加工具','outline','tool'):''}</div></div>`:''}
    </div>
    <div id="chatQueue" aria-label="消息队列">${queueMarkup(current)}</div>
    <div class="composer">
      ${differentHost(active,turns)?'<p class="message">服务地址已更换，本次不会转发原服务的上下文。</p>':''}
      <div id="threadLinks"></div><div id="chatFiles"></div>
      ${chatEditor(current,composerBusy())}
      ${chatControls()}
      <p class="sub attachment-help"><span>每条最多 9 个附件 · 排队附件加密保存，草稿附件仅本次保留</span><button id="draftStatus" data-do="retryDraft" ${!activeChat()&&unsavedDrafts.has(current)?'':'disabled'}>${draftLabel(current)}</button></p>
    </div></section>
  </div>`
}
function filterThreads(){
  const rows=document.querySelectorAll('.thread-row')
  for(const b of rows)b.hidden=!b.querySelector('.clip').textContent.toLowerCase().includes(chatSearch.trim().toLowerCase())
  $('.no-threads').hidden=!rows.length||!!$('.thread-row:not([hidden])')
}
function syncChatScroll(){
  const box=$('.messages')
  if(box)box.scrollTop=box.scrollHeight
  filterThreads()
}
window.daylog.onDelta(({token,text,titleChanged,title,copyPreview,cloudPreview,inlineApproval:prompt})=>{
  if(prompt)return inlineApproval(prompt)
  if(titleChanged){
    titleRevision++
    if(view!=='chat')return
    const thread=workspace.threads?.find(t=>t.id===titleChanged)
    if(thread)thread.title=title
    if(workspace.active?.id===titleChanged){
      workspace.active.title=title
      const heading=$('.conversation-bar h3')
      if(heading)heading.textContent=title
    }
    const row=$('.thread-row [data-val="'+titleChanged+'"][data-do=selectThread]')
    if(row){
      row.title=title
      row.querySelector('.clip').textContent=title
      filterThreads()
    }
    return
  }
  const job=[...chatJobs.values()].find(r=>r.token===token)
  if(!job)return
  if(copyPreview||cloudPreview){
    job.preview=cloudPreview?{...cloudPreview,cloud:true}:copyPreview
    job.decision=null
    paintSignals()
    paintChatApproval(job)
    return
  }
  job.partial+=text
  if(job.preview){
    job.preview=null
    paintSignals()
    paintChatApproval(job)
  }
  if(job.id!==threadId||view!=='chat'||$('#chatInput')?.dataset.thread!==job.id)return
  const out=$('#streamText')
  if(!out)return
  const box=$('.messages'),stick=box.scrollHeight-box.scrollTop-box.clientHeight<80
  out.append(document.createTextNode(text))
  if(stick)box.scrollTop=box.scrollHeight
})
document.addEventListener('input',e=>{
  if(e.target.id==='threadSearch'){chatSearch=e.target.value;filterThreads()}
  if(e.target.id==='chatInput'&&e.target.dataset.thread===threadId&&view==='chat'&&!composerBusy()){
    saveChatDraft(threadId,e.target.value)
    showCommands(e.target.value)
    paintLocalAction()
    clearTimeout(previewTimer)
    if(mdOpen)previewTimer=setTimeout(updateEditor,110)
  }
})
let availableUpdate,updateStatus='尚未检查',canCheck=false,autoUpdates=true
try{autoUpdates=localStorage.getItem('daylog.autoUpdates')!=='false'}catch{}
function setUpdateStatus(text){
  updateStatus=text
  if($('#updateStatus'))$('#updateStatus').textContent=text
}
const updateSchedule=createUpdateSchedule({
  enabled:()=>canCheck&&autoUpdates,
  ready:()=>!saving&&!moving,
  waiting:auto=>{
    setUpdateStatus(auto?'当前离线，联网后自动检查':'当前离线，请联网后重试')
  },
  async check(manual){
    setUpdateStatus('正在检查 GitHub 更新…')
    try{
      const release=await call(manual?'checkUpdate':'autoCheckUpdate')
      if(manual){
        if(modal.open&&modal.querySelector('[data-do=checkUpdate]'))modal.close()
        if(!modal.open)showUpdate(release)
      }
      return true
    }catch(e){
      setUpdateStatus(autoUpdates?'检查失败，稍后自动重试':'检查失败，请稍后重试')
      if(manual)notify(e.message)
      return false
    }
  }
})
window.daylog.onUpdate(status=>{
  if(status.wake){DailyReminder.refresh();return updateSchedule.wake()}
  if(status.installed){
    canCheck=true
    updateSchedule.start(3500)
  }
  if('offer' in status&&$('#upgrade')){
    availableUpdate=status.offer
    updateStatus=status.checkFailed?'未获取到 GitHub 最新版本':status.checkedAt?'上次检查 GitHub · '+new Date(status.checkedAt).toLocaleString():autoUpdates?'尚未检查':'已关闭自动检查'
    if($('#updateStatus'))$('#updateStatus').textContent=updateStatus
    $('#upgrade').innerHTML=availableUpdate?btn('showUpdate',icon('download')+'新版 v'+esc(availableUpdate.version)):''
    draw()
  }
  if(status.percent===100)modal.querySelector('[data-do=cancelUpdate]')?.remove()
  if('percent' in status&&$('#updateProgress'))
    $('#updateProgress').textContent=status.percent===100?'正在校验安装包…':'正在下载更新 · '+status.percent+'%'
})
function showUpdate(release){
  if(!release)return notify('已是最新版本 · v'+releases[0].version)
  if(!sessionInfo?.name)return notify('请登录后点击新版按钮，更新并重启拾光')
  const choices=release.patchBytes?
    '<label class="update-choice"><input type="checkbox" id="lightUpdate" checked><span>轻量更新 · '+sizeText(release.patchBytes)+'<small>复用本机组件，取消勾选可完整安装（'+sizeText(release.bytes)+'）</small></span></label>':''
  dialog('有可用更新','<div class="impact-name">'+icon('package')+'<div><b>拾光 Daylog · v'+esc(release.version)+'</b><p class="sub">'+esc(release.source)+' · 清单签名已验证'+(choices?'':' · 完整安装 '+sizeText(release.bytes))+'</p></div></div>'+
    choices+'<label class="update-choice"><input type="checkbox" id="resumeUpdate" checked><span>重启后回到当前页面<small>恢复当前账户，已开启的自动登录将续期</small></span></label><p class="sub">请先保存草稿。浏览器历史需重新手动同步。</p>',
    btn('dismiss','稍后','outline')+btn('installUpdate','更新并重启','primary',release.version))
}
async function workspaceAction(a,v){
  switch(a){
    case 'fingerprintLogin':return switchAccount('fingerprintLogin',{name:v})
    case 'bindFinger':return fingerprintDialog()
    case 'removeFingerprint':sessionInfo=await call(a);break
    case 'cancelUpdate':return call('cancelUpdate')
    case 'showUpdate':return showUpdate(availableUpdate)
    case 'toggleUpdates':{
      localStorage.setItem('daylog.autoUpdates',String(!autoUpdates))
      autoUpdates=!autoUpdates
      $('[data-do=toggleUpdates]').setAttribute('aria-checked',String(autoUpdates))
      setUpdateStatus(autoUpdates?'尚未检查':'已关闭自动检查，可随时手动检查')
      updateSchedule.start()
      return
    }
    case 'checkUpdate':{
      if(!navigator.onLine)notify(autoUpdates?'当前离线，联网后自动检查':'当前离线，请联网后重试')
      return updateSchedule.manual()
    }
    case 'installUpdate':{
      if(queueBusy())return notify('请先等待队列保存完成或处理保存失败的消息')
      if(chatJobs.size||modelJob||moving||saving||voiceSession)return notify('请先完成正在进行的操作')
      if(jobDraft.trim()||submitting||identifying)return notify('请先处理任务中心的草稿')
      if(unsavedDrafts.size){
        const id=unsavedDrafts.values().next().value
        const failed=id?(await call('chatList')).find(t=>t.id===id)?.title:'新对话'
        return notify('请在 AI 对话「'+(failed||'未保存')+'」中重试保存文字草稿')
      }
      if(draftWrites.size||[...chatFiles.values()].some(f=>f.length))return notify('请先等待文字草稿保存并处理待发送的附件')
      const options={version:v,position:position(),resume:!!$('#resumeUpdate')?.checked,light:!!$('#lightUpdate')?.checked}
      const block=e=>e.preventDefault()
      modal.addEventListener('cancel',block)
      saving=true
      dialog('正在更新拾光','<p id="updateProgress" role="status">正在准备安装包…</p><p class="sub">安装完成后将自动重启。</p>',btn('cancelUpdate','取消下载','outline'))
      modal.querySelector('button').remove()
      try{await call('installUpdate',options)}
      catch(e){
        dialog('未完成更新','<p>'+esc(e.message)+'</p>',btn('checkUpdate','重新检查','primary'))
      }finally{saving=false;modal.removeEventListener('cancel',block)}
      return
    }
    case 'toolHelp':{
      const example=JSON.stringify({api:1,id:'my-tidy',name:'去重排序',kind:'tool',version:'1.0.0',adapter:'pipeline',steps:['dedupe','sort']},null,2)
      dialog('导入 JSON 清单','<p><b>数据源插件</b>　选择 kind 为 source 的清单（如 reading.json），导入后到「数据源」连接数据文件。</p><p><b>组合工具</b>　在「新建工具」中编排步骤后点击「复制 JSON」，保存为 UTF-8 文件即可导入。最多 32 步，默认路径留在本机。</p><p><b>文件工具</b>　编辑卡片时可「复制定义」，保存为 JSON 后从「导入工具」加载。定义不包含默认路径。</p><p><b>文本工具</b>　复制示例，保存为 UTF-8 编码的 .json 文件。修改 id 和名称，按执行顺序填写 steps，最多 8 步。导入后立即启用。</p><pre>'+esc(example)+'</pre><p class="sub">'+state.tools.map(([id,name])=>esc(id)+' · '+esc(name)).join('　')+'</p>',
        btn('copy','复制工具示例','outline',example)+btn('install','导入数据源插件','outline')+btn('installTool','导入工具','primary'))
      return
    }
    case 'composeTool':
      if(activeChat())return notify('请等待本次对话结束')
      if(engine.mode==='rules')return modelSettings()
      if(draftsByThread.get('')||chatFiles.get('')?.length||await call('chatDraftRead',{id:''}))return notify('请先处理新对话中的草稿和附件')
      threadId='';chatTarget='auto'
      saveChatDraft('','/tool ')
      await go('chat')
      const field=$('#chatInput')
      field.focus()
      field.setSelectionRange(field.value.length,field.value.length)
      return
    case 'toggleAlerts':await call('desktopAlerts',!state.desktopAlerts);break
    case 'modelGuide':return call(a,v)
    case 'tab':settingsTab=v;break
    case 'editProfile':return profileEditor()
    case 'moveData':return changeLocation()
    case 'theme':case 'accent':await call('theme',{...state.theme,[a==='theme'?'mode':'accent']:v});break
    case 'newChat':case 'selectThread':
      if(a==='newChat'&&!threadId){$('#chatInput')?.focus();return}
      remember();threadId=v||'';chatSearch='';chatTarget='auto';break
    case 'suggest':{
      if(composerBusy())return
      const field=$('#chatInput')
      const insert=v==='tool'?'/tool ':v==='today'?'我今天做了什么？请梳理进展和待办。':v==='plan'?'请帮我把这项任务拆成可执行的步骤，列出依赖和风险。\n':'请解释这段代码，并指出可能的错误和改进建议。\n'
      changeChatText(field,()=>{
        const room=field.maxLength-field.value.length+field.selectionEnd-field.selectionStart
        field.setRangeText(insert.slice(0,room),field.selectionStart,field.selectionEnd,'end')
      })
      field.focus();return
    }
    case 'sendChat':return sendChat()
    case 'stopChat':return stopChat()
    case 'copyReply':return act('copy',workspace.turns.find(t=>String(t.num)===v).answer)
    case 'renameChat':
      if(activeChat())return notify('请先停止当前回复')
      return dialog('重命名对话','<input id="threadTitle" maxlength="80" value="'+esc(workspace.active.title)+'">',btn('saveChatName','保存','primary'))
    case 'saveChatName':await call('chatRename',{id:threadId,title:$('#threadTitle').value});modal.close();break
    case 'deleteChat':
      if(queueBusy()||pendingChats().length)return notify('请先处理此对话中的排队消息')
      if(activeChat())return notify('请先停止当前回复')
      return reviewRemoval('chatDelete',threadId)
    default:return chatAction(a,v)
  }
  return render()
}
document.addEventListener('click',e=>{
  const code=e.target.closest('[data-do=copyCode]')
  if(code)act('copy',code.closest('.snippet').querySelector('pre').textContent).catch(fail)
})
