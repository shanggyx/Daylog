'use strict'
const $=s=>document.querySelector(s), main=$('main'), modal=$('dialog')
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const icon=name=>'<i data-lucide="'+esc(name)+'"></i>'
const btn=(act,content,cls='',val='')=>`<button class="${cls}" data-do="${act}" data-val="${esc(val)}">${content}</button>`
const grow='<div class="grow"></div>'
const homeDate=()=>{const d=new Date();return [d.getFullYear(),pad(d.getMonth()+1),pad(d.getDate())].join('-')}
const pad=n=>String(n).padStart(2,'0')
const time=ts=>new Date(ts).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false})
const dateText=ts=>new Date(ts).toLocaleDateString('zh-CN',{month:'short',day:'numeric'})
const colors={git:['git-branch','#e96947'],code:['code-xml','#488de8'],chrome:['chrome','#2ba480'],edge:['globe','#2faec0'],note:['notebook-pen','#eba532'],folder:['folder','#9c77cf']}
const badge=(id,i,c)=>{const [name,tone]=colors[id]||[i||'puzzle',c||'#9871ce'];return `<span class="badge" style="--tone:${tone};--tint:${tone}17">${icon(name)}</span>`}
const empty=msg=>'<div class="empty">'+icon('inbox')+msg+'</div>'
const navList=[['history','history','历史记录'],['center','workflow','任务中心'],['chat','messages-square','AI 对话'],['tools','blocks','工具箱'],['plugins','database','数据源']]
let state,view='home',date=homeDate(),unit='day',data,seq=0,activeTool
let custom=null,detailPeriod={date,unit,hour,custom}
function currentPeriod(){
  return view==='history'?detailPeriod:{date,unit,hour,custom}
}
function setPeriod(changes){
  const next={...currentPeriod(),...changes}
  if(view==='history'){
    detailPeriod=next
    filters.page=0
  }else{
    date=next.date;unit=next.unit;hour=next.hour;custom=next.custom
  }
}
const filters={all:true,q:'',source:'',exact:false,page:0,included:false}
const approvalHosts=new Map()
async function call(action,arg,anchor){
  // A delayed preview belongs to the screen that started the request.
  const id=crypto.randomUUID()
  const host={anchor:anchor||(modal.open?$('#modalHeading'):main.firstElementChild)}
  approvalHosts.set(id,host)
  try{
    const result=await window.daylog.call(action,arg,sessionInfo?.generation,id)
    if(result.error)throw Error(result.error)
    return result.data
  }finally{
    host.clear?.()
    approvalHosts.delete(id)
  }
}
function inlineApproval({requestId:token,key,message,detail}){
  const host=approvalHosts.get(token),anchor=host?.anchor
  const answer=approved=>call('decideApproval',{token,key,approved}).catch(fail)
  const inDialog=anchor?.closest('dialog')
  if(!anchor?.isConnected||(inDialog&&!inDialog.open)||host.clear)return answer(false)
  const card=document.createElement('section')
  card.className='copy-preview inline-approval'
  card.setAttribute('role','group')
  card.setAttribute('aria-label',message)
  card.innerHTML='<div class="copy-heading">'+icon('shield-check')+'<strong>'+esc(message)+'</strong></div>'+
    '<div class="approval-detail">'+esc(detail)+'</div>'+
    '<div class="copy-footer"><div><button type="button" class="outline">取消</button>'+
    '<button type="button" class="primary">确认</button></div></div>'
  const observer=new MutationObserver(()=>{
    if(!anchor.isConnected||!card.isConnected||(inDialog&&!inDialog.open))decide(false)
  })
  const clear=host.clear=()=>{
    observer.disconnect()
    card.remove()
    delete host.clear
  }
  function decide(value){
    if(host.clear!==clear)return
    clear()
    answer(value)
  }
  card.querySelector('.outline').onclick=()=>decide(false)
  card.querySelector('.primary').onclick=()=>decide(true)
  const response=anchor.closest('.response')
  if(response)response.append(card)
  else if(inDialog)inDialog.querySelector(':scope > .actions').before(card)
  else anchor.prepend(card)
  observer.observe(inDialog||main,{childList:true,subtree:true,attributes:true,attributeFilter:['open']})
  draw()
  card.scrollIntoView({block:'nearest'})
}
function notify(message){
  const el=modal.open?modal.querySelector('.message'):$('#toast')
  el.textContent=message
  clearTimeout(el.timer)
  el.timer=setTimeout(()=>el.textContent='',3500)
}
function fail(e){
  const pending=main.querySelector('.record-loading')
  if(pending&&main.dataset.waiting===String(seq)){
    delete main.dataset.waiting
    pending.removeAttribute('aria-busy')
    pending.textContent='记录加载失败'
    pending.insertAdjacentHTML('beforeend',btn('retryHistory','重新加载','outline'))
  }
  notify(e.message||String(e))
}
function draw(){passwordControls();lucide.createIcons()}
modal.addEventListener('close',()=>{
  const secret=modal.querySelector('#secret')
  if(!modal.open&&secret)secret.value=''
})
function dialog(title,content,actions=''){
  // The top layer owns feedback while open. Do not leave a fragment of the
  // previous page's toast behind the modal or let it reappear on dismissal.
  const previous=$('#toast')
  clearTimeout(previous.timer)
  previous.textContent=''
  stopOriginal()
  disposePhotos()
  modal.innerHTML=`<div class="cardhead"><h2 id="modalHeading">${esc(title)}</h2>${grow}${actionIcon('dismiss','x','关闭对话框')}</div>${content}<div class="message" role="status"></div><div class="actions">${actions}</div>`
  modal.setAttribute('aria-labelledby','modalHeading')
  if(!modal.open)modal.showModal()
  draw()
}
function sidebar(){
  $('#nav').innerHTML=`<div class="brand"><img src="icon.png" alt=""><b>拾光</b><span>Daylog</span></div>
    ${btn('note',icon('plus')+'新建随手记<kbd>Ctrl + N</kbd>','new')}
    ${navList.map(([id,i,label],n)=>(n===3?'<small>管理</small>':'')+btn('nav',icon(i)+label+(id==='chat'?chatSignals():''),(id===view||id==='history'&&view==='home')?'active':'',id)).join('')}
    ${grow}
    ${btn('nav',icon('settings-2')+'设置',view==='settings'?'active':'','settings')}
    ${btn('nav',icon('history')+'更新日志<kbd>v'+releases[0].version+'</kbd>',view==='releases'?'active':'','releases')}
    <div class="local">${badge('','hard-drive','#54866a')}<div><b>本地存储</b><div class="sub">日记库与附件</div></div></div>`
  $('#mode').replaceChildren()
}
function dates(){return periodPicker()}
function heading(title,more=''){
  return '<div class="bar"><h1>'+title+'</h1>'+grow+more+'</div>'
}
const cardTitle=(title,more='')=>'<div class="cardhead"><h2>'+title+'</h2>'+grow+more+'</div>'
const syncBtn=()=>btn('sync',icon('refresh-cw')+'同步记录','outline')
function rows(items,full=false){
  return items.map((r,i)=>btn('detail',badge(rootType(r.source))+
    `<div class="grow"><b class="clip">${esc(r.title)}</b><div class="sub clip">${esc(r.name)}${r.attachments?.length?' · 附件 '+r.attachments.length:''}${r.disabled||r.omitted?' · 不参与总结':''}${r.detail?'　·　'+esc(r.detail):''}</div></div><span class="time">${full?dateText(r.ts)+' ':''}${time(r.ts)}</span>${icon('chevron-right')}`,'line',i)).join('')||empty('此处暂无活动')
}
function home(){
  const r=data.report,s=r.sources,when=new Date(date+'T00:00:00')
  return workBar('整体概览')+
  `<div class="hero">
    <div class="label flex">${icon('sunrise')}${unit==='day'?dateText(when)+'　星期'+'日一二三四五六'[when.getDay()]:unit==='live'?'<span class="live-time">'+esc(r.date)+'</span>':r.date}</div>
    <h2>${unit==='day'&&date===homeDate()?'今日工作摘要':({live:'实时工作摘要',hour:'小时工作摘要',day:'当日工作摘要',week:'本周工作摘要',month:'本月工作摘要',year:'年度工作摘要',custom:'自定义时段总结'})[unit]}</h2>
    <p>${esc(r.summary)}</p>
    <div class="flex">${r.count?btn('copyReport',icon('copy')+'复制摘要','primary')+btn('export',icon('download')+'导出 Markdown','outline'):btn('nav',(Object.keys(state.sources).length?'查看来源状态':'连接应用')+icon('arrow-up-right'),'primary','plugins')}</div>
  </div>
  ${rootOverview(s)}
  ${modelPanel()}
  <div class="grid">
    <div class="card">${cardTitle('最近活动　<span class="count">'+r.count+' 条</span>',btn('periodHistory','查看本期记录'+icon('chevron-right'),'link'))}
      ${rows(data.rows.slice(0,6),unit!=='day')}</div>
    <div class="stack">
      <div class="card">${cardTitle('来源分布',btn('nav','管理来源'+icon('chevron-right'),'link','plugins'))}
      ${!s.length?empty('本期没有参与总结的活动'): `<div class="distribution">${s.map(g=>'<div style="flex:'+g.count+';background:'+(colors[rootType(g.id)]?.[1]||'#9871ce')+'"></div>').join('')}</div>`+
      s.map(g=>`<button class="flex stat" data-do="periodHistory" data-val="${esc(g.id)}"><span class="dot" style="--tone:${colors[rootType(g.id)]?.[1]||'#9871ce'}"></span><span class="grow clip">${esc(g.name)}</span><span>${g.count} 条</span><span class="sub">${Math.round(g.count/r.count*100)}%</span>${icon("chevron-right")}</button>`).join('')}</div>
      <div class="card">${cardTitle('常用操作')}
      <div class="quick">${btn('note',icon('notebook-pen')+'随手记')}${btn('nav',icon('workflow')+'委派任务','','center')}${btn('nav',icon('message-circle')+'AI 对话','','chat')}</div></div>
    </div>
  </div>${r.count?reports():''}`
}
function loadingRecords(){
  return '<div class="record-loading sub" role="status" aria-busy="true"><span class="chat-working" aria-hidden="true"></span>正在加载记录…</div>'
}
function paintHistoryShell(){
  sidebar()
  main.classList.remove('chat-mode')
  const header=view==='history'?historyView(true):workBar('整体概览')+'<div class="card">'+loadingRecords()+'</div>'
  main.innerHTML='<div class="wrap">'+header+'</div>'
  draw()
}
function historyView(loading=false){
  return workBar('历史记录',true)+
    '<div class="flex filter-meta"><div class="seg">'+btn('scope','全部时间',filters.all?'sel':'','all')+btn('scope','按时段',!filters.all?'sel':'','period')+'</div>'+
    btn('includeFilter',icon(filters.included?'check-square':'square')+'只看参与总结的记录',filters.included?'participating outline':'outline')+grow+btn('resetFilters',icon('rotate-ccw')+'重置筛选','link')+'</div>'+
    (filters.all?'':periodRow(true))+
    `<div class="filter"><input type="search" id="query" placeholder="搜索标题、详情、应用名称" maxlength="150" value="${esc(filters.q)}">
    <div class="seg">${btn('exact','模糊搜索',!filters.exact?'sel':'','0')}${btn('exact','精确匹配',filters.exact?'sel':'','1')}</div>
    <select id="source"><option value="">全部来源</option>${Object.entries({...state?.labels,...Object.fromEntries((state?.plugins||[]).filter(p=>p.kind==='source').map(p=>[p.id,p.name]))}).map(([id,name])=>`<option value="${id}" ${filters.source===id?'selected':''}>${esc(name)}</option>`).join('')}</select></div>
    <div id="matches" class="card">`+(loading?loadingRecords()+'</div>':`${cardTitle('找到 '+data.total+' 条记录','<span class="sub">'+(filters.exact?'完整字段匹配，忽略大小写':'支持按顺序跳字搜索')+'</span>')}
    ${data.total?rows(data.rows,true):empty('没有符合条件的记录')+btn('resetFilters','清除筛选','outline')+btn('nav','管理数据源','link','plugins')}
    <div class="pager">${filters.page?btn('page','上一页','outline',-1):''}${data.total>40?'第 '+(filters.page+1)+' 页':''}${(filters.page+1)*40<data.total?btn('page','下一页','outline',1):''}</div></div>`)
}
function reports(){
  const r=data.report
  return `<details class="card recap"><summary>${esc(r.heading)} · ${r.days} 个活跃日 · 按来源查看</summary>
    ${r.sources.map(g=>`<div class="flex recap-item">${badge(g.id)}<div class="grow"><b>${esc(g.name)} · ${g.count} 条</b>
      <div class="prose muted">${g.titles.map(t=>'• '+esc(t)).join('\n')}</div></div>${btn('periodHistory','查看记录'+icon('chevron-right'),'link',g.id)}</div>`).join('')}</details>
      ${r.daily.length?'<h2 class="section">每日回顾</h2><div class="card">'+r.daily.map(b=>`<div class="flex recap-item"><span class="time">${b.date}　${b.count} 条</span><div class="grow prose">${esc(b.highlights.join('、'))}</div>${unit==='custom'?'':btn('onDay','查看'+icon('chevron-right'),'link',b.date)}</div>`).join('')+'</div>':''}
      <p class="sub section">按本地自然日统计，周一为每周第一天。每个来源展示最近 ${r.titlesPerSource} 个不同标题。</p>`
}
function toolkit(){
  const all=[['localShelf','整理文件','folder-open','按类型、月份或格式分组，支持撤销与可恢复移除'],['localRecap','工作回顾','calendar-days','选取时间和记录，生成本机摘要'],['dailyReminder','每日提醒','bell','按本机时间提醒，不调用模型'],['transfer','移动文件夹','folder-input','指定位置，由 Windows 完成移动'],['startup','开机自启','power','选择登录时启动的应用'],...state.tools]
  return toolManager()+'<div class="toolgrid">'+all.map(([id,t,i,d],n)=>btn('tool',badge('',i,['#ed682e','#528ae1','#349780','#9462d3'][n%4])+`<div class="grow"><h3>${esc(t)}</h3><div class="sub">${d}</div></div>`,'card',id)).join('')+'</div>'
}
const past=[],future=[]
let restoring=false
function position(){
  return {view,date,unit,hour,custom,detailPeriod,tab:settingsTab,thread:threadId,filters:{...filters},scroll:main.scrollTop}
}
function navButtons(){
  $('[data-do=back]').disabled=!past.length
  $('[data-do=forward]').disabled=!future.length
}
function remember(){
  past.push(position())
  if(past.length>80)past.shift()
  future.length=0
  navButtons()
}
function resetRoutes(){
  past.length=future.length=0
  navButtons()
}
function applyPosition(entry){
  settingsTab=entry.tab;threadId=entry.thread
  view=entry.view;date=entry.date||homeDate();unit=entry.unit;hour=entry.hour;custom=entry.custom||null
  detailPeriod=entry.detailPeriod?{...entry.detailPeriod,date:entry.detailPeriod.date||date}:{date,unit,hour,custom}
  Object.assign(filters,entry.filters)
  composing=false
  navButtons()
}
async function navigate(direction){
  const disk=document.querySelector('#diskAnalysis[open]')
  if(disk){if(direction==='back')disk.close();return}
  if(!sessionInfo||sessionInfo.locked||switching||restoring||moving)return
  if(modal.open){if(!saving&&direction==='back')modal.close();return}
  const [from,to]=direction==='back'?[past,future]:[future,past]
  if(!from.length)return
  stopModels()
  to.push(position())
  const entry=from.pop()
  applyPosition(entry)
  restoring=true
  try{await render(false,entry.scroll)}finally{restoring=false}
}
async function render(focus=false,scroll,keepComposer=false){
  clearTimeout(debounce)
  const n=++seq
  if(view==='history'||view==='home'){
    if(!state)paintHistoryShell()
    else setTimeout(()=>{
      if(n===seq&&main.dataset.waiting===String(n)&&!document.activeElement?.matches('input,textarea,select'))paintHistoryShell()
    },120)
    main.dataset.waiting=n
  }
  if(!engine){engine=await call('modelRead');profilesCache=await call('profileList')}
  if(n!==seq)return
  const st=await call('state')
  if(n!==seq)return
  if(state&&st.demo!==state.demo)resetRoutes()
  state=st
  DailyReminder.bind()
  applyTheme(st.theme)
  applyPanels(st.panelWidths)
  if(view==='plugins'){
    const counts=await call('sourceCounts')
    if(n!==seq)return
    sourceCounts=counts
  }
  if(['settings','chat','center'].includes(view)){
    const [extra]=await Promise.all([workspaceData(view),view==='chat'&&loadMarkdown()])
    if(n!==seq)return
    if(view==='chat'&&!extra.active)threadId=''
    workspace=extra
  }
  if(view==='history'&&filters.source&&!Object.hasOwn(st.labels,filters.source)&&!st.plugins.some(p=>p.id===filters.source))filters.source=''
  if(['home','history'].includes(view)){
    const result=await call('query',{...currentPeriod(),history:view==='history',...(view==='history'?filters:{previewRows:6})})
    if(n!==seq)return
    if(view==='history'&&filters.page>0&&!result.rows.length){
      filters.page=Math.max(0,Math.ceil(result.total/40)-1)
      return render(focus,scroll)
    }
    data=result
  }
  delete main.dataset.waiting
  const search=main.querySelector('#query:focus')
  sidebar()
  main.classList.toggle('chat-mode',view==='chat')
  const enteringCenter=view==='center'&&!$('#jobText')
  const preserve=view==='center'?refreshTaskEditor():keepComposer&&view==='chat'&&refreshConversation()
  if(!preserve)main.innerHTML='<div class="wrap">'+({home,center:centerView,chat:chatView,settings:settingsView,releases:releaseView,history:historyView,tools:toolkit,plugins:pluginView})[view]()+'</div>'
  if(document.body.classList.contains('preview-only'))for(const row of main.querySelectorAll('.line'))row.disabled=true
  draw()
  updateChatBadge()
  if(view==='chat'){mountChat(preserve);seeChat()}
  centerMount()
  if(enteringCenter&&!modal.open)$('#jobText').focus({preventScroll:true})
  refreshWarning().catch(fail)
  if(scroll!==undefined)main.scrollTop=scroll
  scheduleLiveView()
  if((focus||search)&&$('#query')){const input=$('#query');input.focus();input.setSelectionRange(input.value.length,input.value.length)}
}
function go(id,save=true,keepFilters=false){
  if(save&&id===view){
    if(id==='history')$('#query')?.focus()
    return
  }
  stopModels()
  if(save)remember()
  composing=false
  view=id;main.scrollTop=0
  if(view==='history'&&!keepFilters) Object.assign(filters,{q:'',page:0,source:'',all:true,included:false})
  return render(view==='history')
}
function startupDialog(items){
  dialog('开机自启',`<p class="muted">当前 Windows 用户登录时运行。只管理通过拾光添加的程序。</p>${items.map(a=>`<div class="line"><div class="grow"><p class="prose">${esc(a.target)}</p>${a.exists?'':'<span class="danger">文件已失效</span>'}</div>${btn('removeAuto','移除','outline',a.target)}</div>`).join('')||empty('尚未添加启动应用')}`,btn('extendBuiltin','编排自启清单','link','startup')+grow+btn('addAuto',icon('plus')+'选择应用','primary'))
}
async function act(a,v){
  if(a==='library')return library.open()
  if(a==='dailyReminder')return DailyReminder.open()
  if(a==='dailyIgnore')return DailyReminder.ignore()
  if(a==='localRecap')return localReview.open({},view==='chat'?'chat':'')
  if(a==='localShelf'||a==='localRemove')return FileShelf.open({mode:a==='localRemove'?'trash':'type'})
  if(a.startsWith('extra')){
    if(voiceSession)voiceSession.cancel()
    return extraAction(a,v)
  }
  if(a.startsWith('queue'))return queueAction(a,v)
  if(queueBusy()&&['logout','register','moveData','editProfile'].includes(a))return notify('请先处理 AI 对话中的排队消息')
  if(voiceSession&&['logout','register','note','modelSettings','account','nav','newChat','selectThread','jobFromChat'].includes(a))voiceSession.cancel()
  if(chatJobs.size&&['logout','register','account','moveData','editProfile'].includes(a))return notify('请先停止对话生成或等待回复完成')
  switch(a){
    case 'min':case 'max':case 'close':return call(a)
    case 'back':case 'forward':return navigate(a)
    case 'savedLogin':return switchAccount('useSaved',{name:v})
    case 'cancelFinger':return call('cancelFinger')
    case 'fingerSettings':return call('fingerSettings')
    case 'fingerHelp':return dialog('启用指纹登录','<p class="muted">本机还没有绑定指纹的拾光账户。先用密码或快捷登录进入拾光，点击右上角头像 → 绑定指纹，再按提示验证密码并触摸指纹识别器。</p>',btn('dismiss','知道了','primary'))
    case 'resetPage':return resetPage()
    case 'loginPage':return loginPage()
    case 'recoveryDialog':return recoveryDialog()
    case 'rememberSettings':return rememberDialog()
    case 'forgetPassword':sessionInfo=await call(a);break
    case 'retryHistory':return render()
    case 'loadSaved':case 'loadOverview':{
      const n=seq
      paintHistoryShell()
      try{await call('loadSaved',v?{id:v}:{});generated.clear()}
      finally{if(n===seq)await render()}
      return
    }
    case 'moreRoots':{
      const result=await call('addRoot',{key:v})
      if(result&&modal.open&&modal.querySelector('[data-do="moreRoots"]')?.dataset.val===v)
        confirmConnection(result,'folder',{files:$('#collectFiles')?.checked,repos:[...modal.querySelectorAll('.repo-choice:checked')].map(b=>b.nextElementSibling.textContent),tree:$('#recursiveRoots')?.checked,sync:$('#syncRoots').checked})
      return
    }
    case 'addRoot':{
      const result=await call('addRoot',v)
      if(result)confirmConnection(result,v)
      return
    }
    case 'chooseSource':{
      const result=await call('enable',{id:v,enabled:true,custom:true})
      if(result?.confirm)confirmConnection(result,v)
      return
    }
    case 'authorizeSource':{
      const result=await call('connectSource',$('#syncRoots')?{key:v,files:$('#collectFiles')?.checked!==false,repos:[...modal.querySelectorAll('.repo-choice:checked')].map(b=>Number(b.value)),sync:$('#syncRoots').checked,recursive:!!$('#recursiveRoots')?.checked}:$('#sourceProfile')?{key:v,index:Number($('#sourceProfile').value)}:v)
      generated.clear();modal.close()
      const failed=Array.isArray(result)?result.filter(s=>s.error).length:0
      notify(Array.isArray(result)?'同步成功 '+(result.length-failed)+' 个来源'+(failed?'，失败 '+failed+' 个，请在管理来源中查看':''):'已连接，按需点击同步')
      break
    }
    case 'composeSteps':return workflowEditor(v)
    case 'copyFlow':return copyWorkflow()
    case 'runWorkflow':return runWorkflow(v)
    case 'saveFlow':{
      const name=await call('saveWorkflow',{id:v,...$('#flowEditor').read()})
      modal.close()
      notify(name+' 已保存')
      break
    }
    case 'newFileTool':return fileToolDialog()
    case 'copyFileSpec':return copyFileSpec()
    case 'pickToolPath':return pickFileLocation(v)
    case 'executeFileTool':return executeFileTool(v)
    case 'saveFileTool':{
      const name=await call(v?'editTool':'createFileTool',{id:v,...fileArguments()})
      modal.close()
      notify(name+(v?' 已保存':' 已添加并启用'))
      break
    }
    case 'editTool':return editToolDialog(v)
    case 'saveTool':{
      const name=await call('editTool',{id:v,spec:readToolEdit()})
      modal.close()
      notify(name+' 已保存')
      break
    }
    case 'installTool':case 'updateTool':{
      const name=await call(a,{id:v})
      if(name&&modal.open)modal.close()
      if(name)notify(name+(a==='installTool'?' 已启用':' 已更新'))
      break
    }
    case 'switchUser':return openSwitch()
    case 'account':return openAccount()
    case 'register':return openRegistration()
    case 'logout':return switchAccount('logout')
    case 'dismiss':if(!switching)modal.close();return
    case 'nav':return go(v,true,view==='home'&&v==='history')
    case 'rescan':case 'syncTop':case 'syncTree':case 'syncOne':{
      const result=await call(a==='rescan'?'syncOne':a==='syncTop'?'syncTree':a,{id:v,force:a==='rescan',recursive:a!=='syncTop'})
      generated.clear();notify(result.error||(result.incremental?'增量同步完成 · '+result.changed+' 个新增或修改文件':'已读取 '+result.count+' 条记录'));break
    }
    case 'loadSource':case 'sourceHistory':
      if(a==='loadSource'){await call('loadSaved',{id:v});generated.clear()}
      remember();view='history';main.scrollTop=0
      Object.assign(filters,{source:v,q:'',exact:false,all:true,included:false,page:0});break
    case 'resetFilters':
      remember();Object.assign(filters,{q:'',source:'',exact:false,all:true,included:false,page:0});break
    case 'includeFilter':remember();filters.included=!filters.included;filters.page=0;break
    case 'now':stopModels();remember();setPeriod({date:homeDate(),hour:new Date().getHours()});break
    case 'saveAttachment':if(await call('saveAttachment',{id:v}))notify('附件已另存');return
    case 'note':return noteEditor()
    case 'pickMedia':return $('#files').click()
    case 'discardMedia':URL.revokeObjectURL(drafts.splice(Number(v),1)[0].url);return showDrafts()
    case 'saveNote':return saveWithFiles()
    case 'search':
      if(view==='history'&&(!filters.all||filters.included||filters.source)){remember();Object.assign(filters,{all:true,included:false,source:'',page:0});await render(true)}
      else if(view!=='history')await go('history')
      return $('#query')?.focus()
    case 'unit':
      if(v==='custom')return periodDialog()
      if(currentPeriod().unit===v)return
      stopModels();remember()
      const fromLive=currentPeriod().unit==='live'
      setPeriod(fromLive&&v==='hour'?{unit:v,date:homeDate(),hour:new Date().getHours()}:{unit:v})
      if(v==='live')return render()
      break
    case 'applyPeriod':case 'periodNow':{
      const input=$('#durationAmount'),n=seq
      const value=a==='periodNow'?{...currentPeriod().custom,end:Date.now()}:readDuration()
      await call('shift',{unit:'custom',custom:value})
      if(n!==seq||(a==='applyPeriod'&&(!modal.open||input!==$('#durationAmount'))))return
      stopModels();remember();setPeriod({unit:'custom',custom:value})
      if(modal.open)modal.close()
      break
    }
    case 'shift':{
      const n=seq,next=await call('shift',{...currentPeriod(),offset:Number(v)})
      if(n!==seq)return
      stopModels();remember();setPeriod({date:next.first,hour:next.hour});break
    }
    case 'onDay':case 'periodHistory':
      stopModels();remember()
      detailPeriod={date,unit,hour,custom}
      if(a==='onDay'){detailPeriod.date=v;detailPeriod.unit='day';v=''}
      if(unit==='live')detailPeriod={date,hour,unit:'custom',custom:data.period.snapshot}
      view='history';main.scrollTop=0;Object.assign(filters,{source:v||'',q:'',included:true,all:false,page:0});break
    case 'showAll':remember();filters.included=false;filters.page=0;break
    case 'scope':if(filters.all===(v==='all'))return;remember();filters.all=v==='all';filters.page=0;break
    case 'exact':if(filters.exact===(v==='1'))return;remember();filters.exact=v==='1';filters.page=0;return render(true)
    case 'page':remember();filters.page+=Number(v);main.scrollTop=0;break
    case 'detail':return detailDialog(data.rows[v])
    case 'omit':await call(a,{id:v,omit:!data.rows.find(r=>r.id===v)?.omitted});generated.clear();modal.close();break
    case 'includeSource':await call(a,{id:v,include:state.sources[v].summarize===false});generated.clear();break
    case 'editApi':return editApi(v)
    case 'cloudList':return modelSettings(false,'cloud')
    case 'addApi':return modelSettings(true)
    case 'modelSettings':return modelSettings()
    case 'engineTab':return engineTab(v)
    case 'listModels':return listModels()
    case 'testModel':{
      const form=$('#modelForm'),values=formValues()
      const current=()=>modal.open&&form===$('#modelForm')&&JSON.stringify(values)===JSON.stringify(formValues())
      try{await call('modelTest',values)}
      catch(e){if(current())throw e;return}
      if(current())notify('连接成功，模型已返回文字')
      return
    }
    case 'saveRulesOnly':{
      await call('rulesSave',$('#ruleText').value)
      modal.close()
      await render()
      return notify('已保存离线规则，当前模型保持不变')
    }
    case 'saveModel':{
      const values=formValues()
      if(!values.editId)stopModels()
      engine=await call('modelSave',values)
      profilesCache=await call('profileList')
      if(!values.editId)generated.clear()
      modal.close()
      if(values.editId)notify(values.key.trim()?'已更新该模型的 API Key':'已更新音频输入设置')
      break
    }
    case 'generate':return generateSummary()
    case 'approveCopy':case 'declineCopy':case 'approveCloud':case 'declineCloud':return decideChatApproval(v,a.startsWith('approve'))
    case 'cancelModel':stopModels();updatePanel();return
    case 'liveToggle':
      if(liveBudget){stopModels();updatePanel();return}
      liveBudget=10;updatePanel();return generateSummary(true)
    case 'removeNote':return reviewRemoval(a,v)
    case 'copy':case 'copyReport':await call('copy',a==='copy'?v:markdown());return notify('已复制')
    case 'export':if(await call(a,{date:data.period.first,text:markdown()}))notify('已导出');return
    case 'toggle':{
      generated.clear()
      const result=await call('enable',{id:v,enabled:!state.sources[v]?.enabled})
      if(result?.confirm)return confirmConnection(result,v)
      if(result?.error)notify(result.error)
      break
    }
    case 'clearArchive':case 'clear':case 'uninstall':return reviewRemoval(a,v)
    case 'applyRemoval':case 'stopSource':case 'keepData':return removalAction(a)
    case 'install':{const name=await call(a);if(name){if(modal.open)modal.close();notify(name+' 已安装，请在对应页面启用')};break}
    case 'sync':{
      stopModels()
      if(state?.demo&&view!=='plugins'){notify('请先启用数据源');return go('plugins')}
      const result=await call(a)
      if(!result.length){notify('请先启用数据源');return go('plugins')}
      const errors=result.filter(s=>s.error)
      generated.clear();notify(errors.length?errors.length+' 个来源同步失败，请在数据源查看':'同步完成');break
    }
    case 'runForm':{
      const panel=$('#recipeForm'),output=$('#output')
      const values=[...panel.querySelectorAll('input,textarea,select')].map(input=>input.value)
      output.value='正在处理…'
      try{output.value=await call('runForm',{id:v,values})}
      catch(e){output.value='';if(panel.isConnected&&modal.open)throw e}
      return
    }
    case 'builtinChain':return builtinDialog(v.split(','))
    case 'extendBuiltin':{
      const panel=$('#builtinRun')
      return workflowEditor('',{ids:v?[v]:panel.steps,file:panel?.source!==undefined})
    }
    case 'clearToolFile':return clearToolFile()
    case 'saveChatTool':{
      const turn=workspace.turns.find(t=>t.num===Number(v))
      if(turn?.label?.startsWith('内置工具#')&&await call('saveToolText',{turn:turn.num,ids:turn.label.slice(5).split(',')}))notify('完整结果已另存')
      return
    }
    case 'loadToolFile':return loadToolFile()
    case 'saveToolResult':return saveToolResult()
    case 'tool':{
      if(v==='localShelf'||v==='localRecap'||v==='dailyReminder')return act(v)
      const p=state.plugins.find(p=>p.id===v)
      if(p&&!state.sources[v]?.enabled)return notify('请先在工具箱启用该工具')
      if(p?.adapter==='workflow')return workflowRunDialog(p)
      if(p?.adapter==='form')return recipeForm(p)
      if(['files','file-copy'].includes(p?.adapter))return fileToolDialog(p,true)
      if(v==='transfer')return moveDialog()
      if(v==='startup')return startupDialog(await call('autoList'))
      if(!p)return builtinDialog([v])
      activeTool=v
      dialog(p.name,'<textarea id="input" maxlength="100000" placeholder="输入待处理文本"></textarea><textarea id="output" readonly placeholder="处理结果"></textarea>',btn('copyOutput','复制结果','outline')+btn('run','运行','primary'))
      return $('#input').focus()
    }
    case 'run':{
      const panel=$('#builtinRun')
      if(panel)return runBuiltinPanel(panel)
      const out=$('#output'),text=$('#input').value
      out.value=''
      const result=await call('run',{id:activeTool,text})
      if(out.isConnected&&text===($('#input')?.value||''))out.value=result
      return
    }
    case 'copyOutput':return act('copy',$('#output').value)
    case 'addAuto':return startupDialog(await call('autoAdd'))
    case 'removeAuto':return startupDialog(await call('autoRemove',v))
    default:if(a.startsWith('job')||a==='voice')return centerAction(a,v);return workspaceAction(a,v)
  }
  return render()
}
function markdown(){
  const r=data.report,ai=generated.get(r.signature)
  return (state.demo?'> 示例数据\n\n':'')+(ai?'## 模型总结\n\n'+ai.text.split('\n').map(s=>'    '+s).join('\n')+'\n\n':'')+r.markdown
}
document.addEventListener('click',e=>{
  const b=e.target.closest('button[data-do]')
  if(!b)return
  if(switching&&b.dataset.do==='dismiss')modal.querySelector('.finger-prompt:not([hidden]) [data-do=cancelFinger]')?.click()
  if((switching||restoring||saving||moving)&&!['min','max','close','cancelUpdate','cancelFinger'].includes(b.dataset.do))return
  if(['back','forward'].includes(b.dataset.do)){navigate(b.dataset.do).catch(fail);return}
  const previous=b.innerHTML
  if(['sync','rescan','syncOne','syncTree','syncTop'].includes(b.dataset.do))b.textContent='同步中…'
  if(b.dataset.do==='checkUpdate')b.textContent='正在检查…'
  b.disabled=true
  act(b.dataset.do,b.dataset.val).catch(fail).finally(()=>{b.disabled=false;if(['sync','rescan','syncOne','syncTree','syncTop','checkUpdate'].includes(b.dataset.do))b.innerHTML=previous})
})
document.addEventListener('change',e=>{
  if(e.target.id==='date'&&e.target.value){stopModels();remember();setPeriod({date:e.target.value})}
  else if(e.target.id==='hour'){stopModels();remember();setPeriod({hour:Number(e.target.value)})}
  else if(e.target.id==='source'){remember();filters.source=e.target.value}
  else return
  if(view==='history')filters.page=0
  render().catch(fail)
})
let debounce,composing=false
async function updateMatches(n){
  if(n!==seq||view!=='history'||composing)return
  if(!state)return render(true)
  const result=await call('query',{...currentPeriod(),history:view==='history',...filters})
  if(n!==seq||view!=='history'||composing)return
  data=result
  delete main.dataset.waiting
  const fragment=document.createElement('template')
  fragment.innerHTML=historyView()
  $('#matches').replaceWith(fragment.content.querySelector('#matches'))
  scheduleLiveView()
  draw()
}
function searchChanged(e){
  if(e.target.id!=='query')return
  clearTimeout(debounce)
  const n=++seq
  if(composing||e.isComposing)return
  filters.q=e.target.value
  filters.page=0
  debounce=setTimeout(()=>updateMatches(n).catch(fail),220)
}
document.addEventListener('compositionstart',e=>{
  if(e.target.id==='query'){composing=true;seq++;clearTimeout(debounce)}
})
document.addEventListener('compositionend',e=>{composing=false;searchChanged(e)})
document.addEventListener('input',searchChanged)
document.addEventListener('keydown',e=>{
  if(!sessionInfo||sessionInfo.locked||switching||restoring||saving||moving||e.isComposing)return
  if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault()
    if(!e.repeat)navigate(e.key==='ArrowLeft'?'back':'forward').catch(fail)
    return
  }
  if(state?.demo&&view==='home')return
  if(e.ctrlKey&&!modal.open&&['KeyK','KeyN'].includes(e.code)){
    e.preventDefault();act(e.code==='KeyK'?'search':'note').catch(fail)
  }
})
start().catch(fail)
