const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {spawn}=require('node:child_process')
const home=()=>process.env.T3CODE_HOME||path.join(os.homedir(),'.t3')
const providers={
  auto:['router-lab-v2','router-v2','自动委派'],
  chain:['router-lab-v2','router-v2','三阶段协作'],
  codex:['codex','gpt-6.3-astra','Codex'],
  antigravity:['antigravity-cli','gemini-4-neon','Antigravity'],
  cursor:['cursor','default','Cursor']
}
function locate(){
  const dir=path.join(process.env.LOCALAPPDATA||'','Programs','t3code')
  const exe=['T3 Code (Beta).exe','T3 Code.exe'].map(n=>path.join(dir,n)).find(n=>fs.existsSync(n))
  const root=path.join(dir,'resources','server.asar')
  return exe&&fs.existsSync(root)?{exe,bin:path.join(root,'apps','server','dist','bin.mjs')}:null
}
function info(){
  const installed=!!locate()
  let router=false
  try{router=!!JSON.parse(fs.readFileSync(path.join(home(),'userdata','settings.json'),'utf8')).providerInstances?.['router-lab-v2']?.enabled}catch{}
  return {installed,router,providers}
}
// Match the T3 desktop launcher's run-as-node entry point. No cmd.exe interpolation.
function cli(args,input='',signal){
  const app=locate()
  if(!app)throw Error('未检测到 T3 Code 桌面版')
  return new Promise((resolve,reject)=>{
    const child=spawn(app.exe,[app.bin,...args],{windowsHide:true,stdio:'pipe',shell:false,
      env:{...process.env,T3CODE_HOME:home(),T3CODE_CLI_PATH:path.join(home(),'bin','t3.cmd'),ELECTRON_RUN_AS_NODE:'1',T3CODE_DESKTOP_CLI_LAUNCHER:'1'}})
    let out='',err='',finished=false
    function done(error,data){
      if(finished)return
      finished=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel)
      if(error){child.kill();reject(error)}else resolve(data)
    }
    const timer=setTimeout(()=>done(Error('T3 连接超时，请检查桌面程序与项目')),30000)
    function cancel(){done(Error('已停止等待 T3'))}
    child.on('error',()=>done(Error('无法启动 T3 CLI')))
    child.stdout.setEncoding('utf8').on('data',s=>{out+=s;if(out.length>2e6)done(Error('T3 返回内容过大'))})
    child.stderr.setEncoding('utf8').on('data',s=>{err=(err+s).slice(-4096)})
    child.on('close',code=>{
      if(finished)return
      if(code)return done(Error(/project|workspace/i.test(err+out)?'请先在 T3 打开并注册该项目，再重试':'T3 调用失败，请检查运行状态、提供方与授权'))
      try{done(null,JSON.parse(out.trim()))}catch{done(Error('无法解析 T3 返回值'))}
    })
    child.stdin.on('error',()=>{})
    if(signal?.aborted)return cancel()
    signal?.addEventListener('abort',cancel,{once:true})
    child.stdin.end(input,'utf8')
  })
}
function launch(job,signal){
  const [provider]=providers[job.route]
  const msg=(job.preview?'路由预览 ':'')+(job.route==='chain'?'协作：':'')+job.text
  return cli(['thread','start','--json','--provider',provider,'--model',job.model,'--title','拾光 · '+job.id.slice(0,8),job.project,'-'],msg,signal)
}
function safeLink(id,url){
  try{
    const u=new URL(url)
    if(u.origin==='https://app.t3.codes'&&!u.username&&!u.password&&!u.search&&!u.hash&&/^\/threads\/[a-z0-9-]+\//i.test(u.pathname)&&decodeURIComponent(u.pathname.split('/').at(-1))===id)return u.href
  }catch{}
  return ''
}
function result(job,record){
  const {thread:t,messages=[]}=record
  if(!t||t.threadId!==job.threadId)throw Error('会话标识不匹配')
  const link=safeLink(job.threadId,t.link)
  const answer=messages.filter(m=>m.role==='assistant'&&m.runId===job.runId).map(m=>m.text).join('\n').slice(0,64000)
  const state=(status,note='')=>({status,answer,note,link})
  if(t.latestRunId!==job.runId)return state('attention','会话已在 T3 继续，请核对原任务')
  if(t.pendingRequestCount||t.waitingForInput||/waiting|approval/.test(t.status))return state('waiting','请在 T3 处理审批或回答问题')
  if(['running','queued','starting','pending','in_progress'].includes(t.status))return state('running')
  if(t.status!=='completed'||record.error)return state('attention','T3 状态为 '+String(t.status)+'，请核对执行会话')
  if(!answer.trim())return state('attention','T3 尚无可确认的结果')
  if(['auto','chain'].includes(job.route)){
    if(/路由预览 · 未派发/.test(answer))return state(job.preview?'preview':'blocked','尚未派发给执行成员')
    if(job.preview||/路由中止|任务未成功|仍在执行，请在|请前往 .*处理审批|已停止后续|未自动重发|未重复派发|T3 未接受|后续阶段未派发|委派失败|未派发|未就绪，请/.test(answer))
      return state('attention','请检查 T3 子会话，未自动重发')
    const delivered=answer.match(/https:\/\/app\.t3\.codes\/threads\/[^\s)]+/g)||[]
    if(new Set(delivered).size<(job.route==='chain'?3:1))return state('attention','缺少部分子任务回执，请在 T3 确认')
  }
  return state('done')
}
async function inspect(job,signal){
  return result(job,await cli(['thread','show','--json','--messages','8',job.threadId],'',signal))
}
module.exports={home,providers,info,cli,launch,inspect,result,safeLink}
