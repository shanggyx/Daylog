'use strict'
const path=require('node:path'),fs=require('node:fs')
const run=require('node:util').promisify(require('node:child_process').execFile)
function launchWindow(exe,args,cwd,signal){
  signal?.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const child=require('node:child_process').spawn(exe,args,{cwd,stdio:'ignore',detached:true})
    child.once('error',()=>reject(Error('Windows 未能启动此应用。')))
    child.once('spawn',()=>{child.unref();resolve()})
  })
}
const {appCatalog,systemApps}=require('../ui/intent.js')
const root=process.env.SystemRoot||'C:\\Windows'
const sys=path.join(root,'System32')
const ps=path.join(sys,'WindowsPowerShell','v1.0','powershell.exe')
const sites={hunyuan:'https://hunyuan.tencent.com/',deepseek:'https://chat.deepseek.com/',chatgpt:'https://chatgpt.com/',gemini:'https://gemini.google.com/'}
const fallback={feishu:'https://www.feishu.cn/',doubao:'https://www.doubao.com/chat/',yuanbao:'https://yuanbao.tencent.com/'}
const tools={
  taskManager:'Taskmgr.exe',devices:'devmgmt.msc',diskManager:'diskmgmt.msc',services:'services.msc',
  events:'eventvwr.msc',resources:'resmon.exe',systemInfo:'msinfo32.exe',control:'control.exe',
  network:'ncpa.cpl',startup:'ms-settings:startupapps',sound:'ms-settings:sound',
  bluetooth:'ms-settings:bluetooth',display:'ms-settings:display',environment:'rundll32.exe'
}
async function script(file,signal,client='',runner=run){
  signal?.throwIfAborted()
  const command=fs.readFileSync(path.join(__dirname,file),'utf8').replace(/^\uFEFF/,'')
  try{
    const {stdout}=await runner(ps,['-NoProfile','-NonInteractive','-STA','-Command',command],{
      signal,timeout:16000,windowsHide:true,maxBuffer:2*1024*1024,
      env:{...process.env,PSModulePath:path.join(path.dirname(ps),'Modules'),DAYLOG_DESKTOP_APP:client}
    })
    return stdout.trim()
  }catch{
    signal?.throwIfAborted()
    throw Error('无法读取 Windows 应用信息，请稍后重试。')
  }
}
const fold=s=>s.normalize('NFKC').toLowerCase().replace(/\.exe$/,'').replace(/[\s_.-]/g,'')
const visibleName=s=>typeof s==='string'&&s.trim()&&s.length<=160&&!/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s)
function programList(rows){
  const map=new Map()
  for(const {name,target,id} of rows){
    if(!visibleName(name)||/卸载|反安装|uninstall|unins\d*\.exe|(?:^|[\\ ])(?:setup|updater?)\.exe/i.test(name+' '+target))continue
    const store=typeof id==='string'&&/^[A-Za-z0-9.-]+_[A-Za-z0-9]+![A-Za-z0-9.-]+$/.test(id)
    if(!store&&(typeof target!=='string'||!/^[a-z]:\\[^<>:"|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]+\.exe$/i.test(target)))continue
    const location=store?id:target
    map.set(location.toLowerCase(),{program:store?'store':'desktop',name:name.replace(/\.exe$/i,''),path:location})
  }
  return [...map.values()]
}
const hints={
  taskManager:'查看进程和性能',devices:'查看硬件和驱动程序',diskManager:'查看磁盘、分区和卷',services:'查看 Windows 服务',
  events:'查看应用和系统日志',resources:'查看磁盘和网络活动',systemInfo:'查看硬件和系统配置',control:'所有控制面板项',
  network:'查看网络适配器',environment:'查看或编辑用户和系统变量',startup:'设置开机启动的应用',sound:'选择输入和输出设备',
  bluetooth:'管理蓝牙设备',display:'调整分辨率和缩放'
}
const systemList=Object.entries(systemApps).map(([id,[name,...aliases]])=>({program:'system',name,id,aliases,hint:hints[id],path:tools[id]}))
function matches(items,query){
  const q=fold(query)
  if(query&&!q)return []
  const rank=item=>Math.min(...[item.name,...(item.aliases||[]),...(item.program==='desktop'?[path.win32.basename(item.path)]:[])].map(value=>{
    const v=fold(value)
    return v===q?0:v.startsWith(q)?1:v.includes(q)?2:3
  }))
  return items.map(item=>[rank(item),item]).filter(([n])=>n<3)
    .sort(([a,x],[b,y])=>a-b||x.name.localeCompare(y.name,'zh-CN')).map(([,item])=>item)
}
class AppLauncher{
  constructor(shell,{runner=run,now=Date.now,start=launchWindow}={}){Object.assign(this,{shell,runner,now,start})}
  async find({name='',system=false},signal){
    if(system)return matches(systemList,name)
    const now=this.now()
    if(!this.cache||now<this.at||now-this.at>60000){
      const raw=await script('installed-apps.ps1',signal,'',this.runner)
      signal?.throwIfAborted()
      this.cache=programList(JSON.parse(raw))
      this.at=now
    }
    return matches(this.cache,name)
  }
  async open(id,signal){
    if(!Object.hasOwn(appCatalog,id))throw Error('不支持此应用')
    const label=appCatalog[id][0]
    signal?.throwIfAborted()
    if(Object.hasOwn(tools,id)){
      const target=tools[id]
      if(target.startsWith('ms-settings:'))await this.shell.openExternal(target)
      else if(id==='environment'){
        // Fixed Windows control panel entry, never an argument from task text.
        await this.start(path.join(sys,target),['sysdm.cpl,EditEnvironmentVariables'],sys,signal)
      }else await this.openFile(path.join(sys,target))
    }else if(Object.hasOwn(sites,id))await this.shell.openExternal(sites[id])
    else{
      const code=await script('launch-app.ps1',signal,id,this.runner)
      if(code==='running')return {status:'attention',note:label+' 已在运行，请从任务栏或托盘打开。未启动第二个客户端。'}
      if(code==='unavailable'&&Object.hasOwn(fallback,id)){
        signal?.throwIfAborted()
        await this.shell.openExternal(fallback[id])
        return {status:'done',answer:'已请求打开'+label+'网页版'}
      }
      if(code!=='opened')return {status:'attention',note:'未能直接启动 '+label+'，可用「打开应用」按名称查找。'}
    }
    return {status:'done',answer:'已请求打开 '+label+(Object.hasOwn(sites,id)?' 网页版':'')}
  }
  async openFile(file){
    const error=await this.shell.openPath(file)
    if(error)throw Error('无法启动，请检查应用是否仍已安装。')
  }
  async select(item,signal){
    signal?.throwIfAborted()
    if(item.program==='system')return this.open(item.id,signal)
    if(!this.cache?.includes(item))throw Error('应用列表已刷新，请重新查找。')
    if(item.program==='store'){
      await this.start(path.join(root,'explorer.exe'),['shell:AppsFolder\\'+item.path],root,signal)
    }else{
      // Only launch a registered, local executable without shortcut parameters.
      const file=await fs.promises.realpath(item.path)
      if(!file.toLowerCase().endsWith('.exe')||!path.isAbsolute(file)||file.startsWith('\\\\')||!(await fs.promises.stat(file)).isFile())throw Error('应用路径已变化，请重新查找。')
      signal?.throwIfAborted()
      if(/^(?:QQ|Weixin|WeChat)\.exe$/i.test(path.basename(file)))
        return this.open(/^qq\.exe$/i.test(path.basename(file))?'qq':'wechat',signal)
      await this.start(file,[],path.dirname(file),signal)
    }
    return {status:'done',answer:'已请求打开 '+item.name}
  }
}
module.exports={AppLauncher,programList,matches,tools}