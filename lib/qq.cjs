const path=require('node:path'),fs=require('node:fs')
const {execFile}=require('node:child_process')
const {promisify}=require('node:util')
const messages={
  unavailable:'没有找到可信的 QQ 客户端，请启动并登录 QQ 后重试。',
  window:'未识别到 QQ 主窗口，请将已登录的 QQ 主界面展开后重试。',
  search:'无法安全识别 QQ 搜索框。请在 QQ 中按群名或群号搜索。',
  results:'已在 QQ 搜索，未能确认唯一的群聊。请在 QQ 的群聊结果中选择。',
  opened:'已调起 QQ 客户端。',
  group:'已在 QQ 中选择唯一匹配的群聊。'
}
const {appCatalog}=require('../ui/intent.js')
const sites={hunyuan:'https://hunyuan.tencent.com/',deepseek:'https://chat.deepseek.com/',chatgpt:'https://chatgpt.com/',gemini:'https://gemini.google.com/'}
const fallback={feishu:'https://www.feishu.cn/',doubao:'https://www.doubao.com/chat/',yuanbao:'https://yuanbao.tencent.com/'}
async function openApp(id,name='',signal,runner=promisify(execFile),browser){
  if(!Object.hasOwn(appCatalog,id)||name&&!['qq','wechat'].includes(id))throw Error('不支持此应用操作')
  const label=appCatalog[id][0]
  async function site(url){
    signal?.throwIfAborted()
    await browser(url)
    return {status:'done',answer:'已请求打开'+label+'网页版'}
  }
  if(sites[id])return site(sites[id])
  if(name.length>80||/[\x00-\x1f\x7f]/.test(name))throw Error('请只输入单个群名或群号')
  const exe=path.join(process.env.SystemRoot||'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
  const script=fs.readFileSync(path.join(__dirname,'qq.ps1'),'utf8').replace(/^\uFEFF/,'')
  // Separate the group name from the fixed script. No Enter, clipboard or keystrokes.
  const {stdout}=await runner(exe,['-NoProfile','-NonInteractive','-STA','-Command',script],{
    signal,timeout:20000,windowsHide:true,maxBuffer:4096,env:{...process.env,DAYLOG_QQ_GROUP:name,DAYLOG_DESKTOP_APP:id}
  }).catch(e=>{if(signal?.aborted)throw e;throw Error(label+' 没有及时响应，请检查客户端。')})
  const code=stdout.trim()
  const success=code==='group'||(!name&&code==='opened')
  if(code==='unavailable'&&fallback[id])return site(fallback[id])
  if(code==='unavailable'&&!['qq','wechat'].includes(id))return {status:'attention',note:'未找到可信的 '+label+' 客户端，请检查安装位置。'}
  const message=(messages[code]||messages.window).replaceAll('QQ',label)
  return success?{status:'done',answer:message}:{status:'attention',note:message}
}
const openQQ=(name,signal,runner)=>openApp('qq',name,signal,runner)
module.exports={openQQ,openApp}
