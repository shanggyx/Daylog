'use strict'
function showRuleEditor(form){
  const json=r=>JSON.stringify(r,null,2)
  const fields={summaryTemplate:'摘要句式',itemTemplate:'重点句式',sourceOrder:'来源排序',maxSources:'重点来源数',titleLength:'标题长度',titlesPerSource:'每个来源的标题数',dailyHighlights:'每日回顾条数',priority:'来源权重',emptyText:'无记录提示'}
  const draft=form.ruleDraft??={text:json(state.offlineRules),goal:'',provider:modelKey(engine)}
  const active=()=>modal.open&&box.isConnected
  const available=profilesCache.some(p=>modelKey(p)===draft.provider)
  const models=profilesCache.map(p=>'<option value="'+esc(modelKey(p))+'" '+(modelKey(p)===draft.provider?'selected':'')+'>'+
    esc(engineNames[p.mode]+' · '+p.model+' · '+new URL(p.base).host)+'</option>').join('')
  const save=modal.querySelector('[data-do=saveModel]')
  save.textContent=engine.mode==='rules'?'保存规则':'保存并启用离线'
  if(engine.mode!=='rules'){
    save.classList.replace('primary','outline')
    save.insertAdjacentHTML('afterend',btn('saveRulesOnly','仅保存规则','primary'))
  }
  const control=(id,title,cls='link')=>'<button id="'+id+'" class="'+cls+'">'+title+'</button>'
  form.innerHTML=`<div id="offlineEditor">
    <div class="rule-column">
      <div class="flex"><label for="ruleText"><b>摘要规则 · JSON</b></label>${grow}
        ${control('ruleFormat','格式化')}${control('ruleDefault','恢复默认')}</div>
      <textarea id="ruleText" aria-describedby="ruleStatus" autocomplete="off" spellcheck="false"></textarea>
      <div class="sub" role="status" id="ruleStatus"></div>
      <details class="rule-help"><summary>字段说明与可用占位符</summary>
        <p><b>summaryTemplate</b>　{时段} {日期} {记录数} {来源数} {活跃天数} {重点}</p>
        <p><b>itemTemplate</b>　{来源} {动作} {标题} {条数}</p>
        <p><b>sourceOrder</b>　count 按数量，recent 按最近，priority 按优先级。</p>
        <p><b>maxSources</b>　重点来源数 0–12　<b>titleLength</b>　标题长度 1–120</p>
        <p><b>titlesPerSource</b>　展开每个来源时显示的标题数 1–12</p>
        <p><b>dailyHighlights</b>　每日回顾条数 0–8，0 关闭</p>
        <p><b>priority</b>　来源权重 0–9，每日回顾选最高权重的来源。<br>note 随手记，folder 文件夹，git 提交，chrome 和 edge 浏览器。</p>
        <p><b>emptyText</b>　无记录时显示的文字。version 固定为 1。</p>
      </details>
    </div>
    <div class="rule-column">
      <div class="flex"><b>本机预览</b>${grow}${control('rulePeriod','预览当前时段')}</div>
      <section id="ruleExample" aria-live="polite"></section>
      <div class="rule-assist"><b>${icon('sparkles')}用 AI 修改</b>
        ${models?`<select aria-label="辅助模型" id="ruleProvider"><option value="" ${available?'':'selected'} disabled>选择辅助模型</option>${models}</select>
        <textarea id="ruleGoal" aria-label="修改要求" maxlength="1000" placeholder="例如，优先展示随手记，每天保留 3 条重点"></textarea>
        <div class="flex"><span class="sub">仅发送规则和修改要求<br>不含历史记录或预览</span>${grow}${control('ruleAsk','生成建议','outline')}</div>`:
          '<p class="sub">先添加本地模型或云端 API，即可用一句话修改规则。</p>'+btn('engineTab','配置本地模型','outline','local')+btn('addApi','添加 API 模型','outline')}
      </div>
      <section id="ruleChange" hidden></section>
    </div>
  </div><div class="sub">摘要在本机生成。${engine.mode==='rules'?'当前已启用离线规则。':'仅保存规则会保留当前模型，启用离线后可随时切回。'}</div>`
  const box=$('#offlineEditor'),editor=$('#ruleText'),status=$('#ruleStatus'),example=$('#ruleExample'),change=$('#ruleChange')
  const ask=$('#ruleAsk'),provider=$('#ruleProvider'),goal=$('#ruleGoal')
  const writes=[...modal.querySelectorAll('[data-do=saveModel],[data-do=saveRulesOnly]')]
  let pending=false,revision=0,timer
  function controls(){
    for(const b of writes)b.disabled=pending||!change.hidden
    if(ask)ask.disabled=pending||!change.hidden||!provider.value||!goal.value.trim()
    for(const e of [editor,provider,goal,$('#ruleFormat'),$('#ruleDefault')])if(e)e.disabled=pending||!change.hidden
  }
  async function preview(period=false){
    const key=++revision
    clearTimeout(timer)
    const text=editor.value
    try{
      const r=await call('rulesPreview',{text,period:period?currentPeriod():null})
      if(!active()||key!==revision)return
      status.textContent=text===json(state.offlineRules)?'规则有效 · 已保存':'规则有效 · 尚未保存'
      status.classList.remove('danger')
      example.innerHTML='<div class="sub">'+(period?esc(r.date):'示例周报 · 模拟数据')+'</div><p>'+esc(r.summary)+'</p>'+
        (r.first?'<div class="sub">'+esc(r.first.name)+' · '+esc(r.first.titles.join('、'))+'</div>':'')+
        (r.highlights?.length?'<div class="sub">每日回顾 · '+esc(r.highlights.join('、'))+'</div>':'')
    }catch(e){
      if(!active()||key!==revision)return
      status.textContent=e.message
      status.classList.add('danger')
      example.textContent='请检查规则后重新预览'
    }
  }
  function update(text){
    draft.text=editor.value=text
    change.hidden=true
    controls()
    preview()
  }
  editor.value=draft.text
  editor.oninput=()=>{
    draft.text=editor.value
    revision++
    clearTimeout(timer)
    status.textContent='校验中…'
    timer=setTimeout(()=>{if(active())preview()},230)
  }
  $('#rulePeriod').onclick=()=>preview(true)
  $('#ruleDefault').onclick=()=>update(json(state.defaultRules))
  $('#ruleFormat').onclick=()=>{
    try{update(json(JSON.parse(editor.value)))}catch{preview()}
  }
  if(ask){
    goal.value=draft.goal
    goal.oninput=()=>{draft.goal=goal.value;controls()}
    provider.onchange=()=>{draft.provider=provider.value;controls()}
    ask.onclick=async()=>{
      pending=true
      controls()
      ask.textContent='生成中…'
      try{
        const text=editor.value
        const result=await call('rulesSuggest',{text,goal:goal.value,provider:provider.value})
        if(!active()||!result)return
        const old=JSON.parse(text)
        const changes=Object.keys(state.defaultRules).filter(k=>json(old[k])!==json(result[k]))
        if(!changes.length)return notify('模型未提出修改，原规则已保留')
        change.hidden=false
        change.innerHTML='<b>建议修改 · '+changes.length+' 项</b><div class="rule-diff">'+changes.map(k=>
          '<div><b>'+esc(fields[k]||k)+'</b><span class="sub"> · '+esc(k)+'</span>'+
          (typeof old[k]==='number'?'<span class="rule-numeric">'+old[k]+' → '+result[k]+'</span>':
          '<del>'+esc(JSON.stringify(old[k]))+'</del><ins>'+esc(JSON.stringify(result[k]))+'</ins>')+'</div>').join('')+
          '</div><div class="flex">'+control('ruleDecline','放弃建议')+grow+control('ruleAccept','应用到草稿','primary')+'</div>'
        $('#ruleAccept').onclick=()=>update(json(result))
        $('#ruleDecline').onclick=()=>{change.hidden=true;controls()}
        change.scrollIntoView({block:'nearest'})
      }catch(e){if(active())fail(e)}
      finally{
        pending=false
        if(active()){ask.textContent='生成建议';controls()}
      }
    }
  }
  controls()
  preview()
  draw()
}
