const {app,BrowserWindow,ipcMain,dialog,shell,clipboard,session,protocol,safeStorage,powerMonitor}=require('electron')
const path=require('node:path'),fs=require('node:fs')
const {Worker}=require('node:worker_threads')
const {startup}=require('./lib/startup.cjs')
const {DatabaseSync}=require('node:sqlite')
const {initialize,warning}=require('./lib/home.cjs')
const {plan,transfer}=require('./lib/transfer.cjs')
const {rootFor,copyWorkspace,publish}=require('./lib/storage.cjs')
const {location}=require('./lib/media.cjs')
const {Accounts}=require('./lib/accounts.cjs')
const {serveMedia}=require('./lib/media.cjs')
const {ModelService}=require('./lib/model.cjs')
protocol.registerSchemesAsPrivileged([{scheme:'daylog-media',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}])

const pathsFor=require('./lib/windows-paths.cjs')
const smoke=process.argv.includes('--smoke')
const handoff=require('./lib/handoff.cjs')
const patches=require('./lib/patch.cjs')
const currentVersion=require('./package.json').version
let ticket=process.env.DAYLOG_HANDOFF,resumedPage
delete process.env.DAYLOG_HANDOFF
if(smoke){
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('use-fake-device-for-media-stream')
  const voiceFixture=path.resolve('.smoke','voice-test.wav')
  if(process.env.DAYLOG_VOICE_TEST==='1'&&fs.existsSync(voiceFixture))app.commandLine.appendSwitch('use-file-for-fake-audio-capture',voiceFixture)
  const temp=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'daylog-smoke-'))
  app.setPath('userData',temp)
}
if(!smoke){
  try{
    const dir=require('./lib/user-paths.cjs').profile('Daylog',app.getPath('userData'),'daylog-storage.json')
    app.setPath('userData',dir)
    app.setPath('sessionData',dir)
  }catch{console.error('原 Daylog 配置不可用，请恢复原位置');app.exit(2);return}
}
if(!app.hasSingleInstanceLock()&&!app.requestSingleInstanceLock())app.quit()
else {
let win,auto,worker,accounts,num=0,transferring=false
const alerts=require('./lib/alerts.cjs').chatAlerts(require('electron'),()=>win,
  generation=>!!accounts?.user&&!accounts.expired()&&!accounts.changing&&accounts.generation===generation,smoke)
const updater=require('./lib/update.cjs')
const {localRuntime,checkWorkspace}=require('./lib/runtime-paths.cjs')
const fullInstall=require('./lib/launch-installer.cjs')
let runtimePaths
const installed=app.isPackaged&&fs.existsSync(path.join(path.dirname(process.execPath),'Daylog.ico'))
const branding=require('./lib/branding.cjs')
const appId=branding.launchId(installed,smoke,app.isPackaged)
app.setAppUserModelId(appId)
let installing=false,relaunching=false,updateOffer=null,checking,updateAbort,checkedAt=0,checkFailed=false
function sendUpdate(status){
  if(win&&!win.isDestroyed())win.webContents.send('daylog-update',status)
}
function summaryOfUpdate(){
  if(!updateOffer)return null
  const {version,bytes,setup}=updateOffer
  const patchBytes=patches.compatible(app.getAppPath(),updateOffer)?updateOffer.patch.bytes:0
  return {version,bytes,patchBytes,source:setup?'本机目录':'GitHub Releases'}
}
function fetchUpdate(url,options){
  if(!require('electron').net.isOnline())throw Error('当前离线，请联网后重试')
  return session.fromPartition('daylog-updates').fetch(url,options)
}
async function checkUpdates(){
  if(installing)throw Error('更新正在安装')
  if(!checking)checking=(async()=>{
    const current=currentVersion
    if(smoke)updateOffer=updater.check(current)
    else {
      const online=await updater.online(fetchUpdate,current)
      if(!installing)updateOffer=online
    }
    const result=summaryOfUpdate()
    checkedAt=Date.now()
    checkFailed=false
    sendUpdate({offer:result,checkedAt,checkFailed})
    return result
  })().catch(e=>{
    checkFailed=true
    sendUpdate({offer:summaryOfUpdate(),checkedAt,checkFailed})
    throw e
  }).finally(()=>{checking=null})
  return checking
}
async function manualCheck(){
  if(!installed)throw Error('请使用 Windows 安装版检查更新')
  if(!smoke&&!require('electron').net.isOnline())throw Error('当前离线，请联网后重试')
  try{return await checkUpdates()}
  catch{
    let local
    try{local=updater.check(currentVersion)}catch{}
    if(!local||installing||updateOffer&&updater.newer(updateOffer.version,local.version))
      throw Error('无法验证 GitHub 最新版本，请检查网络后重试')
    updateOffer=local
    sendUpdate({offer:summaryOfUpdate(),checkedAt,checkFailed:true})
    return summaryOfUpdate()
  }
}
let connection=null,folders={},removal=null,hub,allowAudioUntil=0
const {TaskHub}=require('./lib/tasks.cjs')
const {safeLink}=require('./lib/t3.cjs')
const {Desktop,drives}=require('./lib/desktop.cjs')
function center(){
  if(hub)return hub
  const directories=pathsFor.personalFolders(app)
  const desktop=new Desktop({
    directories,
    connected:()=>smoke?[]:request('desktopRoots'),
    blocked:[app.getPath('userData'),accounts.root],
    roots:()=>{
      if(smoke)return [[path.resolve('.smoke/local-fixture')]]
      const volumes=drives()
      const common=[...new Set([...Object.values(directories),...volumes.flatMap(d=>['Desktop','Downloads','Documents'].map(k=>path.join(d,k)))])]
      return [common,volumes]
    },
    open:p=>smoke?'测试模式不打开真实文件':shell.openPath(p),
    reveal:p=>{if(!smoke)shell.showItemInFolder(p)},
    pick:async folder=>smoke?[]:(await dialog.showOpenDialog(win,{title:folder?'选择文件夹':'选择要打开的文件',properties:folder?['openDirectory']:['openFile','multiSelections']})).filePaths,
    apps:smoke?{find:async()=>[],open:async id=>({status:'done',answer:'模拟打开 '+id})}:
      new (require('./lib/app-launcher.cjs').AppLauncher)(shell)
  })
  return hub=new TaskHub(accounts.file(),safeStorage,{desktop,key:accounts.master})
}
const originals=new (require('./lib/original.cjs').Originals)(
  id=>request('originalRecord',id),()=>smoke?[]:[accounts.root,app.getPath('userData')],
  g=>!!accounts.user&&accounts.generation===g&&!accounts.changing&&!accounts.expired())
const localLibrary=require('./lib/library.cjs').library({
  request,active:g=>!!accounts?.user&&!accounts.expired()&&!accounts.changing&&accounts.generation===g,
  blocked:()=>smoke?[]:reserved(),
  defaults:()=>{
    if(smoke)return [path.resolve('.smoke/local-fixture')]
    const dirs=pathsFor.personalFolders(app)
    return [dirs.desktop,path.join(require('node:os').homedir(),'Desktop'),dirs.documents,dirs.downloads]
  },
  pick:async folder=>{
    if(smoke)return
    const result=await dialog.showOpenDialog(win,{
      title:folder?'添加资料目录 · 仅在本机查找':'选择文本资料 · 仅在本机查找',
      properties:[folder?'openDirectory':'openFile'],
      filters:folder?[]:[{name:'文本资料',extensions:['txt','md','markdown','csv','tsv','json','jsonl','ini','log','yaml','yml','rst']}]
    })
    return result.filePaths[0]
  }
})
const textSession=new (require('./lib/assist-session.cjs').TextSession)()
const diskAnalysis=require('./lib/disk-analysis.cjs').createDiskAnalysis({dialog,window:()=>win})
function detach(){approvals.cancelAll();diskAnalysis.stop();textSession.stop();localLibrary.clear();models.stopTitles();originals.clear();alerts.clear();hub?.close();hub=null;connection=null;removal=null;allowAudioUntil=0}
app.on('before-quit',()=>{require('./lib/workbench.cjs').stopPython();detach()})
let viewer
let toolSession
async function stopWorkspace(){
  viewer=null
  if(toolSession)toolSession.source=null
  require('./lib/workbench.cjs').stopPython()
  folders={}
  detach()
  if(worker)await worker.terminate()
}
let locking=false
async function checkExpiry(){
  if(!win||win.isDestroyed()||!accounts.expired()||locking)return
  // A password change or switch is serialized by Accounts. Never close the new session.
  if(accounts.changing&&!accounts.active)return
  locking=true
  try{
    if(!accounts.user.locking){
      accounts.user.locking=true
      win.webContents.send('daylog-lock')
      await models.run('cancelModel')
      detach()
    }
    if(await accounts.expire(stopWorkspace)&&!win.isDestroyed())win.webContents.reload()
  }catch(e){console.error('无法完成会话锁定',e.message)}
  finally{locking=false}
}
const models=new ModelService(request,safeStorage,delta=>win.webContents.send('daylog-delta',delta),confirm)
let windowReady=false,activateOnLoad=process.argv.includes('--daylog-after-update')||process.env.DAYLOG_RESTART==='1'
// Older update helpers pass installer paths on to the first restarted process.
for(const key of ['DAYLOG_SETUP','DAYLOG_HASH','DAYLOG_TEMP','DAYLOG_EXE','DAYLOG_RESTART','DAYLOG_RESTART_V2','DAYLOG_LOG_DIR'])delete process.env[key]
function activateWindow(){
  if(!windowReady||!win||win.isDestroyed()){
    activateOnLoad=true
    return
  }
  if(win.isMinimized())win.restore()
  win.show()
  win.focus()
}
app.on('second-instance',activateWindow)
const pending=new Map()
const chatDrafts=require('./lib/draft-buffer.cjs').chatRequestQueue(postRequest,()=>accounts.generation)
function request(action,arg){return chatDrafts.request(action,arg)}
function postRequest(action,arg){
  if(!worker){
    worker=new Worker(path.join(__dirname,'lib/worker.cjs'),{workerData:{liveEvents:true,blocked:smoke?[]:[accounts.root,app.getPath('userData')],file:accounts.file(),key:accounts.master,signedIn:!!accounts.user}})
    const activeWorker=worker
    worker.on('message',({n,error,data,dirty})=>{
      if(dirty){
        if(worker===activeWorker&&win&&!win.isDestroyed()&&!accounts.changing&&!accounts.expired())win.webContents.send('daylog-live',accounts.generation)
        return
      }
      const cb=pending.get(n)
      if(cb){pending.delete(n);error?cb.reject(Error(error)):cb.resolve(data)}
    })
    worker.on('error',e=>console.error(e))
    worker.on('exit',()=>{
      worker=null
      for(const p of pending.values())p.reject(Error('后台服务已停止，请重试'))
      pending.clear()
    })
  }
  return new Promise((resolve,reject)=>{
    const n=++num
    pending.set(n,{resolve,reject})
    worker.postMessage({n,action,arg})
  })
}
async function pick(title,folder=false,ext='json',defaultPath=undefined) {
  return (await dialog.showOpenDialog(win,{title,defaultPath,properties:[folder?'openDirectory':'openFile'],filters:folder?[]:[{name:ext,extensions:[ext]}]})).filePaths[0]
}
const approvals=new (require('./lib/copy-approvals.cjs').Approvals)()
const approvalScope=new (require('node:async_hooks').AsyncLocalStorage)()
function confirm(message,detail,{signal=AbortSignal.timeout(120000),token,cloud}={}){
  const {requestId,generation}=approvalScope.getStore()
  if(!cloud)token=requestId
  if(!token||accounts.generation!==generation||accounts.expired())return false
  return approvals.request({token,generation,signal},key=>{
    const event=cloud?{token,cloudPreview:{key,message,...cloud}}:
      {inlineApproval:{key,requestId,message,detail}}
    win.webContents.send('daylog-delta',event)
  })
}
async function relocate(){
  if(accounts.configured&&accounts.user?.id!=='owner')throw Error('只有首个账户可更换所有账户的存储路径')
  if(accounts.active!==1)throw Error('请等待当前操作完成')
  accounts.changing=true
  try{
    const folder=smoke?app.getPath('userData'):await pick('选择新位置，将创建独立的 Daylog 子目录',true)
    if(!folder||(!smoke&&!await confirm('迁移所有账户的数据到新目录？',folder+'\n复制数据库与附件并校验后切换，旧目录保留为备份。请勿在迁移期间关闭程序。')))return false
    detach()
    if(worker){await request('prepareMove');await worker.terminate()}
    let next
    const target=await copyWorkspace(accounts.root,folder,p=>win.webContents.send('daylog-progress',p),target=>{
      next=new DatabaseSync(path.join(target.root,'daylog.sqlite'))
      try{
        next.exec('PRAGMA busy_timeout=4000')
        publish(app.getPath('userData'),target)
      }catch(e){next.close();throw e}
    })
    const old=accounts.db
    accounts.root=target.root
    accounts.db=next
    old.close()
    return true
  }finally{accounts.changing=false}
}
async function saveAttachment(id){
  const item=await request('attachment',{id})
  if(!item||!/^[a-f0-9-]{36}$/.test(id))throw Error('附件不存在')
  const file=location(accounts.file(),id)
  const st=await fs.promises.lstat(file)
  if(!st.isFile()||st.size!==require('./lib/crypto.cjs').diskSize(item.size))throw Error('附件已丢失或损坏')
  const result=await dialog.showSaveDialog(win,{title:'另存附件',defaultPath:path.basename(item.name)})
  if(result.canceled)return false
  const dest=path.resolve(result.filePath)
  if(dest.toLowerCase().startsWith((accounts.root+path.sep).toLowerCase()))throw Error('请选择 Daylog 数据目录以外的位置')
  const {chunks,subkey}=require('./lib/crypto.cjs')
  const output=await fs.promises.open(dest,'wx')
  try{
    await require('node:stream/promises').pipeline(chunks(file,subkey(accounts.master,'media'),id,item.size),output.createWriteStream())
  }catch(e){await output.close();await fs.promises.unlink(dest);throw e}
  finally{await output.close()}
  return true
}
function reserved(){
  return [process.env.SystemRoot,process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.ProgramData,app.getPath('userData'),accounts.root,app.getAppPath(),path.dirname(process.execPath)]
}
async function chatCopy(copy,generation,signal,token){
  const dirs=smoke?{desktop:app.getPath('desktop')}:pathsFor.personalFolders(app)
  const values=await require('./lib/tool-router.cjs').locate(copy,dirs,smoke?[]:await request('desktopRoots'))
  signal.throwIfAborted()
  if(!values)return '已匹配'+copy.name+'，未能唯一确定源或目标，请点击下方工具选择路径。'
  const result=await runUserFlow({id:copy.id,values},generation,false,{definition:copy.definition,signal,token,generation})
  return result?'已通过'+copy.name+'复制完成。\n\n'+result:'已取消'+copy.name+'，未复制。'
}
async function runUserFlow(arg,generation,quick=false,chat=null){
  if(transferring)throw Error('已有文件操作正在进行')
  const alive=()=>generation===accounts.generation&&!accounts.changing&&!accounts.expired()
  // A waiting conversation must not block other conversations or closing the app.
  let ownsTransfer=!chat
  if(ownsTransfer)transferring=true
  async function confirmCopy(job){
    if(job.tool.operation!=='copy')throw Error('请重新选择复制工具')
    const approved=await approvals.ask(chat,job,delta=>win.webContents.send('daylog-delta',delta))
    chat.signal.throwIfAborted()
    if(!approved)return false
    if(transferring)throw Error('已有文件操作正在进行')
    ownsTransfer=transferring=true
    return true
  }
  try{
    const {id,spec}=arg
    const stored=await request('enabledTool',{id})
    if(!alive())throw Error('请重新登录')
    const wf=require('./lib/workflow.cjs')
    if(chat){
      chat.signal.throwIfAborted()
      if(!require('node:util').isDeepStrictEqual(chat.definition,wf.definition(stored)))throw Error('工具已变化，请重试')
    }
    async function check(){
      chat?.signal.throwIfAborted()
      if(!alive()||!require('node:util').isDeepStrictEqual(stored,await request('enabledTool',{id}))||!alive())
        throw Error('工具或账户已变化，请重试')
    }
    let receipt
    const handlers={
      async startupList(){
        await check()
        return JSON.stringify(auto.list(),null,2)
      },
      async readText(file){
        await check()
        return require('./lib/file-recipe.cjs').readText(file,reserved())
      },
      async file(tool,paths,n){
        if(!quick&&tool.operation==='list')tool.rowsOnly=true
        await check()
        receipt=await runFileStep(tool,paths,alive,check,quick?'':'步骤 '+(n+1)+' · ',chat?confirmCopy:null)
        if(!receipt)throw Error('操作已取消')
        return receipt.to??receipt.text??receipt.message
      },
      async model(messages){
        await check()
        const text=await models.run('workflowModel',{messages,check})
        if(!text||!alive())throw Error('已取消或未收到模型结果')
        return text
      }
    }
    if(chat){
      try{return await wf.execute(stored,arg.values,handlers)}
      catch(e){
        if(e.message.endsWith(' · 操作已取消'))return
        throw e
      }
    }
    if(!quick){
      if(stored.adapter!=='workflow'||arg.definitionId!==wf.build(wf.definition(stored)).id)
        throw Error('工具已变化，请重新打开')
      const ids=require('./lib/tool-stream.cjs').chain(stored)
      if(ids){
        await check()
        return await toolSession.workflow(arg.values[stored.inputs[0].id],ids,generation)
      }
      return await wf.execute(stored,arg.values,handlers)
    }
    const preset=stored.adapter==='file-copy'?{adapter:'files',source:'file',operation:'copy'}:stored
    if(preset.adapter!=='files'||spec.adapter!=='files'||spec.source!==preset.source||spec.operation!==preset.operation)
      throw Error('工具已变化，请重新打开')
    const tool=require('./lib/tool-builder.cjs').buildRecipe({...spec,name:stored.name})
    try{await wf.execute(tool,arg.paths,handlers)}catch(e){
      if(e.message.endsWith(' · 操作已取消'))return
      throw e
    }
    return receipt
  }finally{if(ownsTransfer)transferring=false}
}
async function runFileStep(tool,values,alive,check,prefix,confirmCopy){
    const {paths,prepare,execute}=require('./lib/file-recipe.cjs')
    const {from,parent}=paths(tool,values,true)
    const blocked=reserved()
    const op=require('./ui/file-schema.js').operations[tool.operation]
    const job=await prepare(tool,from,parent,blocked)
    if(!alive())return
    if(op.effect==='read')return {text:job.text}
    const preview=job.files.slice(0,6).map(f=>f.rel===f.out?f.rel:f.rel+' → '+f.out)
    const detail=[prefix+tool.summary,job.from+' → '+(job.to||'Windows 回收站'),
      job.files.length+' 个文件 · '+job.bytes+' 字节',...preview,job.files.length>6?'…':'',
      job.matched?'只处理匹配的文件，保留源目录结构。':op.hint].filter(Boolean).join('\n')
    const scope=job.matched?'筛选出的文件':job.tree?'整个文件夹':'文件'
    const approved=confirmCopy?await confirmCopy(job):await confirm('确认'+(tool.operation==='delete'?'移入回收站 · ':op.label)+scope+'？',detail)
    if(!approved)return
    await check()
    if(!alive())return
    const release=center().reserve([job.from,job.to].filter(Boolean))
    try{
      const to=await execute(job,alive,p=>shell.trashItem(p))
      return {to,message:to?op.label+'完成 · '+to:'已移入回收站'}
    }finally{release()}
}
async function moveFolder(arg){
  if(transferring)throw Error('已有移动任务正在进行')
  transferring=true
  try{
    const from=folders.source,folder=folders.parent
    if(!from||!folder||arg.source!==from||arg.parent!==folder)throw Error('请重新选择两个目录')
    const job=plan(from,folder,reserved())
    if(!await confirm('确认移动整个文件夹？',job.from+'\n→ '+job.to+'\n移动后原路径将不再可用。跨盘中断可能只完成部分文件。'))return
    const release=center().reserve([job.from,job.to])
    let dest
    try{dest=await transfer(job,reserved())}finally{release()}
    folders={}
    return dest
  }finally{transferring=false}
}
const fileShelf=require('./lib/file-shelf.cjs').createShelf({
  pick:async()=>{
    const picked=await dialog.showOpenDialog(win,{title:'选择本次整理的文件夹',properties:['openDirectory']})
    return !picked.canceled&&picked.filePaths[0]
  },
  blocked:reserved,
  available:()=>!installing
})
async function handle(action,arg,generation) {
  if(action==='fileShelf')return fileShelf(accounts,arg)
  switch(action) {
    case 'assistList':case 'assistSend':case 'assistAbort':return textSession.handle(accounts,action,arg)
    case 'librarySearch':case 'libraryRead':case 'libraryChoose':case 'libraryForget':case 'libraryCancel':
      return localLibrary.handle(action,arg,generation)
    case 'visitRead':case 'visitOpen':case 'visitPreview':{
      const href=await request('browserVisit',{id:arg?.id})
      if(generation!==accounts.generation||accounts.changing||accounts.expired())throw Error('请重新登录')
      if(action==='visitRead')return href
      if(!href||href!==arg.href)throw Error('网址已变更，请重新查看记录')
      if(action==='visitPreview')return require('./lib/web-visit.cjs').preview(href)
      if(!smoke)await shell.openExternal(href)
      return true
    }
    case 'originalOpen':return originals.open(arg,generation)
    case 'originalRead':return originals.read(arg)
    case 'originalClose':originals.close(arg);return
    case 'originalTarget':{
      const file=await originals.target(arg)
      if(smoke)return
      if(!arg.launch)return shell.showItemInFolder(file)
      if(await shell.openPath(file))throw Error('系统无法打开此文件，请检查默认应用')
      return
    }
    case 'min':win.minimize();return
    case 'max':win.isMaximized()?win.unmaximize():win.maximize();return
    case 'close':win.close();return
    case 'fingerStatus':return smoke?true:require('./lib/fingerprint.cjs').available()
    case 'fingerSettings':
      if(!smoke)await shell.openExternal('ms-settings:signinoptions')
      return
    case 'pickTransfer':{
      if(!['source','parent'].includes(arg)||transferring)throw Error('请稍后再试')
      const dir=await pick(arg==='source'?'选择要移动的文件夹':'选择目标父目录',true)
      if(dir)folders[arg]=dir
      return dir
    }
    case 'fileManifest':return require('./lib/tool-builder.cjs').fileManifest(arg)
    case 'pickToolPath':{
      if(transferring||!['file','folder','parent'].includes(arg))throw Error('请选择有效路径类型')
      const selected=await pick(arg==='parent'?'选择目标文件夹':arg==='folder'?'选择源文件夹':'选择源文件',arg!=='file','*')
      if(generation===accounts.generation&&!accounts.changing&&!accounts.expired())return selected
      return
    }
    case 'builtinPreset':return require('./lib/builtin-flow.cjs').preset(arg.ids,arg.file)
    case 'openToolText':{
      const file=await pick('选择 UTF-8 文本文件',false,'*')
      if(file)return toolSession.select(file,generation)
      return
    }
    case 'runToolPaste':return toolSession.paste(arg.text,arg.ids,generation)
    case 'runToolFile':return toolSession.run(arg.key,arg.ids,generation)
    case 'saveToolText':{
      const {key,turn,ids,text}=arg
      const replay=key||turn
      if(!replay&&(typeof text!=='string'||text.length>2000000))throw Error('工具结果过长')
      const ext=(replay?['json','csv'].includes(ids.at(-1)):arg.json)?'json':'txt'
      const out=await dialog.showSaveDialog(win,{title:'另存完整结果',defaultPath:'Daylog-result.'+ext,filters:[{name:'文本文件',extensions:[...new Set([ext,'txt','json','csv','md'])]}]})
      if(out.canceled||!out.filePath)return
      toolSession.guard(generation)()
      const dest=require('./lib/file-recipe.cjs').local(out.filePath)
      if(!/\.(?:txt|json|csv|md)$/i.test(dest))throw Error('请保存为 TXT、JSON、CSV 或 Markdown 文件')
      if(turn)await toolSession.attachment({turn,ids},ids,generation,null,dest)
      else if(key==='paste')await toolSession.paste(arg.text,ids,generation,dest)
      else if(key)await toolSession.run(key,ids,generation,dest)
      else try{await fs.promises.writeFile(dest,text,{flag:'wx'})}
      catch(e){if(e.code==='EEXIST')throw Error('文件已存在，请换一个名称');throw e}
      return true
    }
    case 'workflowCatalog':return require('./lib/workflow.cjs').catalog
    case 'workflowManifest':return require('./lib/workflow.cjs').compile(arg).flow
    case 'runWorkflow':return runUserFlow(arg,generation)
    case 'runFileTool':return runUserFlow(arg,generation,true)
    case 'moveFolder':return moveFolder(arg)
    case 'threshold':return request(action,arg)
    case 'diskAnalysis':return diskAnalysis.handle(arg,generation,accounts.user?.id==='owner')
    case 'storage':{
      const current=await request('usage')
      return {root:accounts.root,...current,warnings:warning(current,current.alpha)}
    }
    case 'relocate':return relocate()
    case 'saveAttachment':return saveAttachment(arg.id)
    case 'checkUpdate':return manualCheck()
    case 'installUpdate':{
      if(smoke||!installed)throw Error('请使用 Windows 安装版更新')
      const release=updateOffer
      if(!release||arg?.version!==release.version||checking)throw Error('版本已变化，请重新检查')
      if(accounts.active!==1||transferring||models.busy||hub?.db.prepare("SELECT 1 FROM delegation WHERE status IN ('queued','running','starting','waiting','reviewing','localRunning') LIMIT 1").get())throw Error('请先完成正在运行的任务')
      installing=true
      let ready,staged
      const prepareLogin=()=>{
        if(accounts.expired()||!accounts.user)throw Error('登录已过期，请重新登录后更新')
        if(arg.resume!==false){
          const value=handoff.issue(accounts,release.version,arg.position)
          if(!value)throw Error('当前无法接续登录，请取消勾选后再更新')
          process.env.DAYLOG_HANDOFF=value
        }
      }
      try{
        if(arg.light&&patches.compatible(app.getAppPath(),release)){
          updateAbort=new AbortController()
          try{
            const zip=await updater.downloadPatch(fetchUpdate,release,percent=>sendUpdate({percent}),updateAbort.signal)
            updateAbort.signal.throwIfAborted()
            staged=patches.stage(app.getAppPath(),release,zip)
          }catch(e){
            if(updateAbort.signal.aborted)throw e
            throw Error('轻量更新不可用，请重新检查并选择完整安装')
          }
          updateAbort=null
          prepareLogin()
          staged.arm()
          app.relaunch({args:['--daylog-after-update']})
        }else if(arg.light){
          throw Error('运行环境已变化，请重新检查并选择完整安装')
        }else if(release.setup){
          ready=updater.check(currentVersion)
          if(ready?.version!==release.version||ready.sha256!==release.sha256)throw Error('版本已变化，请重新检查')
        }else{
          updateAbort=new AbortController()
          ready=await updater.download(fetchUpdate,release,checkWorkspace(runtimePaths.temp,release.bytes),percent=>sendUpdate({percent}),updateAbort.signal)
          if(updateAbort.signal.aborted)throw Error('下载已取消')
          updateAbort=null
        }
        if(!staged)await fullInstall.launch(ready,app,runtimePaths,prepareLogin)
        relaunching=true
        app.quit()
      }catch(e){
        installing=false
        const cancelled=updateAbort?.signal.aborted
        updateAbort=null
        delete process.env.DAYLOG_HANDOFF
        updater.discard(ready)
        staged?.cancel()
        if(cancelled)throw Error('下载已取消')
        throw e
      }
      return
    }
    case 'modelGuide':{
      const guide=arg==='gpt'?'https://platform.openai.com/api-keys':arg==='gemini'?'https://aistudio.google.com/apikey':arg==='ollama'?'https://docs.ollama.com/openai':arg==='studio'?'https://lmstudio.ai/docs/developer/openai-compat':''
      if(!guide)throw Error('未知指南')
      if(!smoke)await shell.openExternal(guide)
      return
    }
    case 'profileRemove':
      if(!await confirm('删除这条模型配置？','保存的密钥将随配置移除，已经保存的对话仍可查看。'))return models.run('modelRead')
      return models.run(action,arg)
    case 'reviewRemoval':{
      const detail=await request('reviewRemoval',arg)
      const key=require('node:crypto').randomUUID()
      removal={key,action:arg.action,id:arg.id,generation:accounts.generation,expires:Date.now()+120000,detail}
      return {key,...detail}
    }
    case 'applyRemoval':{
      const entry=removal
      removal=null
      if(!entry||entry.key!==arg||entry.generation!==accounts.generation||entry.expires<Date.now())throw Error('确认已过期，请重新操作')
      if(entry.action==='clear')originals.clear()
      const result=await request('applyRemoval',entry)
      if(entry.action==='chatDelete')alerts.close(entry.id)
      return result
    }
    case 'voiceReady':require('./lib/asr.cjs').voiceModel();allowAudioUntil=Date.now()+15000;return true
    case 'transcribe':return require('./lib/asr.cjs').transcribe(arg)
    case 'browseStart':{
      const dir=await pick('选择要只读预览的目录',true)
      if(!dir||generation!==accounts.generation)return
      viewer=new (require('./lib/workbench.cjs').Viewer)(dir,reserved())
      return viewer.read({token:viewer.token})
    }
    case 'browseRead':{
      if(!viewer)throw Error('请重新选择目录')
      return viewer.read(arg)
    }
    case 'browseClose':if(viewer?.token===arg)viewer=null;return
    case 'python':return require('./lib/workbench.cjs').python(arg)
    case 'goalReceipt':return center().get(arg)
    case 'goalChange':{
      const hub=center()
      if(arg.action==='create'&&arg.route!=='api'){
        const member=require('./lib/t3.cjs').providers[arg.route]?.[2]
        if(!member||!arg.project||arg.project!==hub.project)throw Error('请选择已在 T3 打开的项目')
        const judge=hub.profile(arg.review)
        if(!await confirm('允许 T3 执行并自动返工？',[
          member+' · '+arg.model+' · 最多 '+arg.limit+' 轮',arg.project,'目标：'+arg.text,
          '验收：'+(arg.criteria||'按目标验收')+(arg.file?' · 必需文件 '+arg.file:''),
          '每轮回执会发送至 '+judge.model+' · '+judge.base,
          '成员可按 T3 权限修改或删除文件、执行命令及调用外部服务。此授权覆盖全部轮次，可能产生费用。'
        ].join('\n')))return false
        if(generation!==accounts.generation||hub!==center())throw Error('工作区已切换')
      }
      return hub.goals.change(arg)
    }
    case 'jobs':return center().snapshot()
    case 'jobProject':{
      const dir=await pick('选择已在 T3 Code 中打开的项目目录',true)
      if(dir)return center().setProject(dir)
      return
    }
    case 'localScope':{
      const scope=arg==='reset'?'':await pick('选择本次查找范围',true)
      if(scope!==undefined)center().desktop.scope=scope
      return center().desktop.scope||''
    }
    case 'openMatches':return center().openMatches(arg)
    case 'intentRead':return center().intentModel()
    case 'intentModel':return center().setIntentModel(arg)
    case 'intentCancel':return center().cancelSubmission()
    case 'jobSubmit':return center().submit(arg)
    case 'jobApprove':return center().approve(arg)
    case 'jobAction':
      if(arg.action==='release'&&!await confirm('已核对 T3 执行结束？','解除后其他任务可能写入同一目录。'))return
      return center().action(arg.id,arg.action)
    case 'jobOpen':{
      const job=center().get(arg),link=safeLink(job.threadId,job.link)
      if(!link)throw Error('暂无 T3 会话地址')
      await shell.openExternal(link);return
    }
    case 'chatBadge':return alerts.badge(arg,generation)
    case 'chatTimer':return alerts.arm(arg,generation)
    case 'dueSeen':return alerts.close(arg,'due')
    case 'chatNotice':{
      const signals=await request('chatSignals')
      if(signals.desktopAlerts&&(arg.kind==='due'||signals.unread.some(r=>r.id===arg.id)))alerts.show(arg,generation)
      return signals
    }
    case 'chatSeen':{
      const removed=await request(action,arg)
      if(removed)alerts.close(arg.id,'reply')
      return removed
    }
    case 'desktopAlerts':
      await request(action,arg)
      if(!arg)alerts.dismiss()
      return
    case 'discardEmpty':case 'chatStart':case 'queueList':case 'queuePut':case 'queueDrop':case 'fileChunk':
    case 'chatDraft':case 'chatDraftRead':case 'chatMove':case 'chatPin':case 'chatFork':case 'chatExclude':case 'chatPreview':
    case 'dailyReminder':case 'panelWidths':case 'chatList':case 'chatRead':case 'chatRename':case 'theme':return request(action,arg)
    case 'rulesPreview':case 'rulesSave':return request(action,arg)
    case 'chatSend':return models.run(action,{...arg,
      runStream:(ids,signal)=>toolSession.attachment({id:arg.ids?.[0],queueKey:arg.queueKey},ids,generation,signal),
      runCopy:(copy,signal)=>chatCopy(copy,generation,signal,arg.token)})
    case 'rulesSuggest':case 'runForm':case 'generate':case 'profileList':case 'profileSelect':case 'modelRead':case 'modelSave':case 'cloudModels':case 'localModels':case 'modelTest':case 'cancelModel':
      return models.run(action,arg)
    case 'mediaBegin':case 'mediaChunk':case 'mediaAbort':case 'omit':case 'includeSource':
      return request(action,arg)
    case 'chatLink':{
      if(typeof arg!=='string'||arg.length>2048)throw Error('无效链接')
      const link=new URL(arg)
      if(!['https:','http:'].includes(link.protocol)||link.username||link.password)throw Error('仅支持普通网页链接')
      if(await confirm('在浏览器中打开链接？',link.href)&&!smoke)await shell.openExternal(link.href)
      return
    }
    case 'extraImageSave':case 'extraImageCopy':{
      if(!(arg instanceof Uint8Array)||arg.length>85000000)throw Error('图片大小超限')
      const image=require('electron').nativeImage.createFromBuffer(Buffer.from(arg))
      if(image.isEmpty())throw Error('无法读取图片')
      if(action==='extraImageCopy'){clipboard.writeImage(image);return true}
      const out=await dialog.showSaveDialog(win,{defaultPath:'Daylog.png',filters:[{name:'PNG',extensions:['png']}]})
      if(out.canceled)return false
      await fs.promises.writeFile(out.filePath,image.toPNG())
      return true
    }
    case 'copy':clipboard.writeText(arg);return true
    case 'export':{
      const result=await dialog.showSaveDialog(win,{defaultPath:'Daylog-'+arg.date+'.md',filters:[{name:'Markdown',extensions:['md']}]})
      if(result.canceled)return false
      if(!/\.md$/i.test(result.filePath))throw Error('请保存为 .md 文件')
      await fs.promises.writeFile(result.filePath,arg.text,'utf8');return true
    }
    case 'installTool':case 'updateTool':{
      const file=await pick(action==='updateTool'?'选择同一工具的新版清单':'安装工具清单',false,'json',path.join(__dirname,'plugins'))
      if(file)return request(action,{id:arg?.id,path:file})
      return
    }
    case 'install':{
      const file=await pick('选择插件清单',false,'json',path.join(__dirname,'plugins'))
      if(file)return request('install',file)
      return
    }
    case 'addRoot':{
      const prior=typeof arg==='string'?null:connection
      if(typeof arg!=='string'&&(!prior?.paths||arg?.key!==prior.key||prior.generation!==generation||Date.now()>prior.expires))throw Error('选择已过期，请重新添加')
      const id=prior?.id||arg
      if(id!=='folder')throw Error('无效类型')
      const picked=await dialog.showOpenDialog(win,{title:'选择文件夹（可多选）',properties:['openDirectory','multiSelections']})
      if(picked.canceled||!picked.filePaths.length||generation!==accounts.generation)return
      const paths=[...new Set([...(prior?.paths||[]),...picked.filePaths])]
      const plan=recursive=>request('planRoots',{type:id,paths,recursive})
      const tree=await plan(true),top=await plan(false)
      const repos=(await request('planRoots',{type:'git',paths,recursive:false})).accepted
      if(generation!==accounts.generation)return
      connection={id,paths,tree,top,repos,key:require('node:crypto').randomUUID(),generation,expires:Date.now()+300000}
      return {key:connection.key,tree,top,repos,name:'文件夹',roots:true}
    }
    case 'enable':{
      if(arg.id==='code')throw Error('该来源已停用')
      if(!arg.enabled)originals.clear()
      const {id,enabled}=arg, {sources,plugins,labels}=await request('state')
      const plugin=plugins.find(p=>p.id===id)
      let file=sources[id]?.path
      if(enabled&&!file&&plugin?.kind!=='tool'){
        let options
        const owner=accounts.generation
        if(['chrome','edge'].includes(id)){
          const isolated=smoke?app.getPath('userData'):null
          options=arg.custom?[]:pathsFor.sourceOptions(id,undefined,isolated||process.env.LOCALAPPDATA)
          if(!options.length){
            const chosen=await pick('选择浏览器配置目录下的 History 文件',false,'*')
            if(!chosen)return
            if(path.basename(chosen).toLowerCase()!=='history')throw Error('请选择名为 History 的来源')
            options=[pathsFor.selectedSource(id,[chosen],0)]
          }
          file=options[0]
        }else if(['folder','git'].includes(id))throw Error('请使用添加文件夹')
        else if(plugin?.kind==='source') file=await pick('选择数据文件')
        if(!file)return
        if(owner!==accounts.generation)throw Error('请在当前账户重新选择来源')
        connection={id,file,options,key:require('node:crypto').randomUUID(),generation:accounts.generation,expires:Date.now()+120000}
        return {confirm:true,key:connection.key,file,options,name:labels[id]||plugin.name}
      }
      return request('enable',{id,enabled:!!enabled,path:file})
    }
    case 'connectSource':{
      const c=connection;connection=null
      if(!c||(arg?.key||arg)!==c.key||c.generation!==accounts.generation||Date.now()>c.expires)throw Error('连接请求已过期')
      if(c.paths){
        const paths=arg.files===false?[]:(arg.recursive===false?c.top:c.tree).accepted
        const repos=c.repos.filter((_,i)=>Array.isArray(arg.repos)&&arg.repos.includes(i))
        const keys=await request('connectRoots',{type:c.id,paths,repos,recursive:arg.recursive!==false})
        if(arg.sync)return Promise.all(keys.map(id=>request('syncOne',{id})))
        return
      }
      const file=c.options?pathsFor.selectedSource(c.id,c.options,c.options.length===1?0:arg?.index):c.file
      return request('enable',{id:c.id,path:file,enabled:true})
    }
    case 'loadSaved':return request(action,arg)
    case 'autoList':return auto.list()
    case 'autoAdd':{
      const target=await pick('选择登录时启动的程序',false,'exe')
      if(target&&await confirm('每次登录 Windows 时运行此程序？',target))auto.add(target)
      return auto.list()
    }
    case 'autoRemove':
      if(await confirm('取消此应用的登录自启？',arg))auto.remove(arg)
      return auto.list()
    case 'state':{const state=await request('state');if(!state.demo)center();state.browsers=pathsFor.browsers(smoke?{LOCALAPPDATA:app.getPath('userData')}:process.env);return state}
    case 'syncTree':originals.clear();return request(action,arg)
    case 'readWorkflow':case 'saveWorkflow':
    case 'createFileTool':case 'editTool':case 'sourceCounts':case 'liveSync':case 'syncOne':case 'query':case 'shift':case 'note':case 'runBuiltins':case 'run':case 'sync':
      return request(action,arg)
    default:throw Error('不支持的操作')
  }
}
let launchStep='读取当前用户的 Daylog 配置目录'
app.whenReady().then(async()=>{
  const home=app.getPath('userData')
  launchStep='核对原有数据目录'
  const root=smoke?rootFor(home):await initialize(home)
  if(!smoke){
    launchStep='检查应用临时目录和日志目录'
    runtimePaths=localRuntime(app)
  }
  launchStep='打开本地账户'
  if(!smoke&&process.argv.includes('--migrate-storage')){app.exit(root===home?2:0);return}
  let fingerRequest
  let scanFingerprint=smoke?async()=>false:signal=>require('./lib/fingerprint.cjs').verifyFingerprint(win,signal)
  accounts=new Accounts(root,safeStorage,Date.now,async()=>{
    fingerRequest=new AbortController()
    try{
      win.webContents.send('daylog-finger-ready')
      return await scanFingerprint(fingerRequest.signal)
    }finally{fingerRequest=null}
  })
  if(installed&&!smoke){
    resumedPage=handoff.consume(accounts,currentVersion,process.argv.includes('--daylog-after-update')?ticket:null)
  }
  await accounts.restoreOnOpen(!process.argv.includes('--daylog-after-update'))
  ticket=null
  launchStep='初始化桌面窗口'
  const {programs,startup:startupDir}=smoke?{startup:path.join(home,'Startup')}:pathsFor.launchFolders(app)
  if(process.platform==='win32'&&installed&&programs)branding.repairDevelopmentShortcut(shell,programs)
  auto=startup(startupDir,shell,installed&&!smoke?process.execPath:undefined)
  protocol.handle('daylog-media',req=>req.url.startsWith('daylog-media://original/')?originals.serve(req):serveMedia(req,accounts,request))
  session.defaultSession.setPermissionCheckHandler((wc,perm,origin,detail)=>wc===win?.webContents&&perm==='media'&&detail.mediaType==='audio'&&Date.now()<allowAudioUntil)
  session.defaultSession.setPermissionRequestHandler((wc,perm,cb,detail)=>{
    const permitted=wc===win?.webContents&&perm==='media'&&detail.mediaTypes?.length===1&&detail.mediaTypes[0]==='audio'&&Date.now()<allowAudioUntil
    cb(!!permitted)
  })
  const png=path.join(__dirname,'ui/icon.png')
  const windowsIcon=path.join(__dirname,'ui/daylog.ico')
  const appIcon=process.platform==='win32'&&fs.existsSync(windowsIcon)?windowsIcon:png
  win=new BrowserWindow({width:1240,height:840,minWidth:965,minHeight:710,frame:false,show:false,backgroundColor:'#fafaf9',icon:appIcon,webPreferences:{offscreen:smoke,preload:path.join(__dirname,'preload.cjs'),sandbox:true,contextIsolation:true,nodeIntegration:false}})
  if(process.platform==='win32'){
    // Also set the shell identity for frameless windows and patch relaunches.
    const iconPath=installed?path.join(path.dirname(process.execPath),'Daylog.ico'):app.isPackaged?process.execPath:appIcon
    win.setAppDetails({appId,appIconPath:iconPath,appIconIndex:0,
      ...(app.isPackaged?{relaunchCommand:'"'+process.execPath+'"',relaunchDisplayName:'拾光 Daylog'}:{})})
    // An unavailable icon must not prevent opening the account or an update rollback.
    try{win.setIcon(appIcon)}catch{
      try{win.setIcon(png)}catch{if(app.isPackaged)win.setIcon(await app.getFileIcon(process.execPath))}
    }
    if(installed&&!smoke)win.once('show',()=>setImmediate(()=>{
      branding.brandShortcuts(shell,[programs,pathsFor.personalFolders(app).desktop].filter(Boolean),process.execPath)
    }))
  }
  win.setMenu(null)
  win.webContents.on('will-prevent-unload',event=>{
    if(smoke||relaunching||dialog.showMessageBoxSync(win,{
      type:'question',buttons:['继续使用','退出拾光'],defaultId:0,cancelId:0,
      message:'仍有消息正在生成或等待发送',detail:'退出将停止本次回复并丢弃未完成的队列。已保存的草稿和对话会保留。'
    })===1)event.preventDefault()
  })
  const draftWrites=new Set()
  win.on('blur',chatDrafts.flush)
  let normalClose=false,closingDraft=false
  win.on('close',e=>{
    if(transferring||accounts.changing||installing&&!relaunching)e.preventDefault()
    if(!e.defaultPrevented&&draftWrites.size){
      e.preventDefault()
      if(!closingDraft){
        closingDraft=true
        chatDrafts.flush()
        Promise.all([...draftWrites]).then(()=>{
          closingDraft=false
          if(!win.isDestroyed())win.close()
        },()=>{closingDraft=false})
      }
    }
    normalClose=!e.defaultPrevented&&!installing&&!relaunching
    updateAbort?.abort()
  })
  win.on('closed',()=>{
    if(normalClose){
      try{accounts.saveForReopen()}catch{console.warn('下次启动需要手动登录')}
    }
  })
  for(const event of ['did-start-loading','render-process-gone','destroyed']){
    win.webContents.on(event,()=>{diskAnalysis.stop();originals.clear();approvals.cancelAll()})
  }
  win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
  win.webContents.on('will-navigate',(e,url)=>{if(url!==win.webContents.getURL())e.preventDefault()})
  const sendSize=()=>win.webContents.send('daylog-size',win.isMaximized())
  win.on('maximize',sendSize)
  win.on('unmaximize',sendSize)
  win.on('app-command',(e,command)=>{
    if(['browser-backward','browser-forward'].includes(command)){
      e.preventDefault()
      win.webContents.send('daylog-nav',command==='browser-backward'?'back':'forward')
    }
  })
  toolSession=new (require('./lib/tool-session.cjs').ToolSession)(accounts,request,reserved)
  ipcMain.handle('daylog',async(e,action,arg,generation,requestId)=>{
    if(e.senderFrame!==win.webContents.mainFrame)throw Error('无效的请求')
    try{
      if(action==='cancelFinger'){fingerRequest?.abort();return {}}
      if(action==='cancelUpdate'&&updateAbort){updateAbort.abort();return {}}
      if(installing)throw Error('正在安装更新')
      if(action==='autoCheckUpdate'&&installed&&!smoke)return {data:await checkUpdates()}
      if(action==='size')return {data:win.isMaximized()}
      if(['min','max','close'].includes(action))return {data:await handle(action,arg)}
      if(draftWrites.size&&generation===accounts.generation&&
          ['register','login','switchAccount','logout','updateProfile','resetPassword','setRemember','forgetPassword','recoveryCode','setFingerprint','removeFingerprint','useSaved','fingerprintLogin','relocate','installUpdate'].includes(action)){
        chatDrafts.flush()
        await Promise.all([...draftWrites])
      }
      // Relocation holds the account change lock while its confirmation is visible.
      if(action==='decideApproval'){
        if(generation!==accounts.generation||!accounts.user||accounts.expired())throw Error('确认已过期')
        approvals.answer(arg,generation)
        return {}
      }
      const operation=accounts.dispatch(action,arg,generation,(a,v)=>
        approvalScope.run({requestId,generation},()=>handle(a,v,generation)),stopWorkspace)
      if(['chatDraft','queuePut','queueDrop'].includes(action))draftWrites.add(operation)
      const data=await operation.finally(()=>draftWrites.delete(operation))
      if(generation!==undefined&&generation!==accounts.generation)alerts.clear()
      if(action==='session'&&resumedPage){
        if(data.name&&!data.locked)data.position=resumedPage
        resumedPage=null
      }
      return {data}
    }catch(err){return {error:err.message}}
  })
  const expiryCheck=setInterval(checkExpiry,1000)
  expiryCheck.unref()
  powerMonitor.on('resume',checkExpiry)
  win.on('focus',checkExpiry)
  win.on('closed',()=>{clearInterval(expiryCheck);powerMonitor.off('resume',checkExpiry)})
  if(installed&&!smoke){
    const wake=()=>sendUpdate({wake:true})
    powerMonitor.on('resume',wake)
    win.on('closed',()=>powerMonitor.off('resume',wake))
    win.webContents.on('did-finish-load',()=>{
      sendUpdate({offer:summaryOfUpdate(),checkedAt,checkFailed,installed:true})
    })
  }
  launchStep='加载应用界面'
  await win.loadFile(path.join(__dirname,'ui/index.html'))
  windowReady=true
  if(smoke)await require('./tests/smoke.cjs')({win,app,auto,request,accounts,checkExpiry,setScanner:fn=>{scanFingerprint=fn}})
  else if(activateOnLoad)activateWindow()
  else win.show()
  if(!smoke)app.emit('daylog-window-ready')
}).catch(e=>{console.error(e);if(!smoke&&!process.argv.includes('--migrate-storage'))dialog.showErrorBox('拾光启动失败',launchStep+'时出错。\n'+e.message);app.exit(1)})
app.on('window-all-closed',()=>app.quit())
}
