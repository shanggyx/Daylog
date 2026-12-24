'use strict'
const memoryKinds={preference:'个人偏好',fact:'长期事实',project:'项目记忆',temp:'临时记忆'}
function memoryView(){
  const {entries,projects}=state.memory
  return '<section class="card settings-card">'+item('记忆与偏好','默认仅供本地对话参考，最多引用前 4000 字。临时记忆在退出账户后清空。',btn('extraEdit','新增记忆','primary'))+
    (threadId?item('当前会话所属项目','同名项目的对话共享项目记忆。留空可取消关联。','<input id="memoryProject" maxlength="64" placeholder="项目名" value="'+esc(projects[threadId])+'">'+btn('extraBind','关联','outline')):'')+
    (entries.map(e=>item(memoryKinds[e.kind]+(e.project?' · '+esc(e.project):'')+' · '+(!e.enabled?'已停用':e.cloud?'允许请求云端授权':'仅本地'),esc(e.text),
      btn('extraEdit','编辑','outline',e.id)+btn('extraToggle',e.enabled?'停用':'启用','outline',e.id)+btn('extraForget','删除','link danger',e.id))).join('')||empty('还没有记忆，可点击回复下的脑图标提炼'))+'</section>'
}
function editMemory(e){
  dialog('确认记忆','<label>范围<select id="memoryKind">'+Object.entries(memoryKinds).map(([k,t])=>'<option value="'+k+'" '+(e.kind===k?'selected':'')+'>'+t+'</option>').join('')+'</select></label>'+
    '<label id="projectLabel">项目<input id="projectKey" maxlength="64" value="'+esc(e.project||state.memory.projects[threadId])+'"></label>'+
    '<label>参考内容<textarea rows="5" maxlength="500" id="memoryText">'+esc(e.text)+'</textarea></label>'+
    '<label><input type="checkbox" id="allowCloud" '+(e.cloud?'checked':'')+'> 允许向云端模型提供，发送前再次确认</label><p class="sub">临时记忆仅限指定对话，切换账户或退出即清空。模型回复仍会保存在会话中。</p>',
    btn('extraSave','确认保存','primary',e.id))
  const change=()=>{$('#projectLabel').hidden=$('#memoryKind').value!=='project'}
  $('#memoryKind').onchange=change;change()
}
async function memoryChange(patch){
  await call('memoryChange',patch)
  modal.close()
  await render()
  notify('已更新记忆')
}
const threadURL=/daylog:\/\/chat\/[\da-f-]{36}/ig
function linkLabel(url){
  const id=url.split('/').pop().toLowerCase()
  const target=workspace.threads.find(t=>t.id===id)
  return target?btn('selectThread',icon('messages-square')+esc(target.title),'thread-ref',id):'<small>会话不可用</small>'
}
function replaceThreadLinks(row){
  const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT)
  const nodes=[]
  while(walker.nextNode()){
    const node=walker.currentNode
    if(node.data.match(threadURL)&&!node.parentElement.closest('button,a,pre,code'))nodes.push(node)
  }
  for(const node of nodes){
    const parts=document.createDocumentFragment()
    let start=0
    for(const match of node.data.matchAll(threadURL)){
      const span=document.createElement('span')
      span.innerHTML=linkLabel(match[0])
      parts.append(node.data.slice(start,match.index),span)
      start=match.index+match[0].length
    }
    parts.append(node.data.slice(start))
    node.replaceWith(parts)
  }
}
function paintLinks(){
  const box=$('#threadLinks')
  if(!box)return
  const matches=Array.from($('#chatInput').value.matchAll(threadURL))
  if(!matches.length&&!box.childElementCount)return
  box.innerHTML=matches.map(m=>'<span>'+linkLabel(m[0])+btn('extraUnlink','×','tiny',m.index)+'</span>').join('')
  if(matches.length)draw()
}
document.addEventListener('input',e=>{if(e.target.id==='chatInput')paintLinks()})
const pictureURLs=new Set()
function revokePictures(){
  for(const url of pictureURLs)URL.revokeObjectURL(url)
  pictureURLs.clear()
}
function pictureSource(file){
  if(!/^image\/(png|jpeg|webp|gif|bmp)$/i.test(file.mime||file.type)&&!/\.(jpeg|jpg|png|gif|webp|bmp)$/i.test(file.name))return ''
  if(file.id)return 'daylog-media://local/'+sessionInfo.generation+'/'+file.id
  const url=URL.createObjectURL(file)
  pictureURLs.add(url)
  return url
}
function fileChip(file,index){
  const src=pictureSource(file),draft=index!==undefined
  const open=src?btn('extraPicture','<img loading="lazy" alt="'+esc(file.name)+'" src="'+esc(src)+'">','file-pill thumb',draft?'#'+index:file.id):
    draft?'<span class="file-pill">'+icon('paperclip')+'<span class="clip">'+esc(file.name)+'</span><small>'+sizeText(file.size)+'</small></span>':
      btn('saveAttachment',icon('download')+'<span class="clip">'+esc(file.name)+'</span>','file-pill',file.id)
  return draft?'<span class="pending-file" data-index="'+index+'">'+open+soundPicker(file,index)+'<button title="移除附件" data-do="detach" data-val="'+index+'">'+icon('x')+'</button></span>':open
}
function setAttachments(list){
  const input=$('#chatInput')
  if(!input||input.disabled)return
  changeChatText(input,()=>chatFiles.set(threadId,list))
  showChatFiles()
}
document.addEventListener('keydown',e=>{
  if(['Backspace','Delete'].includes(e.key)&&!e.isComposing&&e.keyCode!==229&&!e.repeat&&!e.ctrlKey&&!e.altKey&&!e.shiftKey&&!modal.open&&!composerBusy()){
    const input=e.target
    if(input.id==='chatInput'){
      const a=input.selectionStart,b=input.selectionEnd
      const selected=[...input.value.matchAll(threadURL)].filter(m=>a===b?
        (e.key==='Backspace'?a>m.index&&a<=m.index+m[0].length:a>=m.index&&a<m.index+m[0].length):
        b>m.index&&a<m.index+m[0].length)
      if(selected.length){
        e.preventDefault()
        const last=selected.at(-1)
        changeChatText(input,()=>input.setRangeText('',Math.min(a,selected[0].index),Math.max(b,last.index+last[0].length),'end'))
        return
      }
    }else if(input.closest?.('.pending-file button')){
      e.preventDefault()
      setAttachments(attached().filter((_,i)=>i!==Number(input.closest('.pending-file').dataset.index)))
      $('#chatInput')?.focus()
      return
    }
  }
  if(e.key!=='Backspace'||e.isComposing||e.keyCode===229||e.repeat||e.ctrlKey||e.altKey||e.shiftKey||modal.open||e.target.id!=='chatInput'||e.target.value||!attached().length||composerBusy())return
  e.preventDefault()
  setAttachments(attached().slice(0,-1))
})
async function extraAction(a,v=''){
  const record=state.memory.entries.find(x=>x.id===v)
  switch(a){
    case 'extraRootPath':{
      const root=state.sources[v]?.path
      if(root){await call('copy',root);notify('已复制目录路径')}
      return
    }
    case 'extraCopyThread':await call('copy','daylog://chat/'+v);return notify('会话链接已复制，仅在当前账户内跳转')
    case 'extraUnlink':{
      const input=$('#chatInput')
      changeChatText(input,()=>input.setRangeText('',Number(v),Number(v)+50,'end'))
      return input.focus()
    }
    case 'extraMemory':settingsTab='memory';return view==='settings'?render():go('settings')
    case 'extraLearn':{
      const t=workspace.turns.find(t=>t.num===Number(v)),id=threadId
      const text=await call('suggestMemory',{text:t.question+'\n'+t.answer})
      if(view==='chat'&&threadId===id&&!modal.open)return editMemory({text:text==='无'?'':text})
      return
    }
    case 'extraBind':return memoryChange({action:'bind',thread:threadId,project:$('#memoryProject').value})
    case 'extraEdit':return editMemory(record||{})
    case 'extraToggle':return memoryChange({...record,enabled:!record.enabled})
    case 'extraForget':return memoryChange({action:'delete',id:v})
    case 'extraSave':return memoryChange({id:v,thread:record?.thread||threadId,enabled:record?.enabled,kind:$('#memoryKind').value,text:$('#memoryText').value,cloud:$('#allowCloud').checked,project:$('#projectKey').value})
    case 'extraPicture':{
      const draft=v.startsWith('#')
      const file=draft?attached()[Number(v.slice(1))]:workspace.turns.flatMap(t=>t.files).find(f=>f.id===v)
      const src=pictureSource(file)
      const temporary=new Set([src])
      modal.addEventListener('close',()=>{
        for(const url of temporary)if(pictureURLs.delete(url))URL.revokeObjectURL(url)
      },{once:true})
      dialog(file.name,'<div class="picture-frame"><img id="lightbox" src="'+esc(src)+'"></div>',btn('extraZoom','切换原尺寸','outline')+btn('extraImageCopy','复制图片','outline')+btn(draft?'extraImageSave':'saveAttachment',draft?'保存 PNG':'另存原图','primary',v))
      $('#lightbox').ownedURLs=temporary
      return
    }
    case 'extraZoom':return $('#lightbox').classList.toggle('full')
    case 'extraImageSave':case 'extraImageCopy':{
      const img=$('#lightbox'),canvas=document.createElement('canvas')
      if(img.src.startsWith('daylog-media:')){
        const id=img.src.split('/').pop()
        const file=workspace.turns.flatMap(t=>t.files).find(f=>f.id===id)
        if(file.size>85000000)return notify('图片太大，请保存原图')
        const local=await readSavedFile(file,{})
        if(!modal.open||img!==$('#lightbox'))return
        img.src=pictureSource(local)
        img.ownedURLs.add(img.src)
      }
      await img.decode()
      if(!modal.open||img!==$('#lightbox'))return
      if(img.naturalWidth*img.naturalHeight>20000000)return notify('图片太大，请保存原图')
      canvas.width=img.naturalWidth;canvas.height=img.naturalHeight
      canvas.getContext('2d').drawImage(img,0,0)
      const blob=await new Promise(resolve=>canvas.toBlob(resolve))
      if(await call(a,new Uint8Array(await blob.arrayBuffer())))notify(a==='extraImageSave'?'已保存':'已复制')
      return
    }
    default:return workAction(a,v)
  }
}

async function goalDialog(text){
  if(!profilesCache.length)return modelSettings()
  const info=await call('jobs')
  const choices=[['api','文字模型'],['auto','T3 自动委派'],['chain','T3 三阶段协作'],['codex','Codex'],['antigravity','Antigravity'],['cursor','Cursor']]
  dialog('持续目标',`<div class="goal-form">
    <label>目标<textarea id="goalText" maxlength="2000" rows="3" placeholder="描述目标和要交付的成果">${esc(text||jobDraft)}</textarea></label>
    <div class="goal-grid"><label>执行成员<select id="goalRoute">${choices.map(([id,t])=>'<option value="'+id+'">'+t+'</option>').join('')}</select></label>
    <label>执行模型<select id="goalModel">${modelOptions()}</select><input id="goalEngine" maxlength="160" hidden></label></div>
    <div id="goalProjectBox" hidden><label>T3 项目${btn('extraProject',icon('folder-open')+'<span id="goalPath" class="clip">'+esc(info.project||'选择已在 T3 打开的项目')+'</span>','outline')}</label>
    <label>必需文件（可选）<input id="goalFile" maxlength="250" placeholder="项目内相对路径，例如 reports/result.md"></label></div>
    <label>验收标准<input id="goalCriteria" maxlength="800" placeholder="例如通过全部测试，附测试输出。留空则按目标验收"></label>
    <label>独立验收模型<select id="goalJudge">${modelOptions()}</select></label>
    <div class="goal-grid"><label>未通过时<select id="goalMinutes"><option value="0">立即返工</option><option value="5">间隔 5 分钟</option><option value="15">间隔 15 分钟</option><option value="60">每小时</option><option value="1440">每天</option><option value="10080">每周</option></select></label>
    <label>最多执行轮数<input id="goalLimit" type="number" min="1" max="30" value="3"></label></div>
    <p id="goalHint" class="sub"></p></div>`,btn('extraCreate','授权并开始','primary'))
  $('#goalPath').dataset.project=info.project||''
  $('#goalRoute').onchange=()=>{
    const route=$('#goalRoute').value,api=route==='api'
    $('#goalModel').hidden=!api
    $('#goalProjectBox').hidden=api
    $('#goalEngine').hidden=api
    $('#goalEngine').readOnly=['auto','chain'].includes(route)
    $('#goalEngine').value=info.providers[route]?.[1]||''
    $('#goalHint').textContent=(api?'执行模型只处理文字。':'T3 成员可修改项目、运行命令和调用外部服务。')+'每轮把目标、验收标准和回执交给验收模型，云端可能计费。通过或达到上限即结束，审批和异常暂停等待核对。'
  }
  $('#goalRoute').onchange()
}
function goalInput(){
  const route=$('#goalRoute').value
  return {action:'create',text:$('#goalText').value,route,model:route==='api'?$('#goalModel').value:$('#goalEngine').value.trim(),
    project:route==='api'?'':$('#goalPath').dataset.project,file:$('#goalFile').value.trim(),criteria:$('#goalCriteria').value,
    review:$('#goalJudge').value,limit:Number($('#goalLimit').value),minutes:Number($('#goalMinutes').value)}
}
function goalRows(goals=workspace.goals){
  return goals.map(g=>'<section class="card goal">'+item(esc(g.text.slice(0,65)),esc(g.project?routes[g.route][1]+' · '+g.project:apiLabel(g.model))+(g.review?' · 验收 '+esc(apiLabel(g.review)):'')+' · '+g.round+'/'+g.limit+' 轮 · '+(g.status==='active'?(g.phase==='done'?'等待下轮 · '+new Date(g.next).toLocaleString():jobNames[g.phase]||'等待委派'):g.status==='finished'?'已结束':'已暂停')+' '+esc(g.note),
    (g.last?btn('extraReceipt','最近回执','link',g.last):'')+
    (g.status==='active'?btn('extraPause','暂停','outline',g.id):g.status==='paused'&&(g.round<g.limit||g.phase==='queued')?btn('extraResume','继续','outline',g.id):'')+
    btn('extraRemove','移除','link',g.id))+'</section>').join('')
}
let browseInfo,browseURL
function freePreview(){
  if(browseURL)URL.revokeObjectURL(browseURL)
  browseURL=null
}
document.addEventListener('close',e=>{
  if(e.target!==document.querySelector('dialog')||!browseInfo)return
  freePreview()
  call('browseClose',browseInfo.token).catch(()=>{})
  browseInfo=null
},true)
async function previewInfo(info){
  if(!info)return
  freePreview()
  browseInfo=info
  const parent=info.name.split('/').slice(0,-1).join('/')
  dialog('只读预览','<div class="flex">'+(info.name?btn('extraRead',icon('arrow-left'),'outline',parent):'')+
    '<span class="grow clip" title="'+esc(info.p)+'">'+esc(info.p)+'</span>'+(info.name?btn('extraRelative','相对路径','outline'):'')+btn('extraPath','复制路径','outline')+'</div>'+
    (info.items?'<input id="fileFilter" placeholder="筛选当前目录 · '+info.total+' 项'+(info.total>1000?'，仅列前 1000 项':'')+'">':'')+
    '<div class="browse-pane formatted"></div>'+(info.partial?'<small>只显示前 256 KB</small>':''))
  const box=$('.browse-pane')
  if(info.items){
    const filter=$('#fileFilter')
    filter.oninput=()=>{
      box.innerHTML=info.items.filter(item=>item.title.toLowerCase().includes(filter.value.toLowerCase())).map(item=>
        btn('extraRead',icon(item.folder?'folder':'file-text')+esc(item.title),'browse-row',(info.name?info.name+'/':'')+item.title)).join('')||empty('没有可预览的文件')
      draw()
    }
    filter.oninput()
  }else if(info.image){
    const img=document.createElement('img')
    img.src=browseURL=URL.createObjectURL(new Blob([info.image]))
    box.append(img)
  }else if(/\.(md|markdown)$/i.test(info.name)){
    await loadMarkdown()
    paintMarkdown(box,info.text)
  }else box.innerHTML='<pre>'+esc(info.text)+'</pre>'
}
async function workAction(a,v){
  switch(a){
    case 'extraRelease':await call('jobAction',{id:v,action:'release'});return refreshJobs()
    case 'extraBrowse':return previewInfo(await call('browseStart'))
    case 'extraRead':{
      const info=browseInfo,next=await call('browseRead',{token:info.token,name:v})
      if(info===browseInfo&&modal.open)return previewInfo(next)
      return
    }
    case 'extraRelative':await call('copy',browseInfo.name.replaceAll('/','\\'));return notify('已复制相对预览根目录的路径')
    case 'extraPath':await call('copy',browseInfo.p);return notify('路径已复制')
    case 'extraDocker':return dialog('临时 Python · Docker','<p class="sub">需要本机 Docker Desktop 和已下载的 python:3.12-alpine 镜像。不联网、不挂载文件夹，128 MB 内存，最多 15 秒。请先核对代码。</p><textarea id="pythonCode" rows="8" maxlength="16000">'+esc(v||'print(sum(range(101)))')+'</textarea><pre id="pythonOutput"></pre>',btn('extraRun','在临时容器运行','primary'))
    case 'extraRun':{
      const box=$('#pythonOutput')
      box.textContent='容器启动中…'
      try{box.textContent=await call('python',$('#pythonCode').value)}catch(e){box.textContent=e.message}
      return
    }
    case 'extraGoal':return goalDialog(v)
    case 'extraProject':{
      const button=$('#goalPath'),p=await call('jobProject')
      if(p&&button.isConnected){
        button.textContent=p
        button.dataset.project=p
        if(view==='center')await refreshJobs()
      }
      return
    }
    case 'extraReceipt':{
      const j=await call('goalReceipt',v)
      return dialog('目标回执', '<pre class="task-output">'+esc([j.evaluation,j.note,j.answer].filter(Boolean).join('\n\n')||jobNames[j.status])+'</pre>')
    }
    case 'extraPause':case 'extraResume':case 'extraRemove':case 'extraCreate':{
      const action=a.slice(5).toLowerCase()
      const result=await call('goalChange',action==='create'?goalInput():{action,id:v})
      if(result===false)return
      modal.close()
      if(action==='create')notify('目标已加入任务中心')
      return view==='center'?refreshJobs():go('center')
    }
  }
}
