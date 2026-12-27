'use strict'
const localReview=(()=>{
 const langs=['今天','昨天','前天','本周','上周','最近 7 天','本月','上月','今年','最近 1 小时']
 const risky=/(?:\bsk-[\w-]{12,}|\bAIza[\w-]{20,}|\bAQ\.[\w-]{16,}|BEGIN .*PRIVATE KEY|(?:password|api[ _-]?key|secret|token|密钥|口令|密码)\s*["']?\s*[:：=]\s*\S+)/i
 function chatPlan(){
  if(view!=='chat'||attached().length||chatTarget!=='auto')return null
  const text=$('#chatInput')?.value
  if(!text||text.includes('【工作回顾'))return null
  const g=TaskRouting.plan(text)
  return ['shelf','recap','reminder'].includes(g.route)?g:null
 }
 function open(guide={},target=''){
  if(modal.open)return
  const field=target==='chat'?$('#chatInput'):target==='center'?$('#jobText'):null
  const original=field?.value,thread=threadId,owner=sessionInfo.generation
  const chosen=guide.period||RecapIntent.parse(original||'今天')
  const options=[...new Set([chosen.label,...langs])]
  dialog('工作回顾',
   '<section id="recapBox"><div class="recapBar"><select id="recapPeriod" aria-label="时间范围">'+options.map(v=>'<option>'+esc(v)+'</option>').join('')+'</select>'+
   '<input type="date" id="recapDate" title="指定一天" aria-label="指定一天">'+
   '<input type="search" id="recapFilter" placeholder="筛选记录" aria-label="筛选工作记录" maxlength="120">'+
   '<button id="recapSearch" class="outline">查找</button></div>'+
   '<div id="recapInfo" role="status"></div><div id="recapSummary"></div><div id="recapRows"></div>'+
   '<div id="recapPages"><button id="recapPrev" class="tiny">上一页</button><span id="recapSelected"></span><button id="recapNext" class="tiny">下一页</button></div>'+
   '<div class="sub">仅查看本机允许参与总结的记录。活动记录不能证明工作已完成。勾选后只引用选中项。</div></section>',
   '<button id="recapCopy" class="outline" disabled>复制回顾</button>'+(field?'<button id="recapInsert" class="primary" disabled>插入草稿</button>':'')+
   '<button id="recapSource" class="outline">查看来源</button>')
  const box=$('#recapBox'),period=$('#recapPeriod'),day=$('#recapDate'),filter=$('#recapFilter')
  const source=$('#recapSource'),copy=$('#recapCopy'),insert=$('#recapInsert'),before=$('#recapPrev'),after=$('#recapNext')
  const more=$('#recapRows'),info=$('#recapInfo'),summary=$('#recapSummary'),pick=$('#recapSelected')
  const live=()=>box.isConnected&&modal.open&&sessionInfo.generation===owner
  let revision=0,result=null,page=0,loading=false,request=null
  const selected=new Map()
  const when=t=>new Date(t).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  function format(r){return when(r.ts)+' · '+r.name+' · '+r.title}
  function body(){
   const r=result?.report
   if(!r?.count)return ''
   const entries=selected.size?[...selected.values()]:r.sources.flatMap(g=>[g.name+' · '+g.count+' 条',...g.titles.map(t=>'  - '+t)])
   return '【工作回顾 · '+r.date+'】\n'+(selected.size?'选取 '+selected.size+' 条记录':r.summary)+'\n'+entries.join('\n')
  }
  function update(){
   const ready=!loading&&!!result?.report?.count
   copy.disabled=!ready
   if(insert)insert.disabled=!ready
   before.disabled=loading||!result||!page
   after.disabled=loading||!result||(page+1)*40>=result.total
   pick.textContent=ready?'第 '+(page+1)+' / '+Math.ceil(result.total/40)+' 页 · '+(selected.size?'已选 '+selected.size+' 条':'未勾选时使用分组摘要'):'暂无可引用记录'
   copy.textContent=selected.size?'复制选中内容':'复制回顾'
  }
  function invalidate(){
   revision++;loading=false;page=0;selected.clear();result=null
   more.replaceChildren();summary.replaceChildren();info.textContent='条件已更改，按 Enter 重新查找。';update()
  }
  async function loadPage(n=0){
   const current=++revision
   const isCurrent=()=>live()&&current===revision
   if(!n||!request){
    request=day.value?{unit:'day',date:day.value}:
     period.value===chosen.label?chosen:RecapIntent.parse(period.value)
   }
   if(request.error){
    invalidate();info.textContent=request.error
    day.focus()
    return
   }
   if(!n&&page===0)selected.clear()
   loading=true;update()
   info.textContent='正在汇总本机记录…'
   try{
    const active=await call('state')
    if(!isCurrent())return
    if(active.demo){
      more.replaceChildren();summary.replaceChildren();result=null
      info.textContent='目前只有示例数据。连接数据源或添加随手记后再回顾。'
      return
    }
    const data=await call('query',{...request,q:filter.value.trim(),page:n,history:false,included:true})
    if(!isCurrent())return
    if(result&&result.report.signature!==data.report.signature)selected.clear()
    result=data;page=n
    const r=result.report
    info.textContent=r.date+' · '+r.count+' 条活动 · '+r.days+' 天 · '+r.sources.length+' 个来源'
    summary.innerHTML=r.count?'<b>'+esc(r.summary)+'</b><div>'+r.sources.slice(0,6).map(g=>'<span>'+esc(g.name)+' '+g.count+'</span>').join('')+'</div>':'没有符合条件的工作记录。'
    more.innerHTML=data.rows.map((a,i)=>'<label><input type="checkbox" value="'+i+'" '+(selected.has(a.id)?'checked':'')+'><time>'+esc(when(a.ts))+'</time><span>'+esc(a.title)+'<small>'+esc(a.name)+'</small></span></label>').join('')
    more.scrollTop=0
   }catch(e){if(isCurrent()){result=null;info.textContent=e.message;summary.replaceChildren();more.replaceChildren()}}
   finally{if(isCurrent()){loading=false;update()}}
  }
  function reload(){invalidate();return loadPage()}
  period.onchange=()=>{day.value='';reload()}
  day.onchange=reload
  filter.oninput=invalidate
  filter.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();reload()}}
  $('#recapSearch').onclick=reload
  before.onclick=()=>loadPage(page-1)
  after.onclick=()=>loadPage(page+1)
  more.onchange=e=>{
   if(!result||loading)return
   const r=result.rows[Number(e.target.value)]
   if(!r)return
   if(e.target.checked)selected.set(r.id,format(r))
   else selected.delete(r.id)
   update()
  }
  async function extract(send){
   const v=revision,value=body()
   if(!value||loading||!live())return
   if(risky.test(value))return notify('包含疑似密钥或密码，请改选其他记录。')
   const latest=await call('query',{...request,q:filter.value.trim(),history:false,included:true})
   if(v!==revision||!live()||body()!==value)return
   if(latest.report.signature!==result.report.signature){
     invalidate();info.textContent='来源已变动，请重新查找后再引用。';return
   }
   if(!send){await call('copy',value);if(live())notify('已复制回顾');return}
   if(!field||!field.isConnected||field.disabled||field.value!==original||view!==target||
    (target==='chat'&&(thread!==threadId||composerBusy()||attached().length))||
    (target==='center'&&(approval||submitting||identifying)))return notify('输入已改变，请重新打开回顾。')
   const text=(original?.trim()?original.replace(/\s+$/,'')+'\n\n':'')+value+'\n\n'
   if(text.length>field.maxLength&&field.maxLength>0)return notify('内容过长，请减少选取的记录。')
   if(target==='chat')changeChatText(field,()=>{field.value=text})
   else{field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}))}
   modal.close();field.focus();field.setSelectionRange(text.length,text.length)
  }
  copy.onclick=()=>extract(false).catch(fail)
  if(insert)insert.onclick=()=>extract(true).catch(fail)
  source.onclick=()=>{modal.close();go('plugins')}
  loadPage()
 }
 function execute(g,target){
  if(g.route==='reminder')return DailyReminder.open(g.proposed)
  if(g.route==='shelf')return FileShelf.open(g.organize)
  if(g.route==='recap')return open(g,target)
 }
 return Object.freeze({chatPlan,open,execute})
})()
