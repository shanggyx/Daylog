'use strict'
function passwordControls(){
  for(const input of document.querySelectorAll('input[type=password]:not(.protected-field)')){
    const box=document.createElement('span'),button=document.createElement('button')
    box.className='password-field'
    input.classList.add('protected-field')
    input.before(box)
    box.append(input,button)
    button.type='button'
    button.className='reveal'
    const subject=input.id==='secret'?'密钥':'密码'
    function reveal(visible){
      input.type=visible?'text':'password'
      button.title=(visible?'隐藏':'显示')+subject
      button.setAttribute('aria-label',button.title)
      button.setAttribute('aria-pressed',String(visible))
      button.innerHTML=icon(visible?'eye-off':'eye')
    }
    reveal(false)
    button.addEventListener('click',()=>{reveal(input.type==='password');lucide.createIcons()})
    input.form?.addEventListener('submit',()=>{
      if(input.type==='text'){reveal(false);lucide.createIcons()}
    },true)
  }
}
function strengthBar(){
  return '<div class="strength" aria-live="polite"><i></i><i></i><i></i><small>至少 12 位，混合大小写、数字、符号中的三类</small></div>'
}
document.addEventListener('input',e=>{
  const f=e.target.form,box=f?.querySelector('.strength')
  if(!box)return
  const value=(f.elements.newPassword||f.elements.password).value
  const n=passwordStrength(value,f.elements.name.value)
  box.dataset.score=value?String(n):''
  box.querySelector('small').textContent=value?['密码较弱 · 请增加长度和字符种类，避开用户名及常用密码','密码强度适中','密码强度高'][n]:'至少 12 位，混合大小写、数字、符号中的三类'
})
function expiryDate(ts){
  return new Date(ts).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
}
function durationField(days=30){
  return '<label class="duration">有效期<input name="days" type="number" min="1" max="365" step="1" required value="'+days+'">天</label>'
}
document.addEventListener('change',e=>{
  if(e.target.name!=='remember')return
  const row=e.target.closest('.remember-option').querySelector('.remember-time')
  row.hidden=!e.target.checked
  row.querySelector('input').disabled=row.hidden
})
function savedLogins(){
  return (sessionInfo.remembered||[]).map(({name,expires})=>btn('savedLogin',icon('key-round')+'<span class="grow clip">'+esc(name)+' · 快捷登录</span><small>'+expiryDate(expires)+' 到期</small>','outline saved-login',name)).join('')
}
let savedRefresh
function scheduleSavedRefresh(){
  clearTimeout(savedRefresh)
  if(!sessionInfo.remembered?.length)return
  const until=Math.min(...sessionInfo.remembered.map(s=>s.expires))
  function prune(){
    if(!sessionInfo.locked||switching)return
    if(Date.now()<until){scheduleSavedRefresh();return}
    sessionInfo.remembered=sessionInfo.remembered.filter(s=>s.expires>Date.now())
    document.querySelectorAll('.saved-login').forEach(b=>{
      if(!sessionInfo.remembered.some(s=>s.name===b.dataset.val))b.remove()
    })
    scheduleSavedRefresh()
  }
  savedRefresh=setTimeout(prune,Math.min(60000,Math.max(1,until-Date.now())))
}
function rememberSetting(){
  const saved=sessionInfo.saved
  return item('记住密码',saved?'有效期 '+sessionInfo.days+' 天 · '+(sessionInfo.automatic?'重开自动登录':'重开手动登录')+' · '+expiryDate(sessionInfo.expires)+' 到期':sessionInfo.expires?'未记住密码 · 当前会话到 '+expiryDate(sessionInfo.expires):'未开启 · 可在此设备上使用限时快捷登录',
    '<div class="flex">'+(saved?btn('forgetPassword','清除凭据','link danger'):'')+btn('rememberSettings',saved?'调整有效期':'开启','outline')+'</div>')
}
function rememberDialog(){
  dialog('记住密码','<form id="rememberConfig">'+durationField(sessionInfo.days||30)+
    '<label class="auto-choice"><input name="automatic" type="checkbox" '+(sessionInfo.automatic?'checked':'')+'>正常关闭后自动登录</label>'+
    '<label>当前密码<input name="password" type="password" autocomplete="current-password" required maxlength="128"></label>'+
    '<p class="sub">有效期 1–365 天。每次自动、快捷或指纹登录成功后重新计时。共用设备请清除凭据。</p>'+
    '<div class="message" role="alert"></div><button type="submit" class="primary">验证并保存</button></form>')
  modal.classList.add('compact')
}
document.addEventListener('submit',async e=>{
  const form=e.target
  if(form.id!=='rememberConfig')return
  e.preventDefault()
  const button=form.querySelector('button[type=submit]')
  if(button.disabled)return
  button.disabled=true
  try{
    sessionInfo=await call('setRemember',{password:form.elements.password.value,days:Number(form.elements.days.value),automatic:form.elements.automatic.checked})
    form.reset()
    modal.close()
    await render()
    notify('已设置快捷登录有效期')
  }catch(err){form.querySelector('.message').textContent=err.message}
  finally{button.disabled=false}
})
function resetPage(){
  $('.login-fields').innerHTML=`<h1>重置密码</h1><p class="muted">使用此前在账户设置中生成的恢复码。重置成功后该码失效。</p>
    <form id="credentials" data-method="resetPassword"><label>账户名<input name="name" required maxlength="24"></label>
    <label>恢复码<input name="code" autocomplete="off" required maxlength="80"></label>
    <label>新密码<input type="password" autocomplete="new-password" name="password" required maxlength="128"></label>${strengthBar()}
    <label>确认新密码<input type="password" autocomplete="new-password" name="repeat" required maxlength="128"></label>
    <div class="message" role="alert"></div><button type="submit" class="primary">重置密码</button></form>${btn('loginPage','返回登录','link')}`
  draw()
}
function recoveryDialog(){
  dialog('生成账户恢复码','<p class="muted">忘记密码时可用它重置密码，并保留全部数据。生成新码后，原恢复码立即失效。</p><form id="recovery"><label>当前密码<input name="password" type="password" required autocomplete="current-password" maxlength="128"></label><button type="submit" class="primary">验证并生成</button></form>')
  modal.classList.add('compact')
}
document.addEventListener('submit',async e=>{
  if(e.target.id!=='recovery')return
  e.preventDefault()
  const f=e.target
  if(f.querySelector('button[type=submit]').disabled)return
  f.querySelector('button[type=submit]').disabled=true
  try{
    const {code,...status}=await call('recoveryCode',{password:f.elements.password.value})
    sessionInfo=status
    await render()
    dialog('请单独保存恢复码','<p class="muted">此码只显示一次。任何拥有它的人都能重置密码并读取此账户，请保存在安全的离线位置。</p><div class="recovery-code">'+esc(code)+'</div>',btn('dismiss','我已保存','primary'))
    modal.classList.remove('compact')
  }catch(err){fail(err)}
  finally{f.querySelector('button[type=submit]').disabled=false}
})
function confirmConnection(r,id,initial={}){
  const web=['edge','chrome'].includes(id)
  const choices=r.repos?.length?'<label><input type="checkbox" id="collectFiles" checked> 记录文件修改</label>':''
  const commits=choices?'<div class="repo-options"><b>Git 提交</b><span class="sub">可选 · 仅当前分支，独立同步</span>'+
    r.repos.map((path,i)=>'<label><input class="repo-choice" type="checkbox" value="'+i+'"><span>'+esc(path)+'</span></label>').join('')+'</div>':''
  dialog('连接数据源',`<div class="connect-head flex">${badge(id)}<div><h3>${esc(r.name)}</h3><p class="sub">${web?'只读链接 · 会话内查看':'手动同步 · 加密保存'}</p></div></div>
    ${r.options?.length>1?'<label>选择配置<select id="sourceProfile">'+r.options.map((p,i)=>'<option value="'+i+'">'+esc(p.split(/[\\/]/).at(web?-2:-3))+'</option>').join('')+'</select></label>':''}
    <div class="source-path"><small>来源路径</small><div id="sourceLocation" style="white-space:pre-wrap;max-height:22vh;overflow:auto">${esc(r.file||'')}</div></div>
    ${r.roots?'<div id="rootSkipped" class="sub"></div>'+btn('moreRoots',icon('plus')+'继续选择其他目录','link',r.key):''}
    ${r.roots?choices+'<label><input type="checkbox" id="recursiveRoots" checked> 包含子目录</label><p class="sub">仅记录文件名、相对路径与修改时间。跳过隐藏项、链接、常见依赖和构建目录。按修改时间统计全部可读取的文件。</p>'+commits+'<label><input type="checkbox" id="syncRoots"> 连接后立即同步一次</label>':''}
    <p class="data-hint">${icon('shield-check')}<span>默认手动同步。${web?'手动读取的网址可能包含路径与参数，退出账户后释放本次浏览记录。':'可随时暂停、排除总结或清除导入记录。'}原应用文件不受影响。</span></p>`,
    (r.options?btn('chooseSource','手动选择','link',id):'')+btn('dismiss','取消','outline')+btn('authorizeSource','确认连接','primary',r.key))
  if(r.roots){
    const tree=$('#recursiveRoots'),submit=modal.querySelector('[data-do=authorizeSource]')
    const files=$('#collectFiles'),items=[...modal.querySelectorAll('.repo-choice')]
    if(files){
      files.checked=initial.files!==false
      files.onchange=update
    }
    for(const box of items){
      box.checked=!!initial.repos?.includes(r.repos[Number(box.value)])
      box.onchange=update
    }
    function update(){
      tree.disabled=files?.checked===false
      const {accepted,skipped}=!tree.checked?r.top:r.tree
      const n=(tree.disabled?0:accepted.length)+items.filter(b=>b.checked).length
      $('#sourceLocation').parentElement.hidden=tree.disabled
      $('#sourceLocation').textContent=accepted.join('\n')||'没有可新增的目录'
      $('#rootSkipped').textContent=!tree.disabled&&skipped.length?'文件修改已跳过 '+skipped.length+' 项\n'+skipped.join('\n'):''
      submit.disabled=!n
      submit.textContent=n?'连接 '+n+' 个来源':'无新增来源'
    }
    $('#syncRoots').checked=!!initial.sync
    if(tree){tree.checked=initial.tree!==false;tree.onchange=update}
    update()
  }
  const select=$('#sourceProfile')
  if(select)select.onchange=()=>{$('#sourceLocation').textContent=r.options[select.selectedIndex]}
  modal.classList.add('connect-dialog')
  modal.querySelector('[data-do=dismiss].outline').focus()
}
function recipeForm(p){
  const fields=p.fields.map(f=>{
    const input=f.type==='select'?'<select>'+f.choices.map(c=>'<option>'+esc(c)+'</option>').join('')+'</select>':
      f.type==='multiline'?'<textarea rows="4" maxlength="20000"></textarea>':
      '<input type="'+(f.type==='number'?'number':'text')+'" maxlength="20000" step="any">'
    return '<label>'+esc(f.label)+input+'</label>'
  }).join('')
  const explain=p.instruction?'<p class="sub">运行前将确认发送给 '+esc(engine.model||'当前模型')+' 的内容。</p><details><summary>查看工具指令</summary>'+esc(p.instruction)+'</details>':'<p class="sub">在本机计算，输入不会发送给模型。</p>'
  dialog(p.name,explain+'<div id="recipeForm">'+fields+'</div><label>结果<textarea id="output" readonly></textarea></label>',
    btn('copyOutput','复制结果','outline')+btn('runForm',p.instruction?'使用模型运行':'运行','primary',p.id))
  $('#recipeForm').querySelector('input,select,textarea').focus()
}
function userToolCard(p){
  const on=!!state.sources[p.id]?.enabled
  const [glyph,tone]=p.api===2?['workflow','#9462d3']:p.adapter==='form'?(p.instruction?['sparkles','#9462d3']:['calculator','#349780']):
    ['files','file-copy'].includes(p.adapter)?[({list:'list',stats:'chart-column',rename:'pencil-line',delete:'trash-2',move:'folder-input'})[p.operation]||'files',p.operation==='delete'?'#ce5541':'#ed682e']:['text','#528ae1']
  const summary=p.summary||(p.adapter==='file-copy'?'复制文件，保留原件':p.steps?
    p.steps.map(id=>state.tools.find(t=>t[0]===id)?.[1]).join(' → '):
    [p.trim&&'去空白',p.unique&&'去重',p.sort&&'排序',p.prefix&&'添加前缀',p.suffix&&'添加后缀'].filter(Boolean).join(' · ')||'逐行处理文本')
  const label=on?'停用':'启用'
  return '<article class="card user-tool">'+
    '<button class="user-tool-main" data-do="tool" data-val="'+esc(p.id)+'" '+(on?'':'disabled')+' title="'+esc((on?'运行':'已停用')+' · '+p.name+'\n'+summary)+'">'+
    badge('',glyph,tone)+'<div class="grow"><h3>'+esc(p.name)+'</h3><div class="sub">'+esc(summary)+'</div></div></button>'+
    '<div class="tool-controls"><button role="switch" aria-checked="'+on+'" class="switch '+(on?'on':'')+'" data-do="toggle" data-val="'+esc(p.id)+'" aria-label="'+esc(p.name)+'" title="'+label+'工具"></button>'+
    '<span class="sub">'+(on?'已启用':'已停用')+'</span>'+grow+(p.api===2?'':actionIcon('composeSteps','workflow','编排步骤',p.id))+actionIcon(p.api===2?'composeSteps':'editTool','pencil','编辑工具',p.id)+actionIcon('uninstall','trash-2','卸载工具',p.id)+'</div></article>'
}
function toolManager(){
  const list=state.plugins.filter(p=>p.kind==='tool')
  const sources=state.plugins.filter(p=>p.kind==='source')
  return heading('工具箱',btn('extraDocker',icon('box')+'临时 Python','outline')+btn('toolHelp',icon('file-json')+'导入 JSON 清单','outline')+btn('composeSteps',icon('workflow')+'新建工具','outline')+btn('composeTool',icon('sparkles')+'用 AI 添加','primary'))+
    '<div class="tool-section"><h2>用户工具</h2><span class="sub">'+(list.length?'点击卡片运行，停用后仍可编辑':'组合多个步骤、让 AI 添加或导入 JSON')+'</span></div>'+
    (list.length?'<div class="toolgrid tool-addons">'+list.map(userToolCard).join('')+'</div>':'')+
    (sources.length?'<h2 class="section">数据源扩展</h2><div class="card">'+sources.map(p=>
      '<div class="line">'+badge('','puzzle')+'<b class="grow">'+esc(p.name)+'</b>'+btn('nav','配置数据源','outline','plugins')+btn('uninstall','卸载','link danger',p.id)+'</div>'
    ).join('')+'</div>':'')+'<h2 class="section">内置工具</h2>'
}

function fingerprintSetting(){
  return item('指纹登录',sessionInfo.fingerprint?'已绑定 · 不设到期日。每次验证会重算登录有效期。':'使用当前 Windows 用户录入的指纹，绑定后长期有效。',
    sessionInfo.fingerprint?btn('removeFingerprint','解除绑定','outline'):btn('bindFinger',icon('fingerprint')+'绑定指纹','outline'))
}
function fingerprintLogins(){
  if(!sessionInfo.fingerprints?.length)return btn('fingerHelp',icon('fingerprint')+'指纹登录'+grow+'<small>如何绑定</small>'+icon('chevron-right'),'outline finger-login')
  return sessionInfo.fingerprints.map(name=>btn('fingerprintLogin',icon('fingerprint')+esc(name)+' · 指纹登录','outline finger-login',name)).join('')
}
function fingerPrompt(){
  return '<div class="finger-prompt" hidden role="status">'+icon('fingerprint')+'<span>请在 25 秒内触摸电脑上的指纹识别器，保持拾光在前台。</span><button type="button" class="link" data-do="cancelFinger">取消</button></div>'
}
window.daylog.onFingerReady(()=>{
  const prompt=document.querySelector('.finger-prompt')
  if(switching&&prompt){
    prompt.hidden=false
    const submit=prompt.closest('form')?.querySelector('[type=submit]')
    if(submit)submit.textContent='等待触摸…'
  }
})
async function fingerprintDialog(){
  dialog('绑定指纹登录',`<div class="finger-setup">
    <section><h3>1 · Windows 指纹</h3>
      <p class="sub" id="fingerStatus" role="status">正在检查本机是否已录入指纹…</p>
      ${btn('fingerSettings','打开 Windows 登录选项'+icon('arrow-up-right'),'link')}</section>
    <form id="fingerConfig">
      <h3>2 · 绑定到拾光账户「${esc(sessionInfo.name)}」</h3>
      <label>拾光账户密码<input name="password" type="password" autocomplete="current-password" required maxlength="128" placeholder="输入拾光密码"></label>
      <p class="sub">密码通过后，直接触摸本机指纹识别器。当前 Windows 用户录入的任一指纹都可登录此账户。</p>
      ${fingerPrompt()}
      <div class="message" role="alert"></div>
      <button class="primary" type="submit">${icon('fingerprint')}验证密码并开始绑定</button>
    </form></div>`)
  modal.classList.add('compact')
  const status=$('#fingerStatus')
  const form=$('#fingerConfig')
  form.elements.password.focus()
  async function check(){
    if(!status.isConnected||!modal.open||switching)return
    try{
      const ready=await call('fingerStatus')
      status.textContent=ready?'已检测到录入的指纹，可直接进行下一步。':'未检测到可用指纹，请在系统登录选项中设置「指纹识别」。'
      status.classList.toggle('ready',ready)
    }catch{status.textContent='无法检查指纹状态，请确认已在 Windows 录入指纹。'}
  }
  const refresh=()=>{if(status.isConnected)void check();else window.removeEventListener('focus',refresh)}
  window.addEventListener('focus',refresh)
  modal.addEventListener('close',()=>window.removeEventListener('focus',refresh),{once:true})
  await check()
}
document.addEventListener('submit',async e=>{
  const form=e.target
  if(form.id!=='fingerConfig')return
  e.preventDefault()
  if(switching)return
  switching=true
  const submit=form.querySelector('button[type=submit]'),label=submit.innerHTML
  const input=form.elements.password
  input.readOnly=true
  submit.disabled=true
  submit.textContent='正在验证密码…'
  form.querySelector('.message').textContent=''
  try{
    sessionInfo=await call('setFingerprint',{password:input.value})
    form.reset();modal.close();await render();notify('已绑定本机指纹')
  }catch(err){form.querySelector('.message').textContent=err.message}
  finally{
    switching=false
    form.querySelector('.finger-prompt').hidden=true
    input.readOnly=false
    submit.disabled=false
    submit.innerHTML=label
  }
})
