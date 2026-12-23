'use strict'
// Drafts stay local. Enter or the send button submits once, including classification.
let cancellation=null
let approval=null,identifying=null,intentNotice='',savingIntent=false,intentVersion=0
function intentKey(){
  return profilesCache.some(p=>modelKey(p)===workspace.intentModel)?workspace.intentModel:''
}
function clearSuggestion(){
  if(identifying||approval){
    const pending=call('intentCancel').catch(()=>{}).finally(()=>{if(cancellation===pending)cancellation=null})
    cancellation=pending
  }
  identifying=null;approval=null;intentNotice=''
}
function needsModel(){
  return jobRoute==='auto'&&intentKey()&&jobDraft.trim()&&!simpleIntent(jobDraft)
}
function intentControls(){
  if(jobRoute!=='auto')return ''
  const key=intentKey(),profile=profilesCache.find(p=>modelKey(p)===key)
  const options=profilesCache.map(p=>'<option value="'+esc(modelKey(p))+'" '+(modelKey(p)===key?'selected':'')+'>'+esc((p.mode==='cloud'?'云端 · ':'本地 · ')+apiLabel(modelKey(p)))+'</option>').join('')
  const selector=options?'<select id="intentModel" aria-label="意图识别模型" '+(savingIntent||identifying?'disabled':'')+'><option value="">仅用规则</option>'+options+'</select>':btn('modelSettings','配置意图模型','outline')
  let status=key?'简单操作走规则，其他任务提交后自动识别并委派。':'仅用规则。配置意图模型后可自动理解复杂描述。'
  if(jobDraft.trim()&&currentIntent())status='已匹配本机规则，本次不调用模型。'
  if(needsModel())status=profile.mode==='cloud'?'提交后将原文发给所选云端模型，文字任务也由它执行。':'提交后由本机模型分流，文字任务也由它执行。'
  if(identifying)status='正在识别意图，明确的低风险任务将自动委派…'
  return '<div class="intent-line flex">'+icon('split')+'<div class="grow"><b>自动分流</b><span role="status">'+esc(status)+'</span></div>'+selector+'</div>'
}
function identifyPanel(){
  return routeTabs()+'<div class="flex submit-line">'+(identifying?'':btn('voice',icon('mic')+'语音输入','outline','task'))+grow+
    (identifying?btn('jobCancelIntent','取消识别','outline'):btn('jobSubmit',icon('send')+'提交任务','primary'))+'</div>'
}
function approvalPanel(){
  const a=approval
  const submitLabel=a.preview?'创建预览':'确认委派'
  const folder=workspace.project
  const dest=folder?folder.split(/[\\/]/).filter(Boolean).pop():'选择项目目录'
  const row='<div class="route-map">'+badge('','workflow','#cc6633')+'<div><small>执行方式</small><b>T3 · '+esc(a.member)+'</b></div>'+icon('arrow-right')+
    btn('jobProject',icon(folder?'folder':'folder-plus')+'<span><small>目标项目</small><b class="clip">'+esc(dest)+'</b></span>'+icon('chevron-down'),'route-dest')+'</div>'
  return '<section class="permission-card" role="alert">'+
    '<div class="flex"><h3>'+(a.preview?'预览路由':'核对执行权限')+'</h3>'+grow+'<span class="status-wait">'+icon('shield-alert')+'待确认</span></div>'+row+
    (folder?'<p class="route-path">'+esc(folder)+'</p>':'')+
    (a.model?'<p class="sub">执行模型 · '+esc(a.model)+'</p>':'')+(a.review&&!a.preview?'<p class="sub">独立复核 · '+esc(apiLabel(a.review))+'</p>':'')+
    '<div class="permit-foot flex"><p>'+(a.preview?'仅向 T3 请求路由预览，不委派执行。':esc(a.reason)+' 执行成员可运行命令或调用外部服务。')+'</p>'+grow+
      btn('jobResetIntent','取消','outline')+(folder?btn('jobApprove',submitLabel,'primary'):'<button disabled class="primary">'+submitLabel+'</button>')+'</div></section>'
}
async function sendTask(action){
  if(identifying||submitting||savingIntent||voiceSession||view!=='center')return
  const text=$('#jobText').value
  if(!text.trim())return notify('请先输入任务')
  if(text!==jobDraft){
    clearSuggestion()
    jobDraft=text
    paintOptions()
    if(action==='jobApprove')return
  }
  if(approval&&action!=='jobApprove'||!approval&&action==='jobApprove')return
  const approvalKey=approval?.approval
  const checking=!approval&&!!needsModel()
  const preview=approval?approval.preview:action==='jobPreview'
  const task={text,route:jobRoute,project:workspace.project,preview,
    model:$('#jobModel')?.value||'',review:$('#jobReview')?.value||'',intentModel:jobRoute==='auto'?intentKey():''}
  intentNotice=''
  if(checking){identifying=task;paintOptions()}else submitting=true
  const current=()=>view==='center'&&(!checking||identifying===task)&&$('#jobText')?.value===text
  try{
    if(cancellation)await cancellation
    if(!current()||jobRoute!==task.route||approvalKey!==approval?.approval)return
    const result=approvalKey?await call('jobApprove',{text,key:approvalKey,project:workspace.project}):await call('jobSubmit',task)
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
  if(e.target.id!=='jobText'||e.key!=='Enter'||e.shiftKey||e.isComposing||e.keyCode===229)return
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
