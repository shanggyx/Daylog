'use strict'
const maxFile=500*1024**2, maxVideo=1024**3
let drafts=[],saving=false
function sizeText(size){
  if(size===0)return '0 KB'
  if(size>=1024**3)return Number((size/1024**3).toFixed(2))+' GB'
  return size>=1048576?Number((size/1048576).toFixed(1))+' MB':Math.ceil(size/1024)+' KB'
}
function disposeDrafts(){
  for(const item of drafts)URL.revokeObjectURL(item.url)
  drafts=[]
}
function noteEditor(){
  disposeDrafts()
  dialog('新建随手记',`<input id="title" placeholder="记录一件完成的事" maxlength="500">
    <textarea id="body" placeholder="补充详情（可选）" maxlength="1500"></textarea>
    <div id="drop"><input hidden type="file" multiple id="files">
    ${btn('pickMedia',icon('paperclip')+'添加附件','outline')} <span class="sub">文件与图片 ≤ 500 MB，视频 ≤ 1 GB</span></div>
    <div id="drafts"></div><p class="sub" id="progress">${state.demo?'保存到个人空间，同时退出示例模式。':'附件仅存本机，模型只读取文字。'}</p>`,btn('saveNote','保存记录','primary'))
  $('#title').focus()
}
function preview(file,url){
  const src=esc(url)
  if(!/^(image\/(jpeg|gif|webp|png)|video\/(mp4|webm|quicktime))$/.test(file.type))
    return '<figure class="file-tile">'+icon('file-text')+'<figcaption class="clip">'+esc(file.name)+'</figcaption><span class="sub">'+sizeText(file.size)+'</span></figure>'
  return `<figure>${file.type.startsWith('video/')?'<video controls preload="metadata" src="'+src+'"></video>':'<img loading="lazy" src="'+src+'" alt="附件预览">'}<figcaption><span class="clip">${esc(file.name)}</span> · ${sizeText(file.size)}</figcaption></figure>`
}
function showDrafts(){
  $('#drafts').innerHTML=drafts.map(({file,url},i)=>'<div class="draft">'+preview(file,url)+btn('discardMedia',icon('x'),'',i)+'</div>').join('')
  draw()
}
function addFiles(files){
  if(!files.length||saving||!$('#drafts')||!modal.open)return
  for(const file of files){
    const video=file.type.startsWith('video/')||/\.(mp4|webm|mov|mkv|avi|m4v|flv|wmv|mpeg|3gp|ogv)$/i.test(file.name)
    if(!file.size||file.size>(video?maxVideo:maxFile)){notify(video?'单个视频须大于 0 且不超过 1 GB':'单个文件或图片须大于 0 且不超过 500 MB');continue}
    drafts.push({file,url:URL.createObjectURL(file)})
  }
  showDrafts()
}
document.addEventListener('change',e=>{
  if(e.target.id==='files'){addFiles(e.target.files);e.target.value=''}
})
document.addEventListener('dragover',e=>e.preventDefault())
document.addEventListener('drop',e=>{
  e.preventDefault()
  if(view==='chat'&&!modal.open){attach(e.dataTransfer.files);return}
  if(!modal.open&&!sessionInfo?.locked&&state&&!moving&&!switching&&e.dataTransfer.files.length)noteEditor()
  addFiles(e.dataTransfer.files)
})
document.addEventListener('paste',e=>{
  if(!e.clipboardData.files.length||sessionInfo?.locked||!state||switching||moving)return
  if(view==='chat'&&!modal.open){e.preventDefault();attach(e.clipboardData.files);return}
  if(!modal.open)noteEditor()
  if($('#drafts')){e.preventDefault();addFiles(e.clipboardData.files)}
})
document.addEventListener('cancel',e=>{if(saving)e.preventDefault()},true)
document.addEventListener('close',e=>{
  if(e.target!==modal)return
  disposeDrafts()
  for(const video of modal.querySelectorAll('video')){video.pause();video.removeAttribute('src');video.load()}
  if(!modal.open)modal.replaceChildren()
},true)
async function saveWithFiles(){
  if(saving)return
  const title=$('#title').value.trim()||drafts[0]?.file.name
  if(!title)throw Error('请填写标题或添加附件')
  const attachments=[],detail=$('#body').value,progress=$('#progress')
  saving=true
  try{
    for(const {file} of drafts){
      const head=new Uint8Array(await file.slice(0,512).arrayBuffer())
      const id=await call('mediaBegin',{name:file.name,size:file.size,head})
      attachments.push(id)
      const step=2*1024*1024
      for(let start=0;start<file.size;start+=step){
        const chunk=new Uint8Array(await file.slice(start,start+step).arrayBuffer())
        await call('mediaChunk',{id,chunk})
        progress.textContent='正在保存 '+attachments.length+' / '+drafts.length+' · '+Math.round((start+chunk.length)*100/file.size)+'%'
      }
    }
    await call('note',{title,detail,attachments})
  }catch(e){
    if(attachments.length)await call('mediaAbort',attachments)
    progress.textContent='未保存，请检查附件后重试'
    throw e
  }finally{saving=false}
  modal.close()
  resetRoutes();date=homeDate();unit='day'
  return go('home',false)
}
async function visitDialog(r){
  const web=state.sources[r.source],meta='<p class="muted">'+esc(r.name)+' · '+new Date(r.ts).toLocaleString('zh-CN')+'</p>'
  dialog(r.title,meta+'<div id="visitLoading" class="sub">正在读取网址…</div>')
  const anchor=$('#visitLoading')
  let href
  try{href=await call('visitRead',{id:r.id})}
  catch(e){anchor.textContent=e.message||'请重新加载浏览记录';return}
  if(!modal.open||!anchor.isConnected)return
  const open='<button class="tiny" id="visitOpen" title="在默认浏览器打开" aria-label="在默认浏览器打开">'+icon('arrow-up-right')+'</button>'
  const legacy='<p class="sub">旧副本只保存了域名。'+(web?.enabled?'重新同步后按原访问记录匹配网址。':'请先在「数据源」连接或恢复 '+esc(r.name)+'，再同步历史。')+'</p>'
  const preview='<div class="visit-card"><div class="flex"><b>网页预览</b>'+grow+'<button class="outline" id="visitPreview">'+icon('globe')+'加载预览</button></div><div class="sub" id="visitSummary" role="status">点击后访问原网站，仅提取公开标题和摘要，不带浏览器 Cookie。</div></div>'
  dialog(r.title,meta+'<div class="visit-url flex"><span class="grow" dir="ltr">'+esc(href||r.detail)+'</span>'+(href?open:'')+'</div>'+
    (!href?legacy:href.includes('REDACTED')?'<p class="sub">敏感参数已遮蔽，预览已停用。此链接可能需要重新登录。</p>':preview)+
    (r.disabled?'<p class="sub">来源已排除，当前不参与总结。</p>':r.omitted?'<p class="sub">此记录不参与总结。</p>':''),
    (!r.disabled?btn('omit',r.omitted?'恢复总结':'排除总结','outline',r.id):'')+
    (href?btn('copy',icon('link')+'复制网址','outline',href):web?.enabled?'<button id="visitRecover" class="primary">同步并补全网址</button>':'')+
    btn('copy',icon('copy')+'复制内容','outline',r.title+'\n'+(href||r.detail)))
  const args={id:r.id,href},recover=$('#visitRecover'),load=$('#visitPreview')
  if(href)$('#visitOpen').onclick=()=>call('visitOpen',args).catch(fail)
  if(load)load.onclick=async()=>{
    const summary=$('#visitSummary')
    load.disabled=true
    summary.textContent='正在读取网页…'
    try{
      const result=await call('visitPreview',args)
      summary.textContent=[result.title,result.summary].filter(Boolean).join('\n')
      load.hidden=true
    }catch(e){summary.textContent=e.message;load.disabled=false;load.textContent='重试'}
  }
  if(recover)recover.onclick=async()=>{
    recover.disabled=true
    recover.textContent='同步中…'
    try{
      const result=await call('syncOne',{id:r.source})
      generated.clear()
      await render()
      if(!modal.open||!recover.isConnected)return
      if(result.error)throw Error(result.error)
      const link=await call('visitRead',{id:r.id})
      if(!modal.open||!recover.isConnected)return
      if(!link)throw Error('同步完成，但原浏览记录中没有找到这次访问。')
      await visitDialog(r)
    }catch(e){if(modal.open&&recover.isConnected)fail(e)}
    finally{recover.disabled=false;recover.textContent='同步并补全网址'}
  }
}
function detailDialog(r){
  if(!state.demo&&['chrome','edge'].includes(r.source))return visitDialog(r)
  if(!state.demo&&rootType(r.source)==='folder')return originalDialog(r)
  const media=(r.attachments||[]).map(file=>'<div class="saved-file">'+preview({...file,type:file.mime},'daylog-media://local/'+sessionInfo.generation+'/'+file.id)+btn('saveAttachment',icon('download')+'另存为','outline',file.id)+'</div>').join('')
  dialog(r.title,`<p class="muted">${esc(r.name)} · ${new Date(r.ts).toLocaleString('zh-CN')}</p>
    <pre>${esc(r.detail||r.title)}</pre>${media}
    ${r.disabled?'<p class="sub">来源已排除，当前不参与总结。</p>':r.omitted?'<p class="sub">此记录不参与总结。</p>':''}`,
    (r.source==='note'&&!state.demo?btn('removeNote','删除','danger',r.id):'')+
    (!state.demo&&!r.disabled?btn('omit',r.omitted?'恢复总结':'排除总结','outline',r.id):'')+
    btn('copy',icon('copy')+'复制内容','outline',r.title+'\n'+r.detail))
  modal.querySelectorAll('.saved-file').forEach((node,index)=>{
    const img=node.querySelector('img')
    if(img)mountPhoto(img,{file:r.attachments[index],save:()=>node.querySelector('[data-do="saveAttachment"]').click()})
  })
}
let hour=new Date().getHours(),engine,modelJob=null,liveBusy=false,liveBudget=0
const generated=new Map()
const periods={live:'实时',hour:'小时',day:'日',week:'周',month:'月',year:'年'}
const engineNames={rules:'离线规则',local:'本地模型',cloud:'云端 API'}
function periodPicker(){
  const units='<div class="seg units">'+Object.keys(periods).map(k=>btn('unit',periods[k],unit===k?'sel':'',k)).join('')+'</div>'
  if(unit==='live')return units+'<span class="live sub">最近 60 分钟 · 每分钟同步</span>'
  const hours=unit==='hour'?'<select id="hour" aria-label="小时">'+Array.from({length:24},(_,i)=>'<option value="'+i+'" '+(i===hour?'selected':'')+'>'+pad(i)+':00</option>').join('')+'</select>':''
  return units+'<div class="dates">'+btn('shift',icon('chevron-left'),'','-1')+'<input type="date" id="date" aria-label="选择日期" value="'+date+'">'+hours+btn('shift',icon('chevron-right'),'','1')+'</div>'
}
function modelPanel(){
  const r=data.report,ai=generated.get(r.signature)
  return `<section class="card engine">
    <div class="flex">${badge('','sparkles','#de662b')}<div class="grow"><h3 class="clip">${engineNames[engine.mode]}${engine.model?' · '+esc(engine.model):''}</h3>
    <div class="sub">${engine.mode==='rules'?'使用本机规则汇总，支持切换本地模型或云端 API':engine.mode==='local'?'仅请求本机服务 · 不传图片和视频':'生成时向已配置的 API 发送活动标题、统计和随手记节选'}</div></div>
    ${btn('modelSettings',icon('settings-2')+'模型设置','outline')}
    ${modelJob?btn('cancelModel','停止生成','outline'):engine.mode!=='rules'&&r.count?btn('generate',icon('sparkles')+(ai?'重新生成':'生成总结'),'primary'):''}</div>
    ${unit==='live'&&engine.mode!=='rules'?'<div class="live-options">'+btn('liveToggle',liveBudget?'停止自动总结 · 剩余 '+liveBudget+' 次':'开始自动总结','outline')+'<span class="sub">仅在此页生效，有变化时才请求，最多 10 次</span></div>':''}
    ${modelJob?'<p class="sub section">正在整理记录，请稍候…</p>':''}
    ${ai?'<div class="ai-result prose">'+esc(ai.text)+'</div>':''}
  </section>`
}
function modelSettings(){
  if(activeChat())return notify('请先停止当前回复')
  dialog('模型设置','<div class="seg engine-tabs">'+Object.entries(engineNames).map(([k,v])=>btn('engineTab',v,k===engine.mode?'sel':'',k)).join('')+'</div><div id="modelForm"></div>',btn('testModel','测试连接','outline')+btn('saveModel','保存设置','primary'))

  engineTab(engine.mode)
}
function engineTab(mode){
  for(const b of modal.querySelectorAll('[data-do=engineTab]'))b.classList.toggle('sel',b.dataset.val===mode)
  modal.querySelector('[data-do=testModel]').hidden=mode==='rules'
  const prev=mode===engine.mode?engine:{},local=mode==='local'
  modal.querySelector('.saved-models')?.remove()
  if(mode!=='rules')$('#modelForm').insertAdjacentHTML('beforebegin',profilesPanel(mode))
  $('#modelForm').dataset.mode=mode
  $('#modelForm').innerHTML=mode==='rules'?'<p>在本机按时间与来源生成摘要，不请求任何模型服务。保存后启用离线规则，已保存的本地和云端模型仍可在各自的标签中管理。</p>':
    `<label>接口地址 · OpenAI 兼容<input id="apiBase" value="${esc(prev.base||(local?'http://127.0.0.1:11434/v1':'https://api.openai.com/v1'))}" spellcheck="false"></label>
    <label>模型名<div class="flex"><input id="modelId" list="modelNames" placeholder="${local?'选择本机已下载的模型':'服务商提供的模型 ID'}" value="${esc(prev.model)}">
    ${local?btn('listModels','读取模型','outline'):''}</div></label>
    <datalist id="modelNames"></datalist>
    <label class="audio-option"><input type="checkbox" id="modelAudio" ${prev.audio?'checked':''}> 支持音频输入 <small>仅适用于支持 input_audio 的模型，附件仍需单独选择</small></label>
    ${local?'':'<label>API Key<input id="secret" type="password" autocomplete="off" placeholder="'+(prev.hasKey?'已保存，地址未改时留空沿用':'输入密钥，仅加密保存在本机')+'"></label>'}
    <p class="sub">${local?'先按指南启动 '+btn("modelGuide","Ollama","guide","ollama")+' 或 '+btn("modelGuide","LM Studio","guide","studio")+'，加载本机模型后点击「读取模型」。默认端口分别为 11434 和 1234。':'请确认服务商可信。生成时会发送所选时段的代表记录与随手记文字，可能产生费用。密钥由系统加密保存。'} 测试只发送固定问候。填写不同模型名或地址可新增配置，保存相同模型可更新密钥。</p>`
  for(const field of [$('#apiBase'),$('#modelId')])if(field)field.oninput=()=>{$('#modelAudio').checked=false}
  draw()
}
function formValues(){
  return {mode:$('#modelForm').dataset.mode,base:$('#apiBase')?.value,model:$('#modelId')?.value,key:$('#secret')?.value,audio:$('#modelAudio')?.checked===true}
}
async function generateSummary(auto=false){
  if(modelJob||view!=='home'||!data.report.count||engine.mode==='rules')return
  const signature=data.report.signature
  if(auto&&generated.has(signature))return
  if(auto)liveBudget--
  const task={signature,unit,date,hour}
  modelJob=task
  updatePanel()
  try{
    const answer=await call('generate',task)
    if(modelJob===task&&data?.report?.signature===signature&&view==='home'){
      if(generated.size>30)generated.clear()
      generated.set(signature,answer)
    }
  }catch(e){liveBudget=0;notify(e.message)}
  finally{
    if(modelJob===task)modelJob=null
    updatePanel()
  }
}
function updatePanel(){
  const panel=$('.engine')
  if(panel&&view==='home'&&data?.report){panel.outerHTML=modelPanel();draw()}
}
function stopModels(){
  liveBudget=0
  if(modelJob){modelJob=null;call('cancelModel',{summary:true}).catch(fail)}
}
function liveView(){
  return !switching&&state&&unit==='live'&&(view==='home'||(view==='history'&&!filters.all))
}
async function liveRefresh(){
  if(!liveView()||liveBusy||modelJob||modal.open||document.hidden||view==='history'&&document.activeElement?.id==='query')return
  liveBusy=true
  const n=seq
  try{
    if(!state.demo){
      const results=await call('sync')
      if(results.some(item=>item.error))notify('部分来源同步失败，可在数据源查看')
    }
    if(n!==seq||!liveView()||modal.open)return
    await render(false,main.scrollTop)
    if(liveBudget&&liveView()&&view==='home')await generateSummary(true)
  }finally{liveBusy=false}
}
setInterval(()=>liveRefresh().catch(fail),60000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)liveRefresh().catch(fail)})
