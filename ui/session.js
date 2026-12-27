'use strict'
let sessionInfo, switching=false
function showWindowState(maximized){
  const b=$('[data-do=max]')
  b.title=maximized?'向下还原':'最大化'
  b.setAttribute('aria-label',b.title)
  b.innerHTML=icon(maximized?'copy':'square')
  b.classList.toggle('restoring',maximized)
  draw()
}

function accountButton(){
  const name=sessionInfo.name
  const content=name?'<span class="avatar">'+esc(Array.from(name)[0].toUpperCase())+'</span><span class="clip">'+esc(name)+'</span>':icon('circle-user-round')+'账户登录'
  $('#account').innerHTML=btn('account',content+icon('chevron-down'),'profile')
}

function accountForm(create,names){
  const additional=create&&sessionInfo.name
  return `<form id="credentials" data-method="${create?'register':names?'switchAccount':'login'}">
    ${names?'<label>切换到<select name="name">'+names.map(n=>'<option>'+esc(n)+'</option>').join('')+'</select></label>':`<label>账户名<input name="name" placeholder="输入本机账户名" autocomplete="username" required maxlength="24" autofocus></label>`}
    <label>密码<input name="password" type="password" placeholder="${create?'至少 12 位':'输入密码'}" autocomplete="${create?'new-password':'current-password'}" required maxlength="128"></label>
    ${create?strengthBar():''}
    ${create?'<label>确认密码<input name="repeat" type="password" autocomplete="new-password" required maxlength="128" placeholder="再次输入密码"></label>':''}
    <div class="remember-option">
      <label class="remember-choice"><input type="checkbox" name="remember" checked>记住密码<span>重开自动登录可在账户设置中调整</span></label>
      <div class="remember-time">${durationField(30)}</div>
    </div>
    ${!create&&!names?fingerPrompt():''}
    <div class="message" role="alert"></div>
    <button type="submit" class="primary">${additional?'创建并切换账户':create?'创建账户并登录':names?'验证并切换':'登录'}${icon('arrow-right')}</button>
  </form>`
}
function openRegistration(){
  if(!sessionInfo.name)return loginPage()
  const text='新账户将使用独立的工作区。Windows 自启动设置和电脑上的应用数据源由同一 Windows 用户共享。'
  dialog('创建本机账户','<p class="muted">'+text+'</p>'+accountForm(true)+'<p class="sub">仅在本机使用，请在账户设置中生成恢复码。</p>')
  modal.classList.add('compact')
  modal.querySelector('[name=name]').focus()
}
async function openSwitch(){
  const names=await call('accountNames')
  if(!names.length)return openRegistration()
  dialog('切换账户','<p class="muted">当前为 '+esc(sessionInfo.name)+'。验证成功后将关闭当前工作区。</p>'+accountForm(false,names))
  modal.classList.add('compact')
  modal.querySelector('[name=password]').focus()
}
function openAccount(){
  if(!sessionInfo.name)return openRegistration()
  dialog('本机账户',`<div class="user-card"><span class="avatar">${esc(Array.from(sessionInfo.name)[0].toUpperCase())}</span><div class="grow"><h2 class="clip">${esc(sessionInfo.name)}</h2><div class="sub">数据保存在这台电脑上</div></div></div>
    ${sessionInfo.fingerprint?'':btn('bindFinger',icon('fingerprint')+'绑定指纹'+grow+icon('chevron-right'),'account-row')}
    ${btn('switchUser',icon('users')+'切换账户'+grow+icon('chevron-right'),'account-row')}
    ${btn('register',icon('user-plus')+'添加账户'+grow+icon('chevron-right'),'account-row')}
    ${btn('logout',icon('log-out')+'退出登录'+grow,'account-row danger')}`)
  modal.classList.add('compact')
}
function loginPage(){
  const create=!sessionInfo.configured
  document.body.className='locked'
  main.innerHTML=`<section class="login-card"><div class="sunset"><img src="icon.png" alt="">拾光 <span>Daylog</span></div>
    <div class="login-fields"><h1>${create?'创建本机账户':'欢迎回来'}</h1><p class="muted">${create?'本机还没有账户，请先创建。首个账户将接收这台电脑上已有的拾光记录。':sessionInfo.expired?'快捷登录已到期，请重新输入密码或使用已绑定的指纹。':'共用电脑请取消勾选「记住密码」。'}</p>
    ${create?'':fingerprintLogins()}
    ${accountForm(create)}
    ${create?'':btn('resetPage','忘记密码？','link')+savedLogins()}
    <p class="sub">${icon('hard-drive')}本机加密 · 请在账户设置生成恢复码</p></div></section>`
  draw()
  scheduleSavedRefresh()
  $('[name=name]').focus()
}
async function switchAccount(action,values){
  if(chatJobs.size||queueBusy())return notify('请先处理 AI 对话中的排队消息')
  if(switching)return
  switching=true
  const form=$('#credentials')
  const button=form?.querySelector('button[type=submit]'),label=button?.innerHTML
  if(button){button.disabled=true;button.textContent=action==='fingerprintLogin'?'请将手指放在指纹识别器上…':'正在验证并检查加密工作区…'}
  try{
    await call(action,values)
    lastBadge=-1
    // Destroy all renderer state, including pending queries, modal contents and navigation stacks.
    if(modal.open)modal.close()
    document.body.className='starting'
    main.replaceChildren()
    modal.replaceChildren()
    $('#nav').replaceChildren()
    $('#account').replaceChildren()
    $('#toast').textContent=''
    window.location.reload()
  }catch(e){
    switching=false
    if(action==='useSaved'){
      sessionInfo=await call('session')
      loginPage()
    }
    const prompt=form?.querySelector('.finger-prompt')
    if(prompt)prompt.hidden=true
    if(button){button.disabled=false;button.innerHTML=label}
    throw e
  }
}
document.addEventListener('submit',async e=>{
  if(e.target.id!=='credentials')return
  e.preventDefault()
  const form=e.target
  const {name,password,repeat,code,remember,days}=Object.fromEntries(new FormData(form))
  const message=form.querySelector('.message')
  message.textContent=''
  if(repeat!==undefined&&repeat!==password){message.textContent='两次输入的密码不一致';return}
  try{
    if(form.dataset.method==='resetPassword'){
      sessionInfo=await call('resetPassword',{name,password,code})
      loginPage();notify('密码已重置，请使用新密码登录');return
    }
    await switchAccount(form.dataset.method,{name,password,remember:!!remember,days:remember?Number(days):undefined})
  }
  catch(err){message.textContent=err.message}
})
async function start(){
  modal.addEventListener('close',()=>modal.classList.remove('compact','connect-dialog'))
  modal.addEventListener('cancel',e=>{
    if(!switching)return
    e.preventDefault()
    modal.querySelector('.finger-prompt:not([hidden]) [data-do=cancelFinger]')?.click()
  })
  window.daylog.onLock(()=>{
    lastBadge=-1
    switching=true
    if(modal.open)modal.close()
    document.body.replaceChildren()
    document.body.className='session-ended'
    document.body.textContent='登录已到期，正在锁定工作区…'
  })
  window.daylog.onLiveChange(generation=>{
    if(generation===sessionInfo?.generation&&liveView())queueLive()
  })
  window.daylog.onSize(showWindowState)
  window.daylog.onNavigate(direction=>navigate(direction).catch(fail))
  showWindowState(await call('size'))
  sessionInfo=await call('session')
  if(sessionInfo.locked)return loginPage()
  accountButton()
  document.body.className=''
  const page=sessionInfo.position
  custom=null;hour=new Date().getHours();detailPeriod={date:homeDate(),unit:'day',hour,custom}
  if(page)applyPosition(page)
  const initial=seq
  if(view==='home'||view==='history')paintHistoryShell()
  await restoreQueues()
  if(seq!==initial||switching)return
  try{await render(false,page?.scroll)}
  catch(e){
    if(!page)throw e
    view='home';date=homeDate();unit='day';custom=null;detailPeriod={date,unit,hour,custom}
    await render()
    notify('已恢复登录，原页面不可用')
  }
  if(sessionInfo.cleanup)notify('旧库清理未完成，请关闭旧版本并重新登录')
}
