'use strict'
// Only named applications can be launched. No command line or executable path is taken from the model.
const systemApps={
  taskManager:['任务管理器','任务管理器','Task Manager','taskmgr'],devices:['设备管理器','设备管理器','设备管理','devmgmt.msc'],
  diskManager:['磁盘管理','磁盘管理','磁盘管理器','diskmgmt.msc'],services:['服务管理','服务管理','服务管理器','services.msc'],
  events:['事件查看器','事件查看器','事件日志','eventvwr.msc'],resources:['资源监视器','资源监视器','resmon'],
  systemInfo:['系统信息','系统信息','msinfo32'],control:['控制面板','控制面板','Control Panel'],
  network:['网络连接','网络连接','网络适配器','ncpa.cpl'],environment:['环境变量','环境变量','系统环境变量','编辑环境变量'],
  startup:['启动应用设置','启动应用设置','启动项','开机启动项'],sound:['声音设置','声音设置','音量设置'],
  bluetooth:['蓝牙设置','蓝牙设置','蓝牙'],display:['显示设置','显示设置','屏幕设置']
}
const appCatalog={...systemApps,
  qq:['QQ','QQ'],wechat:['微信','微信','WeChat','Weixin'],feishu:['飞书','飞书','Feishu','Lark'],
  doubao:['豆包','豆包','Doubao'],hunyuan:['混元','腾讯混元','混元','Hunyuan'],yuanbao:['元宝','腾讯元宝','元宝','Yuanbao'],
  chrome:['Chrome','谷歌浏览器','Chrome'],edge:['Edge','Edge','微软浏览器'],code:['VS Code','VS Code','vscode','Visual Studio Code'],
  notepad:['记事本','记事本','Notepad'],calc:['计算器','计算器','Calculator'],
  deepseek:['DeepSeek','DeepSeek','深度求索'],chatgpt:['ChatGPT','ChatGPT'],gemini:['Gemini','Gemini']
}
const shortcutCatalog={...appCatalog,programs:['打开应用'],system:['系统工具'],folder:['找文件夹'],pick:['多选文件']}
function appKey(s){
  return Object.keys(appCatalog).find(k=>appCatalog[k].slice(1).some(a=>a.toLowerCase()===s.trim().toLowerCase()))
}
function mentionedApps(text){
  const hits=[]
  for(const [id,[, ...aliases]] of Object.entries(appCatalog)){
    const pattern=aliases.map(a=>a.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).map(a=>/^[a-z]/i.test(a)?'(?<![a-z0-9_])'+a+'(?![a-z0-9_])':a).join('|')
    for(const m of text.matchAll(new RegExp(pattern,'ig')))hits.push({id,index:m.index})
  }
  if(groupRequest(text))return []
  if(!hits.length){
    const plan=desktopIntent(text)
    if(plan?.kind==='programs')return [plan.system?'system':'programs']
    if(plan?.kind==='pick')return [plan.folder?'folder':'pick']
    if(plan?.kind==='files'&&plan.type==='folder')return ['folder']
    if(plan?.kind==='files'&&plan.names.length>1)return ['pick']
  }
  return hits.sort((a,b)=>a.index-b.index).map(hit=>hit.id)
}
function groupRequest(text){
  return /(?:微信|WeChat|Weixin|QQ)\s*[^，,；;\n]{0,32}群|(?:打开|进入|定位|查找|搜索|切到|调出|^)\s*群聊/i.test(text)&&!/(?:文件夹|文件|目录|文档)$|\.\w{1,10}$/i.test(text)
}
function conflictsWithLaunch(text){
  return /(?:不要|不用|别|无需|不想|不需要|禁止|避免|不必|不准|莫|不许|停止|取消)\s*(?:再|帮我|给我|去|直接|自动)*\s*(?:打开|启动|开启|查找|搜索|定位|调出|切到)|\b(?:never|not|don't|dont)\b|(?:并且?|然后|之后|顺便|同时|再|[,，；;。])\s*(?:帮我|给我)?\s*(?:总结|生成|翻译|整理|提取|查看|读取|分析|发送|发消息|修改|删除|编辑|转发|导出|下载)|(?:总结|分析|读取|提取|整理|查看).{0,12}(?:聊天|消息|讨论|记录)|(?:群聊|群).{0,24}(?:总结|发消息|聊天记录|讨论了什么|发一条|发送)/i.test(text)
}
// Identical routing in the composer and the main process. Never treat text as a command line.
function desktopIntent(input,explicit=false){
  const raw=String(input||'').trim().replace(/[。！？!?]+$/,'')
  if(!raw)return explicit?{kind:'help'}:null
  if(/^(?:请\s*)?(?:(?:别|不要|无需|不用|不必|取消|不想|不需要|禁止|避免)\s*(?:再|帮我|给我|去|直接|自动)*\s*(?:打开|启动|开启|查找|搜索|定位|调出|切到)|(?:never|do not|don't|dont)\s+(?:open|launch|find)\b)/i.test(raw))return {kind:'clarify'}
  if(/^(?:请|帮我|请帮我)?选择(?:多个|几个|一些)?文件(?:夹)?$/.test(raw))return {kind:'pick',folder:raw.endsWith('夹')}
  const verb=/^(?:(?:你好|我想让你|请你|能帮我|麻烦|劳驾|请|能否|能不能|可以|给我|帮我|帮忙|帮我把|我想要|我想|我要|替我|把|同时|再|直接)[，,\s]*)*(打开|开启|启动|切到|进入|跳转到|调出|查找|帮我找|找一找|找一下|找找|找到|寻找|搜索|定位|搜一下|搜搜|找|搜|open\b|launch\b|find\b|search\b)/i
  let body=raw.replace(/^(?:请)?(?:帮我|给我)?把(.+?)打开$/,'打开 $1')
  const match=body.match(verb)
  let direct=/^[“"']?[A-Za-z]:[\\/]/.test(body)
  const groupPrefix=/^(?:(?:QQ|微信|WeChat|Weixin)\s*(?:的)?群|群聊)/i.test(body)
  const search=!!match&&!/打开|开启|启动|切到|进入|跳转到|调出|open|launch/i.test(match[1])
  if(!match&&!direct&&!groupPrefix&&!explicit)return null
  if(match)body=body.slice(match[0].length).trim()
  body=body.replace(/^(?:一下|下(?!载)|并打开|并且打开|名为|叫做|叫|我的|电脑上(?:的)?|本机(?:上)?(?:的)?)\s*/,'').replace(/[，, ]*(?:谢谢|可以吗|好吗|吧)$/,'').trim()
  if(!direct&&/^浏览器\s*(?:Chrome|Edge)$/i.test(body))body=body.replace(/^浏览器\s*/,'')
  if(!explicit&&!direct&&body==='思路')return null
  if(!direct&&/[,，;；]\s*(?:别|不要|不用|禁止)(?:再)?(?:发送|删除|修改|发消息|启动|打开)/.test(body))return {kind:'clarify'}
  const clean=s=>s.trim().replace(/^[“「『《"'‘【]+|[”」』》"'’】]+$/g,'').trim()
  if(!direct&&conflictsWithLaunch(raw)&&(
    /^(?:微信|wechat|weixin|QQ|群聊)/i.test(body)||
    /(?:不要|别|不必|不用|不准|禁止|避免|不许|无需|不想|不需要|取消|停止|莫|never|not|don't|dont)/i.test(raw)||
    Object.values(appCatalog).some(([, ...aliases])=>aliases.some(a=>body.toLowerCase().startsWith(a.toLowerCase())))
  ))return {kind:'clarify'}
  if(!direct&&groupRequest(body))return {kind:'clarify',group:true}
  if(!direct&&!search){
    const targets=body.split(/\s*(?:、|[,，;；]|以及|还有|和|与|\band\b)\s*/i).map(s=>appKey(s)||appKey(s.replace(/^(?:打开|启动)\s*/,'')))
    if(targets.length&&targets.length<=8&&targets.every(Boolean))return {kind:'apps',ids:[...new Set(targets)]}
  }
  if(!direct){
    const app=body.match(/^(系统工具|系统设置|应用程序|应用|软件|App\b)\s*[：:]?\s*(.*)$/i)
    const common=/^(?:OBS(?: Studio)?|剪映(?:专业版)?|Cursor|Antigravity|Probe|SG Harness|Daylog|拾光|Everything|Photoshop|Steam|Notion|钉钉|WPS|网易云音乐)$/i
    if(app&&!/文件夹|文件|文档|目录/.test(body)||common.test(body)){
      const name=clean(app?app[2]:body)
      if(name.length>80||/[\\/\x00-\x1f:|*?"<>，,；;]|然后|并且|顺便|再帮|启动后/.test(name))return {kind:'clarify'}
      return {kind:'programs',name,system:!!app&&app[1].startsWith('系统')}
    }
  }
  direct=direct||/^[“"']?[A-Za-z]:[\\/]/.test(body)
  // Additional instructions take precedence over a filename in automatic mode.
  // Quoted names, plain paths and explicit desktop mode keep literal file names.
  if(!explicit&&(match||direct)){
    if(match&&/^(启动|开启|切到|进入|跳转到|调出|launch)$/i.test(match[1])&&!/目录|文件夹/.test(body))return null
    const instruction=body.replace(/"[^"]*"|“[^”]*”|「[^」]*」|《[^》]*》|(?<!\w)'[^']*'|‘[^’]*’|\x60[^\x60]*\x60/g,' TARGET ')
    if(/(?:\b(?:and|then)\b|[,;，；])\s*(?:then\s+)?(?:please\s+)?(?:delete|remove|rename|send|upload|copy|move|summari[sz]e|compare|translate|read|share|write|overwrite|print)\b|(?:并且?|然后|之后|顺便|再|接着|[，,；;。])\s*(?:帮我)?(?:改名|重命名|移动|转发|发送|清空|覆盖)/i.test(instruction))return {kind:'clarify'}
    const literal=/^(?:文件夹|文件|文档|目录)(?:\s+|[：:]\s*)[^，,；;。\s]+$|^[^\s，,；;。]+\.[\w-]{1,12}$|^[^，,；;。\s]+(?:文件夹|文件|目录)$/.test(instruction)
    const followUp=/(?:并(?:且)?|然后|之后|顺便|再|接着|同时|帮我|替我|[，,；;。]|(?<!文件夹|文件|文档|目录)\s)\s*(?:请|帮我|给我|尝试|自动|继续|检查一下)?\s*(?:运行|修改|修复|修正|改成|更改|更新|分析|重构|编译|检查|排查|测试|执行|启动|调试|提交|部署|解决|优化|实现|新增|添加|删除|写入|安装|解释|总结|重写|生成|翻译|验证|review|fix|debug|edit|run|build|refactor|change|update|analy[sz]e)/i
    const problem=/(?:代码|文件|文档|目录|项目|仓库|[\w.-]+\.\w+|TARGET)\s*(?:中|内|里)(?:的|面|出现|存在|所有|\s)|(?:超时|报错|崩溃|故障|异常|漏洞|内存泄漏|性能瓶颈|失败原因|调用链|错误原因|死锁|堆栈|\b(?:bug|error|timeout|issue)s?\b)(?![.\w]|文件夹|文件|目录)/i
    const request=/^(?:修复|修改|重构|调试|排查|分析|解决|优化|实现|执行|运行|测试|检查|提交|部署|编译)(?![.\w]|报告|文件|目录)/
    if(/(?:第\s*\d+\s*行|\bline\s*\d+\b|[.]\w+:\d+|\b(?:function|class)\s+\w+|[.]\w+\s+(?:的|中|里|内|第|报错|超时|异常|错误|运行|崩溃|问题|失败|无法|调用|逻辑|接口|函数|方法))/i.test(instruction))return null
    if(followUp.test(instruction)||!direct&&!literal&&(problem.test(instruction)||request.test(instruction)))return null
  }
  const kind=/文件夹|目录/.test(body)?'folder':/文件|文档/.test(body)?'file':'any'
  if(!direct&&/^(?:一个)?(?:我)?(?:不确定|不知道|不记得)在哪[里儿]?的?(?:文件夹|文件|目录)$/.test(body))return {kind:'needName'}
  if(!direct&&/^(?:选择|一些|几个|多个|一个|几个本地|这些|这几个|下面的|本地的?)?(?:文件夹|目录|文件)$/.test(body))return {kind:'pick',folder:kind==='folder'}
  if(!direct&&/^(?:桌面|下载|下载目录|下载文件夹|文档|文档目录|我的文档|图片目录|视频目录)$/.test(body))return {kind:'known',name:body,search}
  if(!explicit&&!direct&&/^https?:\/\//i.test(body))return {kind:'help'}
  if(!explicit&&!direct&&match){
    const concrete=/文件|文档|目录|[.][\w-]{1,12}(?=$|[\s、，,；;”」》"'])|^[“「《"']/.test(body)
    const openName=/^(打开|open)$/i.test(match[1])
    const namedSearch=/^(找|找找|找一下|搜|搜搜|搜一下|找一找|寻找|找到|帮我找)$/i.test(match[1])&&/^[a-z0-9_ -]{2,60}$/i.test(body)&&!/\b(?:bug|issue|error|todo)s?\b/i.test(body)
    if(!concrete&&!openName&&!namedSearch)return null
  }
  if(!direct)body=body.replace(/^(?:一个)?(?:我)?(?:不确定|不知道|不记得)在哪[里儿]?的?\s*/,'').replace(/^(?:名为|叫做|叫|名字叫|名字是|我不确定在哪[里儿]的|我不知道在哪[里儿]的|不知道在哪[里儿]的|文件夹|目录|文件|文档|几个文件|以下文件|这些文件|多个文件)\s*[：:]?\s*/,'').replace(/^(?:叫做|名为|叫)\s*/,'').replace(/(?:的)?(?:文件夹|目录|文件|文档)$/,'')
  const parts=[]
  let token='',end=''
  const finish=()=>{const item=clean(token);if(item)parts.push(item);token=''}
  for(let i=0;i<body.length;i++){
    const c=body[i]
    if(end){if(c===end)end='';else token+=c;continue}
    const close=({'"':'"','“':'”','「':'」','《':'》','‘':'’',"'":"'",'\x60':'\x60'})[c]
    if(close&&(c!=="'"||!token.trim())){end=close;continue}
    // Split only after a complete target, and keep "Brand and Sales.pdf" literal.
    const english=(c==='a'||c==='A')&&/\s/.test(body[i-1])&&/^and\s/i.test(body.slice(i))
    if(english&&/\.[\w-]{1,12}$/.test(token.trim())){
      const rhs=body.slice(i+3).trimStart()
      const repeat=/^open\s+/i.exec(rhs)
      const next=repeat?rhs.slice(repeat[0].length):rhs
      if(!/^(?:[^,，；;\n]*|["“「《'‘\x60][^"”」》'’\x60\n]*)\.[\w-]{1,12}(?:$|[\s,，、;；"”」》'’\x60])/i.test(next))return {kind:'clarify'}
      finish();i=body.length-next.length-1;continue
    }
    const joiner=c==='和'||c==='与'?1:body.startsWith('以及',i)?2:0
    if(joiner&&(/\.[\w-]+$/.test(token.trim())||/["”」》'’\x60]/.test(body[i-1])||/^\s*[a-z]:\\/i.test(body.slice(i+joiner)))){
      finish();i+=joiner-1;continue
    }
    if(/[、，；;\r\n]/.test(c)||c===','&&!direct)finish()
    else token+=c
  }
  if(end)return {kind:'clarify'}
  finish()
  const names=[...new Set(parts)]
  if(!names.length)return {kind:'pick',folder:kind==='folder'}
  return {kind:'files',type:direct?'any':kind,names,search:search&&!/并打开|然后打开/.test(raw)}
}
// Keep the fast path deliberately narrower than the rules-only fallback.
function simpleIntent(text){
  const plan=desktopIntent(text)
  if(!plan)return null
  if(plan.kind==='clarify')return plan
  if(/(?:并且?|然后|再|顺便|同时|[，,；;])\s*(?:帮我)?(?:删除|修改|覆盖|清空|移动|发送|发消息|运行|执行|重命名)/.test(text))return null
  if(['pick','known','needName','programs','apps'].includes(plan.kind))return plan
  if(plan.kind!=='files')return null
  const names=plan.names
  if(names.some(n=>n.length>180||/(?:帮我|哪[儿里]|应该|上次|之前|最近|昨天|刚才|好像|可能|记得|不确定|那个|然后|顺便|再帮|并且|有个|帮忙|能否|我想|发消息|发送|并发|中有|报错|有\s*bug|思路)/i.test(n)))return null
  if(plan.names.length>1||plan.type!=='any')return plan
  return /^(?:[a-z]:[\\/]|[\w.-]+$)|\.[\w-]{1,12}$/i.test(names[0])||/["“「《]/.test(text)?plan:null
}
// Only standalone, explicit requests for documents are eligible inside chat.
function localDocument(text){
  text=text.trim()
  if(!/^(?:请|帮我|麻烦|请帮我|能否|给我|直接)*\s*(?:打开|查找|找到|搜索|open\b|find\b)/i.test(text)||conflictsWithLaunch(text))return false
  const plan=simpleIntent(text)
  return plan?.kind==='files'&&plan.type!=='folder'&&plan.names.length>0&&plan.names.every(n=>/\.(?:pdf|docx|xlsx|pptx|md|txt|csv|png|jpe?g|mp4|wav|mp3)$/i.test(n)&&!/[，,;；。]|然后|并且|总结|分析|删除|修改|执行|发送|下载/.test(n))
}
if(typeof module!=='undefined')module.exports={systemApps,groupRequest,localDocument,desktopIntent,simpleIntent,appCatalog,appKey,mentionedApps,shortcutCatalog,conflictsWithLaunch}
