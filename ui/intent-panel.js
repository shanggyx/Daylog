'use strict'
// Drafts stay local. Enter or the send button submits once, including classification.
let cancellation=null
let approval=null,identifying=null,intentNotice='',savingIntent=false,intentVersion=0
// An unclear target is resolved locally. Choosing a destination does not
// submit the task, grant tool access or queue an agent.
let clarifyDraft=null
function clarificationCard(){
  return '<section class="permission-card" id="clarification" aria-labelledby="clarifyWhat">'+
    '<div class="flex"><h3 id="clarifyWhat">这次想做什么？</h3>'+grow+'<span class="status-wait">尚未执行</span></div>'+
    '<p>我还不能确定目标。选一个入口，或在下面写清对象和要求。</p>'+
    '<div class="permit-answers" role="group" aria-label="选择用途">'+
      btn('jobPurpose','A　查本机资料','outline','library')+
      btn('jobPurpose','B　回顾工作记录','outline','recap')+
      btn('jobPurpose','C　选择文字模型','outline','api')+
      btn('jobPurpose','D　返回编辑','outline','edit')+
    '</div><div class="permit-custom"><input id="purposeText" maxlength="600" autocomplete="off" aria-label="自定义回答，补充到草稿" placeholder="补充文件名、时间范围或其他要求">'+
      btn('jobPurpose','补入草稿','outline','custom')+'</div></section>'
}
function purposeChoice(key){
  const field=$('#jobText'),input=$('#purposeText')
  if(!field||!input||clarifyDraft!==field.value||jobRoute!=='auto'||approval||identifying)return
  const note=input.value.trim()
  if(key!=='custom'&&key!=='edit'&&note){input.focus();return notify('请先补入草稿或清空其他要求。')}
  if(key==='custom'||key==='edit'&&note){
    if(!note)return input.focus()
    const draft=field.value.trimEnd()+'\n'+note
    if(draft.length>field.maxLength)return notify('补充后超过长度上限，请缩短。')
    field.value=draft;field.dispatchEvent(new Event('input',{bubbles:true}));field.focus()
    return notify('已补入草稿，尚未提交。')
  }
  clarifyDraft=null
  if(key==='api')return centerAction('jobRoute','api')
  paintOptions()
  field.focus()
  if(key==='library')return library.open(false,true)
  if(key==='recap')return localReview.open({},'center')
}
function intentKey(){
  return profilesCache.some(p=>modelKey(p)===workspace.intentModel)?workspace.intentModel:''
}
function clearSuggestion(){
  clarifyDraft=null
  if(identifying||approval){
    const pending=call('intentCancel').catch(()=>{}).finally(()=>{if(cancellation===pending)cancellation=null})
    cancellation=pending
  }
  identifying=null;approval=null;intentNotice=''
}
function needsModel(){
  return localGuide()?.route==='model'
}
function intentControls(){
  if(jobRoute!=='auto')return ''
  const key=intentKey(),profile=profilesCache.find(p=>modelKey(p)===key)
  const options=profilesCache.map(p=>'<option value="'+esc(modelKey(p))+'" '+(modelKey(p)===key?'selected':'')+'>'+esc((p.mode==='cloud'?'云端 · ':'本地 · ')+apiLabel(modelKey(p)))+'</option>').join('')
  const selector=options?'<select id="intentModel" aria-label="意图识别模型" '+(savingIntent||identifying?'disabled':'')+'><option value="">本机分流</option>'+options+'</select>':btn('modelSettings','配置意图模型','outline')
  let status=key?'简单操作走规则，其他任务提交后自动识别并委派。':'先在本机识别任务。需联网或操作项目时会提示。'
  if(jobDraft.trim()&&currentIntent())status='已匹配本机规则，本次不调用模型。'
  if(needsModel())status=profile.mode==='cloud'?'提交后将原文发给所选云端模型，文字任务也由它执行。':'提交后由本机模型分流，文字任务也由它执行。'
  const guide=localGuide()
  if(guide&&['library','api','clarify','t3','shelf','recap','reminder'].includes(guide.route))status=(guide.source==='svm'?'本机 SVM':guide.source==='unsure'?'不确定':'本机规则')+' · '+({reminder:'每日提醒，待确认',shelf:'文件预览，待选择',recap:'本机回顾，不上传',library:'资料查找，不上传',api:'文字任务，待选模型',clarify:'需要说明目标',t3:'工程任务，待确认'}[guide.route])
  if(identifying)status='正在识别意图，明确的低风险任务将自动委派…'
  return '<div class="intent-line flex">'+icon('split')+'<div class="grow"><b>自动分流</b><span role="status">'+esc(status)+'</span></div>'+selector+'</div>'
}
function identifyPanel(){
  return routeTabs()+'<div class="flex submit-line">'+(identifying?'':btn('voice',icon('mic')+'语音输入','outline','task'))+grow+
    (identifying?btn('jobCancelIntent','取消识别','outline'):btn('jobSubmit',icon('send')+'提交任务','primary'))+'</div>'
}
function approvalPanel(){
  const a=approval
  const submitLabel=a.preview?'向 T3 请求预览':'仅本次委派'
  const folder=workspace.project
  const blocked=!workspace.installed?'未检测到 T3。草稿仍可编辑，当前无法委派。':a.canPreview&&!workspace.router?'T3 未启用自动分流，可以暂停后手动选择成员。':''
  const action=(id,label,style)=>blocked?'<button disabled class="'+style+'" data-do="'+id+'">'+esc(label)+'</button>':btn(id,label,style)
  const dest=folder?folder.split(/[\\/]/).filter(Boolean).pop():'选择项目目录'
  const row='<div class="route-map">'+badge('','workflow','#cc6633')+'<div><small>执行方式</small><b>T3 · '+esc(a.member)+'</b></div>'+icon('arrow-right')+
    btn('jobProject',icon(folder?'folder':'folder-plus')+'<span><small>目标项目</small><b class="clip">'+esc(dest)+'</b></span>'+icon('chevron-down'),'route-dest')+'</div>'
  return '<section class="permission-card" role="alert">'+
    '<div class="flex"><h3>'+(a.preview?'预览路由':'核对执行权限')+'</h3>'+grow+'<span class="status-wait">'+icon('shield-alert')+(blocked?'未连接':'待确认')+'</span></div>'+row+
    (folder?'<p class="route-path">'+esc(folder)+'</p>':'')+
    (a.model?'<p class="sub">执行模型 · '+esc(a.model)+'</p>':'')+(a.review&&!a.preview?'<p class="sub">独立复核 · '+esc(apiLabel(a.review))+'</p>':'')+
    '<p>'+(a.preview?'只把任务发给 T3 查看分配方案，不启动执行成员。':esc(a.reason)+' 可能运行命令或连接外部服务。')+'</p>'+
    (blocked?'<p role="status">'+esc(blocked)+'</p>':'')+
    '<div class="permit-answers" role="group" aria-label="本次操作">'+
      (folder?action('jobApprove','A　'+submitLabel,'primary'):btn('jobProject','A　选择目标项目','primary'))+
      (folder&&a.canPreview&&!a.preview?action('jobSafePreview','B　只向 T3 请求预览','outline'):'')+
      btn('jobResetIntent',(folder&&a.canPreview&&!a.preview?'C':'B')+'　暂停，保留草稿','outline')+
    '</div><div class="permit-custom"><input id="approveNote" autocomplete="off" maxlength="600" placeholder="其他要求，补入草稿后重新核对" aria-label="自定义回答，不会直接执行">'+btn('jobClarify','补入草稿','outline')+'</div></section>'
}
async function sendTask(action){
  if(identifying||submitting||savingIntent||voiceSession||view!=='center'||composingTask())return
  const text=$('#jobText').value
  if(!text.trim())return notify('请先输入任务')
  const approvalAction=['jobApprove','jobSafePreview'].includes(action)
  if(approvalAction&&$('#approveNote')?.value.trim()){
    $('#approveNote').focus()
    return notify('请先补入草稿，或清空其他要求后再选择。')
  }
  if(text!==jobDraft){
    clearSuggestion()
    jobDraft=text
    paintOptions()
    if(approvalAction)return
  }
  if(!!approval!==approvalAction)return
  const guide=!approval&&localGuide()
  if(guide&&['recap','shelf','reminder'].includes(guide.route))return localReview.execute(guide,'center')
  if(guide?.route==='library')return library.open(true,true)
  if(guide?.route==='api')return centerAction('jobRoute','api')
  if(guide?.route==='clarify'){
    if(guide.source==='guard'){
      // Keep this status next to the matching draft. A floating message
      // would persist after the user has typed a different request.
      $('#jobText').focus({preventScroll:true})
      $('#routeOptions .desk-info')?.scrollIntoView({block:'nearest'})
      return
    }
    if(clarifyDraft!==text){clarifyDraft=text;paintOptions()}
    $('#purposeText')?.focus({preventScroll:true})
    $('#clarification')?.scrollIntoView({block:'nearest'})
    return
  }
  const approvalKey=approval?.approval
  const checking=!approval&&!!needsModel()
  const preview=approval?approval.preview||action==='jobSafePreview':action==='jobPreview'
  const task={text,route:jobRoute,project:workspace.project,preview,
    model:$('#jobModel')?.value||'',review:$('#jobReview')?.value||'',intentModel:jobRoute==='auto'?intentKey():''}
  intentNotice=''
  if(checking){identifying=task;paintOptions()}else submitting=true
  const current=()=>view==='center'&&(!checking||identifying===task)&&$('#jobText')?.value===text
  try{
    if(cancellation)await cancellation
    if(!current()||jobRoute!==task.route||approvalKey!==approval?.approval)return
    const result=approvalKey?await call('jobApprove',{text,key:approvalKey,project:workspace.project,previewOnly:action==='jobSafePreview'}):await call('jobSubmit',task)
    if(!current()){
      if(view==='center'&&result.id)await refreshJobs()
      return
    }
    if(result.clarify){intentNotice=result.clarify;$('#jobText').focus();return}
    if(result.approval){approval=result;return}
    approval=null
    jobOpenId=result.id
    if(!preview){jobDraft='';$('#jobText').value='';$('#jobChars').textContent='0 / 6000'}
    const snapshot=await call('jobs')
    if(view!=='center')return
    workspace=snapshot;updateShortcuts();paintJobs()
    if(!document.getElementById('hits-'+jobOpenId))$('#jobList')?.scrollIntoView({behavior:'smooth',block:'nearest'})
  }catch(e){
    if(current()){approval=null;intentNotice=e.message}
  }finally{
    if(checking){
      if(identifying===task)identifying=null
    }else submitting=false
    if(view==='center'&&$('#routeOptions')&&!voiceSession)paintOptions()
  }
}
document.addEventListener('keydown',e=>{
  if(e.target.id==='purposeText'&&e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault()
    if(!e.repeat)centerAction('jobPurpose','custom').catch(fail)
    return
  }
  if(e.target.id==='approveNote'&&e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){
    e.preventDefault()
    if(!e.repeat)centerAction('jobClarify').catch(fail)
    return
  }
  if(e.target.id!=='jobText'||e.key!=='Enter'||e.shiftKey||e.isComposing||e.keyCode===229||composingTask(e.target))return
  e.preventDefault()
  if(e.repeat||approval||modal.open||switching||moving||restoring||saving)return
  sendTask('jobSubmit').catch(fail)
})
document.addEventListener('change',async e=>{
  if(e.target.id!=='intentModel'||savingIntent)return
  if(voiceSession||submitting||identifying){e.target.value=intentKey();return}
  const key=e.target.value
  intentVersion++
  clearSuggestion()
  savingIntent=true
  paintOptions()
  try{
    const saved=await call('intentModel',key)
    if(view==='center')workspace.intentModel=saved
  }catch(err){fail(err)}
  finally{intentVersion++;savingIntent=false;if(view==='center')paintOptions()}
})
