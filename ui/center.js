'use strict'
let removalPreview,removalBusy=false
async function reviewRemoval(action,id){
  const r=await call('reviewRemoval',{action,id})
  removalPreview={...r,id,action}
  if(action==='clearArchive'){
    dialog('清理拾光旧副本','<div class="impact-name">'+badge(id)+'<b>'+esc(r.name)+'</b></div>'+
      '<div class="impact loss">'+icon('trash-2')+'<div><strong>仅删除拾光内的 '+r.count+' 条历史副本</strong><p>无法撤销。浏览器中已删除的记录无法重新获取。</p></div></div>'+
      '<div class="impact keep">'+icon('shield-check')+'<div><strong>浏览器原始记录不受影响</strong><p>保留只读连接和本次从浏览器读取的记录。</p></div></div>',
      btn('keepData','取消','outline')+btn('applyRemoval','仅删拾光旧副本','destructive'))
    modal.classList.add('removal')
    modal.querySelector('[data-do=keepData]').focus()
    return
  }
  const clear=action==='clear',plugin=action==='uninstall',chat=action==='chatDelete'
  const title=clear?'断开数据来源':plugin?'卸载插件':chat?'删除对话':'删除随手记'
  const affected=clear||plugin?(r.kind==='tool'?'移除拾光中的插件配置。':(plugin?'卸载插件，':'断开连接，')+'清除拾光导入的 '+r.count+' 条历史记录。'):
    (chat?'删除本对话的 '+r.count+' 轮问答'+(r.draft?'和文字草稿':''):'删除这条随手记')+'，以及 '+r.files+' 个保存在拾光的附件副本。'
  const kept=chat?'其他分支、共用的附件和原始文件都会保留。':clear||plugin?'原应用中的记录、源目录和原始文件都会保留。':'原始文件和已另存的副本都会保留。'
  const also=(clear||plugin)&&r.kind!=='tool'?'已有对话和导出的报告不受影响。':''
  const row=(i,subject,body,cls)=>'<div class="impact '+cls+'">'+icon(i)+'<div><b>'+subject+'</b><p>'+body+'</p></div></div>'
  dialog(title,'<div class="impact-name">'+icon(clear?'unlink':plugin?'puzzle':'trash-2')+'<div class="grow"><b>'+esc(r.name)+'</b>'+(r.path?'<div class="sub">'+esc(r.path)+'</div>':'')+'</div></div>'+
    row('trash-2',clear?'<strong>仅移除拾光内的 '+r.count+' 条历史记录</strong>':'从拾光移除',clear?'断开连接并清除副本，无法撤销。':affected+'此操作无法撤销。','loss')+
    row('shield-check',clear?'<strong>原应用记录和文件不受影响</strong>':'保留原件',clear?also:kept+also,'keep')+
    (clear&&r.enabled?'<p class="sub only-stop">选择「仅停用」可保留拾光副本。</p>':''),
    btn('keepData','取消','outline')+(clear&&r.enabled?btn('stopSource','仅停用','outline'):'')+btn('applyRemoval',clear?'断开并删除拾光副本':title,'destructive'))
  modal.classList.add('removal')
  modal.querySelector('[data-do=keepData]').focus()
}
async function removalAction(a){
  const r=removalPreview
  if(!r||removalBusy)return
  if(a==='keepData'){modal.close();return}
  removalBusy=true
  const buttons=modal.querySelectorAll('button')
  buttons.forEach(b=>b.disabled=true)
  try{
    if(a==='stopSource')await call('enable',{id:r.id,enabled:false})
    else await call('applyRemoval',r.key)
  }catch(error){
    removalPreview=null;modal.close()
    throw error
  }finally{removalBusy=false;buttons.forEach(b=>b.disabled=false)}
  if(r.action==='chatDelete'){chatEdits.delete(r.id);chatFiles.delete(r.id);draftsByThread.delete(r.id);draftWrites.delete(r.id);unsavedDrafts.delete(r.id);if(threadId===r.id)threadId=''}
  generated.clear()
  modal.close();removalPreview=null
  await render()
  notify(a==='stopSource'?'已停用，导入记录仍保留':'已移除拾光中的数据，原件已保留')
}
document.addEventListener('close',e=>{if(e.target===modal)modal.classList.remove('removal')},true)

const jobNames={localRunning:'本机处理中',choose:'待选择',queued:'排队中',starting:'正在提交',running:'执行中',waiting:'等待审批',reviewing:'复核中',done:'已完成',blocked:'未派发',attention:'需核对',preview:'仅预览',paused:'跟踪已暂停',cancelled:'已取消'}
const inFlight=j=>['localRunning','queued','starting','running','waiting','reviewing'].includes(j.status)
let jobDraft='',jobRoute='auto',jobReview='',jobModel='',jobOpenId='',pollTimer,submitting=false
const routes={auto:['workflow','自动委派'],desktop:['monitor','本机'],chain:['git-fork','三阶段协作'],codex:['terminal','Codex'],antigravity:['orbit','Antigravity'],cursor:['mouse-pointer-2','Cursor'],api:['cpu','模型 API']}
const apiLabel=value=>{try{const [,url,name]=JSON.parse(value);return name+' · '+new URL(url).host}catch{return ''}}
function apiOptions(value){
  return profilesCache.map(p=>'<option value="'+esc(modelKey(p))+'" '+(modelKey(p)===value?'selected':'')+'>'+esc(apiLabel(modelKey(p)))+'</option>').join('')
}
// Drafts are neither sent to a model nor stored by this planner.
function localGuide(){
  if(jobRoute!=='auto'||!jobDraft.trim())return null
  return TaskRouting.plan(jobDraft,!!intentKey())
}
function localGuidePanel(guide){
  if(['recap','shelf','reminder'].includes(guide.route)){
    const recap=guide.route==='recap',reminder=guide.route==='reminder',label=reminder?'设置提醒':recap?'工作回顾':guide.organize.title
    return routeTabs()+'<div class="desk-info">'+icon(reminder?'bell':recap?'calendar-days':'folder-open')+'<div><b>'+esc(label)+'</b><span>仅本机</span><p>'+esc(guide.message)+'</p></div></div>'+
      '<div class="flex submit-line">'+btn('voice',icon('mic')+'语音输入','outline','task')+grow+btn('jobSubmit',esc(label),'primary')+'</div>'
  }
  const libraryRoute=guide.route==='library',question=guide.route==='api'
  const title=libraryRoute?'本机资料':question?'文字问答':'等待补充'
  const action=libraryRoute?btn('jobSubmit',icon('search')+'查本机资料','primary'):
    question?btn('jobRoute','选择文字模型','outline','api'):guide.source==='guard'?btn('jobEdit','继续编辑','outline'):btn('jobSubmit','选择用途','outline')
  return routeTabs()+'<div class="desk-info">'+icon(libraryRoute?'book-open':question?'message-circle':'help-circle')+
    '<div><b>'+title+'</b><span>尚未执行</span><p role="status">'+esc(guide.message)+'</p></div></div>'+
    '<div class="flex submit-line">'+btn('voice',icon('mic')+'语音输入','outline','task')+grow+action+'</div>'
}
function currentIntent(){
  if(jobRoute==='desktop')return desktopIntent(jobDraft,true)
  if(jobRoute!=='auto')return null
  return intentKey()?simpleIntent(jobDraft):desktopIntent(jobDraft)
}
function localMode(){
  return jobRoute==='desktop'||jobRoute==='auto'&&(!jobDraft.trim()||!!currentIntent())
}
function routeTabs(){
  return '<div class="routes">'+Object.entries(routes).map(([key,[i,label]])=>btn('jobRoute',icon(i)+label,key===jobRoute?'selected':'',key)).join('')+'</div>'+intentControls()
}
function shortcuts(){
  const counts=workspace.frequent||[]
  const ids=[...new Set(['programs','system',...counts.map(row=>row.app),'folder'])].filter(id=>Object.hasOwn(shortcutCatalog,id)).slice(0,3)
  return '<div class="desk-shortcuts"><span class="sub">快捷操作</span>'+ids.map(id=>{
    const count=['programs','system'].includes(id)?0:counts.find(row=>row.app===id)?.n
    const glyph=({folder:'folder-search',pick:'files',programs:'app-window',system:'settings-2',wechat:'messages-square',qq:'message-circle',feishu:'send',doubao:'bot',chrome:'chrome',calc:'calculator',notepad:'notebook-pen'})[id]||'app-window'
    return btn('jobExample',icon(glyph)+esc(shortcutCatalog[id][0])+(count?'<small>'+count+'</small>':''),'',id)
  }).join('')+'</div>'
}
function updateShortcuts(){
  const el=$('.desk-shortcuts')
  if(el&&view==='center'){el.outerHTML=shortcuts();draw()}
}
function localOptions(){
  const plan=currentIntent()
  const desc=plan?.kind==='clarify'?(plan.group?'请在客户端自行搜索群聊。':'请单独说明要打开的目标。'):
    plan?.kind==='programs'?(plan.system?'查找 Windows 系统工具，选中后打开。':'按名称从 Windows 应用列表查找。确认应用和安装位置后打开。'):
    plan?.kind==='needName'?'记不清位置也没关系，输入文件名中的几个字即可。':
    plan?.kind==='apps'?'打开 '+plan.ids.map(id=>appCatalog[id][0]).join('、')+'。只启动应用，不操作应用内的窗口。':
    plan?.kind==='pick'&&plan.folder?'将打开系统文件夹选择窗口。':plan?.kind==='pick'?'将打开系统选择窗口。可一次选取多个文件。':plan?.kind==='known'?(plan.search?'查找 Windows 常用目录，确认后打开。':'直接打开 Windows 常用目录。'):
    plan?.kind==='files'?'本机查找 · '+esc(plan.names.join('、'))+'。重名或近似结果可勾选打开。':
    '输入「打开应用 剪映」查找软件，或直接说「打开设备管理器」「打开环境变量」。'
  const scope=(!plan||['files','help','needName'].includes(plan.kind))
  return routeTabs()+'<div class="desk-info">'+icon('monitor')+'<div><b>Windows 本机助手</b><span>不调用模型</span><p>'+desc+'</p></div></div>'+
    (scope?'<div class="flex desk-range">'+btn('jobScope',icon('folder')+'<span class="clip">'+esc(workspace.scope||'常用目录优先，未精确命中时扩展到本地磁盘')+'</span>'+icon('chevron-down'),'outline project-path')+(workspace.scope?btn('jobReset','重置范围','outline'):'')+'</div>':'')+
    '<div class="flex submit-line">'+btn('voice',icon('mic')+'语音输入','outline','task')+grow+btn('jobPreview',icon('scan-eye')+'预览','outline')+btn('jobSubmit',icon('arrow-up-right')+(plan?.kind==='programs'?(plan.system?'查看系统工具':'查找应用'):plan?.search?'查找':plan?'本机执行':'提交任务'),'primary')+'</div>'
}
function matchRows(j){
  if(j.status!=='choose')return ''
  if(j.items[0]?.program){
    const system=j.items[0].program==='system'
    const list=j.items.map((item,n)=>'<div class="flex hit">'+icon(item.program==='system'?'settings-2':'app-window')+
      '<span class="grow"><b class="clip">'+esc(item.name)+'</b><span class="sub">'+esc(system?item.hint:item.program==='store'?'商店应用 · '+item.path:item.path)+'</span></span>'+
      btn('jobOpenProgram','打开','outline',j.id+'|'+n)+'</div>').join('')
    return '<div class="program-list" id="hits-'+j.id+'"><div class="flex program-head"><b>'+(system?'Windows 系统工具':'已安装的应用')+'</b><span class="sub program-count" aria-live="polite">'+j.items.length+' 项</span></div>'+
      (j.items.length>4?'<input type="search" class="program-filter" aria-label="筛选应用" placeholder="'+(system?'筛选系统工具':'输入名称或安装路径筛选')+'">':'')+
      '<div class="hits">'+list+'</div><p class="sub" hidden>没有匹配项，试试缩短关键词。</p></div>'
  }
  const list=j.items.map((item,n)=>{
    const name=item.path.split(/[\\/]/).pop()
    return '<div class="flex hit">'+
      '<label class="flex grow"><input type="checkbox" value="'+n+'" '+(item.allowed?'':'disabled')+'>'+icon(item.folder?'folder':'file-text')+
      '<span class="grow"><b class="clip">'+esc(name)+'</b><span class="sub">'+esc(item.path)+'</span></span></label>'+
      '<span class="sub">'+dateText(item.modified)+' '+time(item.modified)+'</span>'+btn('jobReveal','定位','outline',j.id+'|'+n)+'</div>'
  }).join('')
  return '<div class="hits" id="hits-'+j.id+'">'+list+'</div><div class="flex">'+btn('jobOpenSelected','打开所选','primary',j.id)+'</div>'
}
function routeOptions(){
  if(approval)return approvalPanel()
  if(clarifyDraft!==null&&clarifyDraft===jobDraft&&jobRoute==='auto')return clarificationCard()
  const notice=intentNotice?'<p class="job-note" role="alert">'+esc(intentNotice)+'</p>':''
  return notice+composerOptions()
}
function composerOptions(){
  const guide=localGuide()
  if(guide&&['api','library','clarify','shelf','recap','reminder'].includes(guide.route))return localGuidePanel(guide)
  if(needsModel())return identifyPanel()
  if(localMode())return localOptions()
  const actual=jobRoute
  const api=actual==='api',auto=['auto','chain','t3'].includes(actual)
  if(!profilesCache.some(p=>modelKey(p)===jobReview))jobReview=''
  if(api&&!profilesCache.some(p=>modelKey(p)===jobModel))jobModel=profilesCache.length?modelKey(profilesCache[0]):''
  const model=api?(profilesCache.length?'<select id="jobModel">'+apiOptions(jobModel)+'</select>':btn('modelSettings','先配置模型','outline')):
    auto?'<span class="route-auto">T3 · 自动分流</span>':'<input id="jobModel" maxlength="160" value="'+esc(jobModel||workspace.providers[jobRoute][1])+'">'
  const selection=api?'':btn('jobProject',icon('folder-open')+'<span class="clip">'+esc(workspace.project||'选择工程任务的 T3 项目')+'</span>'+icon('chevron-down'),'outline project-path')
  const extraReview=jobRoute==='auto'?'':'<label>附加复核<select id="jobReview"><option value="">不追加复核</option>'+apiOptions(jobReview)+'</select></label>'
  const intro=api?'将任务文字发给选定模型。模型不能操作项目文件。':jobRoute==='chain'?'方案 → 执行 → 独立验收，前序结果会在成员之间共享。':auto?'先在本机识别任务。确认后，T3 分流适配器按角色、额度和可用状态分配工程任务。':'直接交给指定 T3 成员及模型。'
  return routeTabs()+
    '<p class="route-intro">'+intro+'</p>'+selection+
    '<div class="job-options"><label>执行模型'+model+'</label>'+extraReview+'</div>'+
    '<div class="risk-copy">'+(api?'仅发送本次任务文字。':'执行成员按 T3 权限运行，可能修改文件或调用外部服务。只提交可信任务。')+'<span id="reviewNotice" '+(extraReview&&jobReview?'':'hidden')+'> 任务和执行结果将发给选定的复核模型。</span></div>'+
    '<div class="flex submit-line">'+btn('voice',icon('mic')+'语音输入','outline','task')+grow+(auto?btn('jobPreview',icon('scan-eye')+'预览路由','outline'):'')+btn('jobSubmit',icon('send')+'提交任务','primary')+'</div>'
}
function centerHeading(){
  const online=workspace.installed&&workspace.router
  return heading('任务中心',btn('extraBrowse',icon('folder-open')+'预览文件','outline')+btn('extraGoal',icon('target')+'持续目标','outline')+'<span class="bridge '+(online?'ready':'')+'">'+(online?'T3 路由已配置':workspace.installed?'未启用 T3 路由':'未检测到 T3')+'</span>'+btn('modelSettings',icon('settings-2')+'模型设置','outline'))
}
function centerView(){
  return centerHeading()+'<div id="goals">'+goalRows()+'</div><section class="card task-form"><div class="flex"><h2>新任务</h2>'+grow+'<button type="button" id="textConsult" class="outline" title="只发送选定文字，可手选执行器">单次问答</button><span class="sub" id="jobChars">'+jobDraft.length+' / 6000</span></div>'+
  '<textarea id="jobText" maxlength="6000" placeholder="输入要委派的任务，例如「打开应用 OBS」「打开环境变量」或「打开飞书和豆包」">'+esc(jobDraft)+'</textarea>'+shortcuts()+'<div id="routeOptions">'+routeOptions()+'</div></section>'+
  '<div class="section flex"><h2>委派记录</h2><span class="count" id="jobTotal"></span>'+grow+btn('jobRefresh',icon('refresh-cw')+'刷新','link')+'</div><section id="jobList"></section>'
}
function jobRow(j){
  const open=j.id===jobOpenId,member=routes[j.route][1]
  const title=j.text.split('\n')[0]
  const model=j.route==='api'?apiLabel(j.model):j.model
  const controls=(j.link?btn('jobOpen',icon('external-link')+'在 T3 查看','outline',j.id):'')+
    (inFlight(j)&&j.status!=='starting'?btn('jobStop',j.status==='localRunning'?'停止处理':j.status==='queued'?'取消排队':j.threadId&&j.status!=='reviewing'?'停止跟踪':'停止等待','outline',j.id):'')+
    (j.threadId&&!j.reviewStarted&&['attention','paused'].includes(j.status)?btn('jobResume','重查原会话','outline',j.id):'')+
    (j.canRelease?btn('extraRelease','确认外部已结束','outline',j.id):'')+
    (!inFlight(j)?btn('jobReuse','复用任务','outline',j.id):'')
  const trace=j.preview?'<div class="preview-flow">'+icon('workflow')+'<span>'+esc(member)+'</span>'+icon('chevron-right')+'<b class="clip">'+esc(model)+'</b>'+grow+'</div>':''
  const block=(name,value)=>value?'<h3>'+esc(name)+'</h3><div class="task-output">'+esc(value)+'</div>':''
  return '<article class="card job"><button class="job-title" data-do="jobExpand" data-val="'+esc(j.id)+'">'+icon(routes[j.route][0])+'<div class="grow"><b class="clip">'+esc(title)+'</b><div class="sub clip">'+member+' · '+esc(model)+'　'+dateText(j.created)+' '+time(j.created)+'</div></div><span class="job-status '+j.status+'">'+jobNames[j.status]+'</span>'+icon(open?'chevron-up':'chevron-down')+'</button>'+
    (open?'<div class="job-details">'+(j.text.includes('\n')?block('任务',j.text):'')+trace+block('项目',j.project)+(j.threadId?'<div class="sub receipt">T3 · '+esc(j.threadId)+'</div>':'')+
    (j.note&&!j.items?.[0]?.program?'<p class="job-note">'+esc(j.note)+'</p>':'')+matchRows(j)+(j.preview&&j.route==='desktop'?'<p class="sub preview-note">未打开任何内容，也未调用模型。</p>':block(j.preview?'路由结果':'执行回执',j.answer))+block('独立复核 · '+apiLabel(j.review),j.evaluation)+
    (j.threadId&&inFlight(j)?'<p class="sub">停止跟踪不会停止外部任务。审批或终止执行请进入 T3 子会话。</p>':'')+
    '<div class="flex">'+controls+'</div></div>':'')+'</article>'
}
function paintJobs(){
  const list=$('#jobList')
  if(!list||view!=='center')return
  const jobs=workspace.jobs
  $('#jobTotal').textContent=jobs.filter(inFlight).length+' 个进行中'
  const chosen=new Set([...list.querySelectorAll('.hits input:checked')].map(el=>el.closest('.hits').id+':'+el.value))
  const revealChoices=jobs.some(j=>j.id===jobOpenId&&j.status==='choose'&&!document.getElementById('hits-'+j.id))
  list.innerHTML=jobs.map(jobRow).join('')||'<div class="card job-empty">'+icon('inbox')+'<b>暂无委派记录</b><span>提交后可在这里查看进度和回执</span></div>'
  for(const el of list.querySelectorAll('.hits input'))el.checked=chosen.has(el.closest('.hits').id+':'+el.value)
  draw()
  if(revealChoices)document.getElementById('hits-'+jobOpenId)?.closest('.job')?.scrollIntoView({behavior:'smooth',block:'start'})
}
async function refreshJobs(){
  const current=workspace,version=intentVersion
  const result=await call('jobs')
  if(view!=='center'||current!==workspace||savingIntent||version!==intentVersion)return
  const changed=JSON.stringify(result.jobs)!==JSON.stringify(workspace.jobs)
  const changedTop=JSON.stringify(result.frequent)!==JSON.stringify(workspace.frequent)
  if(JSON.stringify(result.goals)!==JSON.stringify(workspace.goals))$('#goals').innerHTML=goalRows(result.goals)
  workspace=result
  if(changedTop)updateShortcuts()
  if(changed)paintJobs()
}
let frequentTimer
function centerMount(){
  clearInterval(pollTimer);clearInterval(frequentTimer)
  if(voiceSession&&!voiceSession.field.isConnected)voiceSession.cancel()
  if(view!=='center')clearSuggestion()
  if(view==='center'){
    paintJobs()
    frequentTimer=setInterval(()=>{if(!switching&&!moving&&view==='center')refreshJobs().catch(()=>{})},30000)
    let nextPoll=0
    pollTimer=setInterval(()=>{
      if(switching||moving||view!=='center')return
      const local=workspace.jobs?.some(j=>j.status==='localRunning')
      if(!local&&(Date.now()<nextPoll||!(workspace.jobs?.some(inFlight)||workspace.goals?.some(g=>g.status==='active'))))return
      nextPoll=Date.now()+2100
      refreshJobs().catch(()=>{})
    },350)
  }
}
// Keep Chromium's live editor, including IME composition, undo and selection.
function refreshTaskEditor(){
  const field=$('#jobText')
  if(!field||document.activeElement!==field||(!composingTask(field)&&field.value!==jobDraft))return false
  main.querySelector('.wrap > .bar').outerHTML=centerHeading()
  $('#goals').innerHTML=goalRows()
  updateShortcuts()
  if(!composingTask(field))$('#routeOptions').innerHTML=routeOptions()
  return true
}
const composingFields=new WeakSet()
function composingTask(field=$('#jobText')){
  return composingFields.has(field)
}
function paintOptions(){
  if(composingTask())return
  $('#routeOptions').innerHTML=routeOptions();draw()
}
function commitTaskInput(field){
  const hadPrompt=!!approval||!!intentNotice
  clearSuggestion()
  jobDraft=field.value
  $('#jobChars').textContent=jobDraft.length+' / 6000'
  if(!voiceSession&&(hadPrompt||['auto','desktop'].includes(jobRoute)))paintOptions()
}
document.addEventListener('compositionstart',e=>{
  if(e.target.id==='jobText')composingFields.add(e.target)
})
function finishTaskComposition(e){
  if(composingFields.delete(e.target)&&e.target===$('#jobText'))commitTaskInput(e.target)
}
document.addEventListener('compositionend',finishTaskComposition)
document.addEventListener('blur',finishTaskComposition,true)
document.addEventListener('input',e=>{
  if(e.target.matches('.program-filter')){
    const box=e.target.closest('.program-list'),q=e.target.value.trim().toLowerCase()
    let count=0
    for(const row of box.querySelectorAll('.hit')){
      const hit=row.querySelector('span.grow').textContent.toLowerCase().includes(q)
      row.style.display=hit?'':'none'
      if(hit)count++
    }
    box.querySelector('p').hidden=!!count
    const total=box.querySelectorAll('.hit').length
    box.querySelector('.program-count').textContent=(q?count+' / ':'')+total+' 项'
  }
  if(e.target.id==='jobText'){
    if(e.isComposing||composingTask(e.target))return
    commitTaskInput(e.target)
  }
  if(e.target.id==='jobModel')jobModel=e.target.value
})
document.addEventListener('change',e=>{
  if(e.target.id==='jobReview'){jobReview=e.target.value;$('#reviewNotice').hidden=!jobReview}
  if(e.target.id==='jobModel')jobModel=e.target.value
})
async function centerAction(a,v){
  if(a==='voice')return recordVoice(v)
  if(a==='jobFromChat'){
    if(voiceSession||submitting||identifying||view!=='chat')return
    if(activeChat()||attached().length)return notify('请先完成当前对话，任务中心只接收文字')
    if($('#chatInput').value.length>6000)return notify('委派文字最多 6000 字')
    const draft=$('#chatInput').value
    if(!draft.trim())return notify('请先输入任务')
    const classifier=intentKey()
    clearSuggestion();jobDraft=draft;jobRoute='auto';jobReview='';jobModel=''
    await go('center')
    if(view!=='center'||$('#jobText')?.value!==draft)return
    if(intentKey()!==classifier)return notify('意图模型已更改，请核对后提交')
    return sendTask('jobSubmit')
  }
  if(submitting||savingIntent||view!=='center')return
  if(voiceSession)return notify('请先结束录音')
  switch(a){
    case 'jobCancelIntent':case 'jobResetIntent':clearSuggestion();return paintOptions()
    case 'jobExample':{
      if(v==='programs'||v==='system'){
        // Keep the draft and selected executor while browsing system shortcuts.
        if(identifying||approval)return notify('请先处理当前的委派确认。')
        submitting=true
        try{
          const result=await call('jobSubmit',{route:'desktop',text:v==='programs'?'打开应用':'打开系统工具'})
          if(view!=='center')return
          jobOpenId=result.id
          await refreshJobs()
          if(!document.getElementById('hits-'+jobOpenId))$('#jobList')?.scrollIntoView({behavior:'smooth',block:'nearest'})
        }finally{submitting=false}
        return
      }
      clearSuggestion()
      jobRoute='auto';jobModel='';jobReview=''
      const field=$('#jobText')
      if(!Object.hasOwn(shortcutCatalog,v))return
      const preset={folder:'查找文件夹 ',pick:'打开几个文件'}
      field.value=preset[v]||'打开'+appCatalog[v][0]
      field.dispatchEvent(new Event('input',{bubbles:true}))
      field.focus({preventScroll:true})
      field.setSelectionRange(field.value.length,field.value.length)
      if(v==='folder')return
      return centerAction('jobSubmit')
    }
    case 'jobScope':case 'jobReset':{
      const scope=await call('localScope',a==='jobReset'?'reset':'pick')
      if(view==='center'){workspace.scope=scope;paintOptions()}return
    }
    case 'jobOpenProgram':case 'jobReveal':case 'jobOpenSelected':{
      const [id,index]=v.split('|')
      const show=a==='jobReveal'
      const indices=show||a==='jobOpenProgram'?[Number(index)]:[...document.querySelectorAll('#hits-'+id+' input:checked')].map(el=>Number(el.value))
      if(!indices.length)return notify('请先勾选要打开的文件或文件夹')
      submitting=true
      try{
        await call('openMatches',{id,show,indices})
        await refreshJobs()
      }finally{submitting=false}
      return
    }
    case 'jobPurpose':return purposeChoice(v)
    case 'jobEdit':return $('#jobText').focus()
    case 'jobRoute':clearSuggestion();jobRoute=v;jobModel='';jobReview='';return paintOptions()
    case 'jobProject':{
      const folder=await call('jobProject')
      if(folder&&view==='center'){
        if(folder!==workspace.project&&approval){clearSuggestion();notify('目标项目已更换，请重新核对任务。')}
        workspace.project=folder;paintOptions()
      }return
    }
    case 'jobRefresh':return refreshJobs()
    case 'jobOpen':return call('jobOpen',v)
    case 'jobExpand':jobOpenId=jobOpenId===v?'':v;return paintJobs()
    case 'jobResume':case 'jobStop':await call('jobAction',{id:v,action:a==='jobStop'?'stop':'resume'});return refreshJobs()
    case 'jobReuse':{
      clearSuggestion()
      const j=workspace.jobs.find(x=>x.id===v)
      jobDraft=j.text;jobRoute=j.route;jobModel=j.route==='desktop'?'':j.model;jobReview=j.review||''
      await render();$('#jobText').focus();return
    }
    case 'jobClarify':{
      if(!approval)return
      const note=$('#approveNote')?.value.trim()
      if(!note)return $('#approveNote')?.focus()
      const next=jobDraft.trimEnd()+'\n补充要求：'+note
      if(next.length>6000)return notify('补充后超过 6000 字，请缩短。')
      const field=$('#jobText')
      field.value=next
      field.dispatchEvent(new Event('input',{bubbles:true}))
      field.focus()
      return notify('已更新草稿，旧授权失效。尚未发送。')
    }
    case 'jobPreview':case 'jobSubmit':case 'jobApprove':case 'jobSafePreview':return sendTask(a)
  }
}


let voiceSession
async function recordVoice(place){
  if(voiceSession){voiceSession.stop();return}
  const field=$(place==='chat'?'#chatInput':'#jobText')
  if(!field||field.disabled||activeChat()||submitting||identifying||savingIntent)return
  const button=document.querySelector('[data-do="voice"][data-val="'+place+'"]')
  let stream,recorder,timer,discard=false
  const release=()=>{clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop())}
  const reset=()=>{
    release()
    if(button.isConnected){button.classList.remove('recording');button.innerHTML=icon('mic')+(place==='chat'?'语音':'语音输入');draw()}
    if(voiceSession===recording)voiceSession=null
  }
  const recording=voiceSession={field,
    stop(){if(!recorder){discard=true;reset();return}if(recorder?.state==='recording'){recorder.stop();release()}},
    cancel(){discard=true;this.stop();reset()}
  }
  try{
    button.textContent='准备录音…'
    await call('voiceReady')
    if(discard||!field.isConnected)return reset()
    stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true},video:false})
    if(discard||!field.isConnected)return reset()
    recorder=new MediaRecorder(stream)
    const chunks=[]
    recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data)}
    recorder.onerror=()=>{recording.cancel();notify('录音失败，请检查输入设备')}
    recorder.onstop=async()=>{
      release()
      if(discard)return
      button.textContent='本地识别中…'
      try{
        const audio=new OfflineAudioContext(1,1,16000)
        const clip=await audio.decodeAudioData(await new Blob(chunks).arrayBuffer())
        if(discard||!field.isConnected)return
        const text=await call('transcribe',clip.getChannelData(0))
        if(discard||!field.isConnected)return
        const n=field.maxLength-field.value.length
        if(n<text.length)notify('已达到输入长度上限')
        const append=()=>{field.value+=text.slice(0,Math.max(0,n))}
        if(place==='chat')changeChatText(field,append)
        else{append();field.dispatchEvent(new Event('input',{bubbles:true}))}
        field.focus()
        if(place==='task')paintOptions()
      }catch(e){if(!discard)fail(e)}
      finally{reset()}
    }
    recorder.start()
    button.classList.add('recording');button.textContent='停止录音'
    timer=setTimeout(()=>recording.stop(),60000)
  }catch(e){
    reset()
    if(e.name==='NotAllowedError'||e.name==='NotFoundError')return notify('无法使用麦克风，请检查 Windows 麦克风权限和音频输入')
    throw e
  }
}
window.addEventListener('pagehide',()=>voiceSession?.cancel())
