'use strict'
let chatTarget='auto',moveSelection={},profilesCache=[]
const modelKey=cfg=>JSON.stringify([cfg.mode,cfg.base,cfg.model])
function modelOptions(){
  return profilesCache.map(cfg=>'<option value="'+esc(modelKey(cfg))+'" '+(modelKey(cfg)===modelKey(engine)?'selected':'')+'>'+esc(cfg.model)+' · '+esc(new URL(cfg.base).host)+'</option>').join('')
}
function modelChooser(){
  const ready=profilesCache.length>0
  const mode=engine.mode==='rules'?'':`<span class="model-kind">${icon(engine.mode==='cloud'?'cloud':'monitor')}${engineNames[engine.mode]}</span>`
  const picker=ready?`<label class="model-picker">${mode}<select aria-label="切换模型" id="chatModel" ${activeChat()?'disabled':''}>
    ${engine.mode==='rules'?'<option value="" disabled selected>切换模型</option>':''}${modelOptions()}</select></label>`:''
  return '<div class="flex chooser">'+picker+btn('modelSettings',icon('settings-2')+(ready?'管理模型':'连接模型'),'outline')+'</div>'
}
function profilesPanel(mode){
  return '<div class="saved-models">'+profilesCache.filter(p=>!mode||p.mode===mode).map(p=>{
    const id=modelKey(p)
    return '<div class="flex"><div class="grow"><b class="clip">'+esc(p.model)+'</b><div class="sub clip">'+esc(p.base)+'</div></div>'+(id===modelKey(engine)?'<span class="latest">使用中</span>':btn('useProfile','切换','outline',id))+(p.mode==='cloud'?btn('editApi','更换密钥','outline',id):'')+btn('removeProfile','删除','tiny danger',id)+'</div>'
  }).join('')+'</div>'
}
async function changeProfile(id,remove=false){
  if(activeChat())throw Error('请先停止当前回复')
  stopModels()
  engine=await call(remove?'profileRemove':'profileSelect',id)
  profilesCache=await call('profileList')
  generated.clear()
  if(modal.open)modal.close()
  await render()
  if(!remove||!profilesCache.some(p=>modelKey(p)===id))notify(remove?'配置已删除':'已切换到 '+engine.model)
}
function referenceMenu(){
  const sources=[['source:note','随手记']],tools=state.tools.map(([id,name])=>['tool:'+id,name])
  for(const [id,cfg] of Object.entries(state.sources)){
    if(!cfg.enabled)continue
    const p=state.plugins.find(p=>p.id===id)
    if(['file-copy','form','files'].includes(p?.adapter)||p?.adapter==='workflow'&&!p.chat)continue
    if(p?.kind==='tool')tools.push(['tool:'+id,p.name])
    else if(cfg.summarize!==false)sources.push(['source:'+id,state.labels[id]||p?.name||id])
  }
  const groups=[['引用范围',[['auto','自动引用记录'],['off','不引用'],['history','历史记录']]],['数据来源',sources],['工具与插件',tools]]
  if(!groups.some(([,opts])=>opts.some(([id])=>id===chatTarget)))chatTarget='auto'
  return '<select id="chatTarget" aria-label="调用历史和插件" title="自动引用会把识别到的工作记录附给当前模型。选择「不引用」可关闭。">'+groups.map(([label,opts])=>'<optgroup label="'+label+'">'+opts.map(([id,name])=>'<option value="'+esc(id)+'" '+(id===chatTarget?'selected':'')+'>'+esc(name)+'</option>').join('')+'</optgroup>').join('')+'</select>'
}
function chatDocument(){
  const text=$('#chatInput')?.value||''
  return !activeChat()&&!pendingChats().length&&!attached().length&&chatTarget==='auto'&&!libraryIntent.boundary(text)&&localDocument(text)
}
function paintLocalAction(){
  const button=$('.send-group .primary')
  if(!button)return
  const guide=localReview.chatPlan(),lookup=!guide&&library.shouldAsk(),local=guide||lookup||chatDocument()
  const kind=guide?.route||''
  if(!!local===button.classList.contains('local-launch')&&lookup===button.classList.contains('library-launch')&&kind===(button.dataset.local||''))return
  button.dataset.local=kind
  button.classList.toggle('local-launch',!!local)
  button.classList.toggle('library-launch',lookup)
  button.dataset.do=local||engine.mode!=='rules'?'sendChat':'modelSettings'
  button.innerHTML=guide?icon(kind==='reminder'?'bell':kind==='shelf'?'folder-open':'calendar-days')+(kind==='reminder'?'设置提醒':kind==='shelf'?'整理文件':'回顾工作'):lookup?icon('book-open')+'查资料':local?icon('folder-open')+'本机处理':engine.mode==='rules'?'配置模型':sendLabel()
  button.title=guide?guide.message:lookup?'只在本机查找，不调用模型':local?'不调用模型，转至任务中心查找或打开文档':''
  draw()
}
function chatControls(){
  return '<div class="flex compose-actions"><input type="file" multiple hidden id="chatPicker">'+btn('toggleMD','MD','tiny md-toggle')+actionIcon('attach','paperclip','添加附件或粘贴图片')+referenceMenu()+btn('voice',icon('mic')+'语音','tiny','chat')+btn('jobFromChat',icon('workflow')+(profilesCache.some(p=>p.mode==='cloud'&&modelKey(p)===intentKey())?'委派 · 云端分流':'自动委派'),'tiny')+
  '<div class="send-group">'+(activeChat()?actionIcon('stopChat','square','停止生成并暂停队列'):'')+
  (!composerBusy()&&engine.mode!=='rules'?actionIcon('queueSchedule','clock-3','定时发送'):'')+
  (composerBusy()?'':btn(engine.mode!=='rules'?'sendChat':'modelSettings',engine.mode!=='rules'?sendLabel():'配置模型','primary'))+'</div>'+'</div>'
}
function fileActions(t){
  return (t.files||[]).map(f=>fileChip(f)).join('')
}
function differentHost(active,turns){
  if(!active||engine.mode==='rules')return false
  const [mode,base]=JSON.parse(turns.at(-1)?.provider||active.provider)
  return mode!==engine.mode||base!==engine.base
}
function thresholdRow(){
  return item('容量提醒','任一类别达到阈值后提示清理或迁移。可设为 1% 至 100%。','<div class="flex"><input type="number" id="alpha" min="1" max="100" step="1" value="'+workspace.alpha+'"> % '+btn('setAlpha','保存','outline')+'</div>')
}
async function refreshWarning(){
  if(!sessionInfo||sessionInfo.locked||state?.demo)return
  const info=await call('storage')
  const node=$('#quotaWarning')
  if(!node)return
  node.hidden=!info.warnings.length
  if(!node.hidden){
    node.innerHTML=icon('hard-drive')+'<span class="grow">'+info.warnings.map(k=>k==='files'?'文件和图片':'视频').join('、')+'已达到 '+info.alpha+'% 的容量提醒阈值，建议清理附件或迁移数据。</span>'+btn('openDisk','查看存储','link')
    draw()
  }
}
function moveDialog(){
  moveSelection={}
  const field=(key,title)=>'<label>'+title+'<div class="flex"><input readonly id="'+key+'Dir" placeholder="请选择本机目录">'+btn('chooseDir','选择','outline',key)+'</div></label>'
  dialog('移动文件夹','<div class="transfer">'+field('source','源文件夹')+field('parent','目标父目录')+'<p class="sub" id="destination">整个文件夹将移动到目标目录下，同名文件夹不会被覆盖。</p></div>',btn('extendBuiltin',icon('workflow')+'编排步骤','link','transfer')+grow+btn('transfer','确认移动','primary'))
}
async function featureAction(a,v){
  switch(a){
    case 'useProfile':return changeProfile(v)
    case 'removeProfile':return changeProfile(v,true)
    case 'attach':if(!composerBusy())$('#chatPicker').click();return
    case 'detach':if(!composerBusy()){setAttachments(attached().filter((_,i)=>i!==Number(v)))}return
    case 'setAlpha':await call('threshold',Number($('#alpha').value));await render();notify('已更新容量提醒');return
    case 'openDisk':settingsTab='disk';return view==='settings'?render():go('settings')
    case 'chooseDir':{
      const dir=await call('pickTransfer',v)
      if(dir&&modal.open&&$('#'+v+'Dir')){
        moveSelection[v]=dir;$('#'+v+'Dir').value=dir
        if(moveSelection.source&&moveSelection.parent)$('#destination').textContent='移至 '+moveSelection.parent+'\\'+moveSelection.source.split('\\').pop()
      }
      return
    }
    case 'transfer':{
      if(moving)return
      if(!moveSelection.source||!moveSelection.parent)throw Error('请选择源文件夹与目标父目录')
      moving=true
      try{
        const to=await call('moveFolder',moveSelection)
        if(to){modal.close();notify('已移至 '+to)}
      }finally{moving=false}
      return
    }
  }
}
document.addEventListener('change',e=>{
  if(e.target.id==='chatModel')changeProfile(e.target.value).catch(err=>{e.target.value=engine.mode==='rules'?'':modelKey(engine);fail(err)})
  if(e.target.id==='chatTarget'){chatTarget=e.target.value;paintLocalAction()}
})
