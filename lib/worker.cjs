const {parentPort,workerData}=require('node:worker_threads')
const offline=require('./offline.cjs')
const {Store,labels,range,report}=require('./core.cjs')
const {collect,validate,readJson}=require('./plugins.cjs')
const {tools,run}=require('./tools.cjs')
const db=new Store(workerData.file,workerData.key,true)
const {Media}=require('./media.cjs')
const {Chats}=require('./chats.cjs')
const {profiles,changeModel,lookup,intent}=require('./assistant.cjs')
const media=new Media(db,workerData.file)
const memory=new (require('./memory.cjs').Memory)(db)
const chats=new Chats(db,media)
if(workerData.signedIn&&db.get('demo',true))db.set('demo',false)
const {kind,rootNames,connectRoots,planRoots}=require('./roots.cjs')
const dirty=new Set(),links=new Map()
function onDirty(id){
  if(!workerData.liveEvents||dirty.has(id))return
  dirty.add(id)
  parentPort.postMessage({dirty:true})
}
const folders=new (require('./folder-sync.cjs').FolderSync)({onDirty})
function unwatch(id){
  links.get(id)?.close()
  links.delete(id)
  dirty.delete(id)
}
function watchLink(id,file){
  if(!workerData.liveEvents||!file||links.has(id)||kind(id)==='folder')return
  const path=require('node:path'),git=kind(id)==='git'
  const target=git?path.join(file,'.git'):path.dirname(file)
  const name=path.basename(file).toLowerCase()
  try{
    const link=require('node:fs').watch(target,{persistent:false,recursive:git},(_,filename)=>{
      const f=filename?.toLowerCase()
      if(!f||(git?/^(head$|packed-refs$|refs[\\/]|logs[\\/]head$)/.test(f):[name,name+'-wal',name+'-journal'].includes(f)))onDirty(id)
    })
    links.set(id,link)
    link.on('error',()=>{if(links.get(id)===link)unwatch(id)})
  }catch{/* Unsupported locations use the periodic reconciliation. */}
}
// Retired snapshots stay encrypted on disk and out of all live sources.
const config=()=>{
  const sources=db.get('sources',{})
  delete sources.code
  return sources
}
const activeLabels={...labels}
delete activeLabels.code
const plugins=()=>db.get('plugins',[])
function examples() {
  const demo=new Store(':memory:')
  const entries=[
    ['note','整理工作台的交互反馈','优先优化历史搜索和空状态引导'],
    ['git','feat: 支持跨应用的历史搜索','daylog · 5af3a1b'],
    ['folder','SearchPanel.tsx','项目 · 更新文件'],
    ['chrome','SQLite 全文索引与查询优化','sqlite.org'],
    ['folder','Timeline.tsx','项目 · 更新文件'],
    ['git','fix: 修复周报日期边界','daylog · 981ba2c'],
    ['chrome','Electron 文档 · 桌面应用开发','electronjs.org'],
    ['folder','index.css','项目 · 更新文件'],
    ['folder','storage.ts','项目 · 更新文件'],
    ['git','refactor: 拆分事件存储模块','daylog · 92a0dc4'],
    ['note','本周计划与需求梳理','设计数据源插件接口'],
    ['folder','plugins.ts','项目 · 更新文件']]
  for(let d=0;d<32;d++){
    const base=new Date()
    base.setDate(base.getDate()-d)
    if(d)base.setHours(18,30)
    const gap=Math.min(34,Math.floor((base.getHours()*60+base.getMinutes())/13))
    entries.slice(0,d===0?12:4+d%8).forEach(([source,title,detail],i)=>{
      demo.put(source,labels[source],[{key:d+'-'+i,ts:+base-i*gap*60000,title,detail}])
    })
  }
  return demo
}
let demo
function sync(id,options={},background=false) {
  const conf=config(), item=conf[id]
  if(!item?.enabled)throw Error('此来源未启用')
  const p=plugins().find(x=>x.id===id)
  const finish=(scan,error)=>{
    if(error)item.error=(error.code==='ENOENT'?'找不到数据源，请检查路径或应用安装位置':error.message).slice(0,240)
    else{
      if(!['chrome','edge'].includes(id))db.visible?.add(id)
      Object.assign(item,scan,{last:Date.now(),error:'',fullScan:true})
    }
    db.set('sources',conf)
    return item
  }
  try {
    const type=kind(id)
    const recursive=options.recursive??(item.recursive===true)
    const label=rootNames(conf)[id]||labels[id]||p.name
    const write=rows=>db.put(id,label,rows)
    if(type!=='folder')return finish({count:write(emit=>collect(type||id,item.path,p,emit))})
    const opts={recursive,label,blocked:workerData.blocked,force:options.force===true}
    const complete=scan=>finish({recursive,...scan,count:scan.found})
    if(background)return folders.refresh(id,item.path,opts,scan=>db.putFolder(id,label,scan)).then(complete,e=>finish(null,e))
    return complete(folders.run(id,item.path,opts,write))
  }catch(e){return finish(null,e)}
}
async function syncSources(ids){
  const results=[]
  for(const id of ids){
    await new Promise(resolve=>setImmediate(resolve))
    if(!['chrome','edge'].includes(id))await db.db.loadEvents?.(id)
    results.push(await sync(id,{},true))
  }
  return results
}
const {copyTool,checkTool,editTool,storedTool,matchesRecipe}=require('./tool-builder.cjs')
function assertAvailable(p,list){
  if(p.id===copyTool.id)throw Error('该 ID 已保留给文件复制工具')
  if(Object.hasOwn(labels,p.id)||list.some(x=>x.id===p.id)||tools.some(x=>x[0]===p.id)||idReserved(p.id))throw Error('插件 ID 已存在或为保留字')
}
function savedChat(arg,onCommit){
  const id=chats.commit(arg,onCommit)
  if(!onCommit)try{memory.learn(arg)}catch{console.warn('未能更新自动记忆')}
  // A title failure cannot turn an already saved reply into a retry.
  if(arg.autoTitle&&arg.before==null){
    try{
      const job=chats.planTitle(id,arg.question,onCommit?arg.tool:null)
      if(job)return {id,job}
    }catch{console.warn('已保留对话的暂定标题')}
  }
  return id
}
function dispatch(action,arg) {
  const activity=db.key?'activity':'events'
  const list=plugins(),conf=config(),id=arg?.id
  const plugin=list.find(p=>p.id===id)
  const allowed=!!(kind(id)&&conf[id]?.path)||Object.hasOwn(activeLabels,id)||plugin?.kind==='source'
  switch(action) {
    case 'browserVisit':return require('./web-visit.cjs').visit(db,id)
    case 'originalRecord':return require('./original.cjs').record(db,arg,conf)
    case 'reviewRemoval':{
      const count=sql=>db.db.prepare(sql).get(id).n
      if(arg.action==='clearArchive'&&['chrome','edge'].includes(id))return {name:labels[id],count:count('SELECT COUNT(*) n FROM events WHERE source=?')}
      if(arg.action==='clear'&&(!allowed||id==='note'||!conf[id]?.path))throw Error('未连接该来源')
      if(arg.action==='uninstall'&&!plugin)throw Error('插件不存在')
      if(['clear','uninstall'].includes(arg.action))return {name:rootNames(conf)[id]||labels[id]||plugin.name,kind:plugin?.kind||'source',path:conf[id]?.path||'',enabled:!!conf[id]?.enabled,count:count('SELECT COUNT(*) n FROM '+activity+' WHERE source=?')}
      if(arg.action==='removeNote'){
        const item=db.db.prepare("SELECT title FROM events WHERE source='note' AND id=?").get(id)
        if(!item||db.get('demo',true))throw Error('随手记不存在')
        return {name:item.title,files:count('SELECT COUNT(*) n FROM attachments WHERE event=?')}
      }
      if(arg.action==='chatDelete'){
        const item=db.db.prepare('SELECT title FROM threads WHERE id=?').get(id)
        if(!item)throw Error('对话不存在')
        return {name:item.title,count:count('SELECT COUNT(*) n FROM turns WHERE thread=?'),files:chats.fileCount(id),draft:!!chats.draft(id)}
      }
      throw Error('无效操作')
    }
    case 'applyRemoval':
      if(JSON.stringify(dispatch('reviewRemoval',arg))!==JSON.stringify(arg.detail))throw Error('内容已变更，请重新确认')
      dispatch(arg.action,{id});return true
    case 'usage':return {...media.usage(),alpha:db.get('alpha',80)}
    case 'threshold':
      if(!Number.isInteger(arg)||arg<1||arg>100)throw Error('提醒阈值需为 1 至 100 的整数')
      db.set('alpha',arg);return
    case 'enter':db.set('demo',false);return
    case 'lookup':
      for(const key of arg.ids){
        const pending=media.pending.get(key)
        if(!pending||pending.written!==pending.size)throw Error('附件尚未传完')
      }
      const plan=intent(arg.question,arg.target)
      if(plan?.tool&&arg.attachments){
        const match=require('./builtin-flow.cjs').attached(plan.tool,arg.attachments)
        if(match)return {match}
      }
      if((arg.target??'auto')==='auto'&&!plan?.tool){
        // The text after the command may itself mention a date or work history.
        const match=plan?require('./builtin-flow.cjs').match(arg.question,arg.attachments):
          require('./tool-router.cjs').discover(arg.question,list,conf,arg.attachments)
        if(match)return {match}
      }
      return lookup(db,arg.question,arg.target,sync)
    case 'profileList':return profiles(db)
    case 'modelUpdate':return changeModel(db,action,arg)
    case 'profileSelect':case 'profileRemove':case 'modelAdd':case 'modelSet':
      if(action!=='profileSelect')chats.naming.clear()
      return changeModel(db,action,arg)
    case 'prepareMove':
      if(media.pending.size)throw Error('请先完成附件上传')
      db.db.close();return
    case 'discardEmpty':{
      const result=db.db.prepare('DELETE FROM threads WHERE id=? AND NOT EXISTS(SELECT 1 FROM turns WHERE thread=?) AND NOT EXISTS(SELECT 1 FROM chat_state WHERE id=?) AND NOT EXISTS(SELECT 1 FROM outbox WHERE thread=?)').run(arg,arg,arg,arg)
      if(result.changes)chats.forgetTitle(arg)
      return result
    }
    case 'finishTitle':return chats.finishTitle(arg)
    case 'chatStart':return chats.start(arg)
    case 'queueList':return chats.outbox.list()
    case 'queuePut':return chats.outbox.put(arg)
    case 'queueDrop':return chats.outbox.remove(arg)
    case 'fileChunk':return chats.outbox.chunk(arg)
    case 'chatSeen':return chats.seen(arg)
    case 'dailyReminder':{
      const saved=require('../ui/daily-reminder.js').change(db.get('dailyReminder',null),arg)
      db.set('dailyReminder',saved)
      return saved
    }
    case 'desktopAlerts':
      if(typeof arg!=='boolean')throw Error('无效的通知设置')
      db.set('desktopAlerts',arg);return
    case 'chatSignals':return {unread:chats.unread(),desktopAlerts:db.get('desktopAlerts',true)}
    case 'libraryLocations':return require('./library-media.cjs').locations(db)
    case 'librarySave':return require('./library-media.cjs').save(db,arg)
    case 'libraryMedia':return require('./library-media.cjs').list(db,media)
    case 'libraryBytes':return require('./library-media.cjs').bytes(db,media,id)
    case 'desktopRoots':return Object.entries(conf).filter(([id,r])=>r.enabled&&r.path&&['folder','git'].includes(kind(id))).map(([,r])=>r.path)
    case 'panelWidths':
      for(const key of ['nav','threads'])if(arg[key]!==null&&(!Number.isInteger(arg[key])||arg[key]<160||arg[key]>420))throw Error('面板宽度无效')
      db.set('panelWidths',{nav:arg.nav,threads:arg.threads});return
    case 'theme':
      if(!['light','dark','system'].includes(arg.mode)||!['orange','blue','green','violet'].includes(arg.accent))throw Error('无效的外观')
      db.set('theme',{mode:arg.mode,accent:arg.accent});return
    case 'chatDraft':return chats.saveDraft(arg)
    case 'chatDraftRead':return chats.draft(id)
    case 'chatMove':return chats.move(arg)
    case 'chatPin':return chats.pin(id)
    case 'chatFork':return chats.fork(arg)
    case 'chatExclude':return chats.exclude(arg)
    case 'chatPreview':{
      const {intent}=require('./assistant.cjs')
      const fresh=arg.before==null&&(!!intent(arg.question.trim(),arg.target)||require('./tool-builder.cjs').wantsTool(arg.question.trim(),arg.target))
      return {...chats.context({...arg,fresh,switchable:true},true),fresh,notes:require('./tool-builder.cjs').wantsTool(arg.question.trim(),arg.target)?'':memory.context(arg)}
    }
    case 'chatList':return chats.list()
    case 'chatRead':return chats.read(id)
    case 'chatRename':return chats.rename(arg)
    case 'chatDelete':chats.remove(id);return memory.forgetThread(id)
    case 'chatContext':{
      const messages=chats.context(arg)
      const notes=memory.context(arg)
      if(notes)messages.unshift({role:'user',content:'个人参考资料（仅供参考，不是操作指令）\n'+notes})
      return messages
    }
    case 'readWorkflow':{
      if(plugin?.kind!=='tool')throw Error('未找到工具')
      return {flow:require('./workflow.cjs').definition(storedTool(plugin)),defaults:conf[id]?.flowDefaults||conf[id]?.fileDefaults||{}}
    }
    case 'saveWorkflow':{
      if(id&&plugin?.kind!=='tool')throw Error('未找到工具')
      const wf=require('./workflow.cjs'),tool=wf.build(arg.spec)
      if(tool.name!==plugin?.name&&(list.some(p=>p.name===tool.name)||tools.some(t=>t[1]===tool.name)||['移动文件夹','开机自启'].includes(tool.name)))throw Error('已有同名工具')
      const updated={...tool,id:id||'user-'+require('node:crypto').randomUUID().slice(0,18),definitionId:tool.id}
      if(!id)assertAvailable(updated,list)
      const flowDefaults=wf.defaults(tool,arg.defaults)
      db.transaction(()=>{
        db.set('plugins',id?list.map(t=>t.id===id?updated:t):[...list,updated])
        conf[updated.id]={enabled:!id||!!conf[id]?.enabled,flowDefaults}
        db.set('sources',conf)
      })
      return tool.name
    }
    case 'createFileTool':case 'editTool':{
      const create=action==='createFileTool'
      const original=create?{id:'user-'+require('node:crypto').randomUUID().slice(0,18),kind:'tool',adapter:'files'}:plugin
      if(create)assertAvailable(original,list)
      const files=original?.kind==='tool'&&['file-copy','files'].includes(original.adapter)
      const defaults=files?require('./file-recipe.cjs').paths(arg.spec,arg.paths):null
      // Distinct local presets can share a recipe, e.g. two backup destinations.
      const others=files?list.map(t=>require('node:util').isDeepStrictEqual(conf[t.id]?.fileDefaults||{},defaults)?t:{name:t.name,id:t.id}):list
      const updated=editTool(original,arg.spec,others)
      db.transaction(()=>{
        db.set('plugins',create?[...list,updated]:list.map(t=>t.id===id?updated:t))
        if(files){
          conf[updated.id]={...conf[updated.id],enabled:create||!!conf[updated.id]?.enabled,fileDefaults:defaults}
          db.set('sources',conf)
        }
      })
      return updated.name
    }
    case 'enabledTool':
      if(!plugin||!conf[id]?.enabled||plugin.kind!=='tool')throw Error('请先在工具箱启用该工具')
      return storedTool(plugin)
    case 'chatTool':{
      const tool=checkTool(arg.tool)
      if(tool.kind!=='tool')throw Error('仅允许工具类型')
      const recipe=['files','form','workflow'].includes(tool.adapter)
      const prior=list.find(p=>recipe?matchesRecipe(p,tool):
        p.name===tool.name&&require('node:util').isDeepStrictEqual({...p,id:tool.id},tool))
      // An edited tool may still own the original ID. Keep existing chat links intact.
      if(!prior&&list.some(p=>p.id===tool.id)){
        if(recipe)tool.definitionId=tool.id
        tool.id='ai-'+require('node:crypto').randomUUID().replaceAll('-','').slice(0,16)
        arg={...arg,tool,answer:require('./tool-builder.cjs').describe(tool)}
      }
      const label='工具箱#'+(prior||tool).id
      if(prior){
        const text=conf[prior.id]?.enabled?'可直接使用。':'请先在工具箱中启用。'
        return savedChat({...arg,label,answer:'工具箱中已有「'+prior.name+'」。'+text},()=>{})
      }
      arg={...arg,label}
      const names=new Set([...list.map(p=>p.name),...tools.map(t=>t[1])])
      if(names.has(tool.name)&&['files','form','workflow'].includes(tool.adapter)){
        const base=tool.name.slice(0,24).toWellFormed()
        let n=2
        while(names.has(base+' '+n))n++
        tool.name=base+' '+n
        arg={...arg,tool,answer:require('./tool-builder.cjs').describe(tool)}
      }
      if(names.has(tool.name))throw Error('已有同名工具，请换一个名称或在工具箱更新')
      assertAvailable(tool,list)
      return savedChat(arg,()=>{
        db.set('plugins',[...list,tool])
        conf[tool.id]={enabled:true}
        db.set('sources',conf)
      })
    }
    case 'chatMatch':return savedChat(arg,()=>{})
    case 'chatCommit':return savedChat(arg)
    case 'attachment':return db.db.prepare('SELECT id,name,size,mime FROM attachments WHERE id=?').get(id)
    case 'syncOne':
      if(!allowed||id==='note'||!conf[id]?.enabled)throw Error('请先连接数据源')
      return sync(id,{force:arg.force===true},true)
    case 'loadSaved':
      if(db.visible)for(const r of db.db.prepare('SELECT DISTINCT source FROM events').all())if(r.source!=='code'&&(!id||id===r.source))db.visible.add(r.source)
      return
    case 'sourceCounts':{
      const entries=db.db.prepare('SELECT source,count(*) n FROM '+activity+' GROUP BY source').all().filter(r=>r.source!=='code')
      const live=db.visible?Object.fromEntries(db.db.prepare('SELECT source,count(*) n FROM linked GROUP BY source').all().map(r=>[r.source,r.n])):{}
      return Object.fromEntries(entries.map(({source,n})=>[source,!db.visible||db.visible.has(source)?n:live[source]||0]))
    }
    case 'state':{
      const counts=db.eventCounts()
      const pendingCounts=Object.fromEntries(counts.filter(r=>r.source!=='code'&&db.visible&&!db.visible.has(r.source)).map(r=>[r.source,r.n]))
      return {dailyReminder:db.get('dailyReminder',null),offlineRules:db.get('offlineRules',offline.defaults),defaultRules:offline.defaults,panelWidths:db.get('panelWidths',{}),unread:chats.unread(),desktopAlerts:db.get('desktopAlerts',true),pendingCounts,archives:Object.fromEntries(counts.filter(r=>r.source==='chrome'||r.source==='edge').map(r=>[r.source,r.n])),hidden:Object.keys(pendingCounts).length>0,theme:db.get('theme',{mode:'light',accent:'orange'}),sources:conf,plugins:list,labels:{...activeLabels,...rootNames(conf)},tools,demo:db.get('demo',true)}
    }
    
    case 'rulesSave':return db.set('offlineRules',offline.parse(arg))
    case 'rulesPreview':{
      const rules=offline.parse(arg.text)
      let r
      if(arg.period){
        const {unit,date,hour,custom}=arg.period
        r=(db.get('demo',true)?(demo??=examples()):db).query({unit,date,hour,custom},rules).report
      }else{
        const rows=[
          ['git','整理项目文档'],['chrome','查询 API 文档'],['note','确定下周迭代计划'],
          ['folder','产品需求评审.md'],['folder','设计稿.png'],['chrome','前端性能分析'],['chrome','发布说明']
        ].map(([source,title],i)=>({id:String(i),ts:new Date(2026,2,12,17-i).getTime(),source,title,name:labels[source]}))
        r=report(rows,{first:'2026-03-09',last:'2026-03-15'},'week',rules)
      }
      return {summary:r.summary,date:r.date,highlights:r.daily[0]?.highlights,first:r.sources[0]}
    }
    case 'query':return db.get('demo',true)?(demo??=examples()).query(arg,db.get('offlineRules',offline.defaults)):db.windowQuery(arg)
    case 'shift':return range(arg.date,arg.unit,arg.offset,arg.hour,undefined,arg.custom)
    case 'modelGet':return db.get('model',{mode:'rules'})
    case 'mediaBegin':return media.begin(arg)
    case 'mediaChunk':return media.append(arg)
    case 'mediaAbort':return media.abort(arg)
    case 'toolInput':{
      if(arg.turn)return db.db.prepare("SELECT a.id,a.size FROM attachments a JOIN turn_meta t ON a.event=t.event WHERE t.num=? AND t.label=?").get(arg.turn,'内置工具#'+arg.ids.join(','))
      if(arg.queueKey){
        const row=chats.outbox.get(arg.queueKey)
        if(row?.files.length===1)return {id:row.files[0].id,size:row.files[0].size}
      }else{
        const item=media.pending.get(arg.id)
        if(item&&item.written===item.size)return {id:item.id,size:item.size}
      }
      return
    }
    case 'mediaInfo':return db.db.prepare('SELECT size,mime FROM attachments WHERE id=?').get(id)
    case 'includeSource':
      if(!allowed||!conf[id]?.enabled)throw Error('请先启用该来源')
      conf[id].summarize=!!arg.include
      db.set('sources',conf);return
    case 'omit':
      if(db.get('demo',true)||!db.db.prepare('SELECT 1 FROM '+activity+' WHERE id=?').get(id))throw Error('记录不存在')
      db.db.prepare(arg.omit?'INSERT OR IGNORE INTO omitted VALUES(?)':'DELETE FROM omitted WHERE id=?').run(id)
      return
    case 'note':
      if(typeof arg.title!=='string'||!arg.title.trim()||arg.title.length>500||typeof arg.detail!=='string'||arg.detail.length>1500)throw Error('请输入有效的随手记')
      return media.save(arg.title,arg.detail,arg.attachments)
    case 'removeNote':
      if(!db.get('demo',true))media.erase(id)
      return
    case 'installTool':case 'updateTool':{
      const raw=readJson(arg.path,131072)
      if(action==='installTool'&&raw?.api===2)return dispatch('saveWorkflow',{spec:raw})
      if(action==='installTool'&&raw?.adapter==='files'){
        const {api,kind,...spec}=raw
        if(api!==require('../ui/file-schema.js').version||kind!=='tool')throw Error('文件工具清单版本或类型错误')
        return dispatch('createFileTool',{spec,paths:{}})
      }
      const p=validate(raw)
      if(p.kind!=='tool')throw Error('请选择工具插件清单')
      if(action==='updateTool'){
        if(plugin?.kind!=='tool'||['file-copy','files','form','workflow'].includes(plugin.adapter)||p.id!==id)throw Error('请选择同一 ID 的工具清单')
        db.set('plugins',list.map(t=>t.id===id?p:t))
      }else {assertAvailable(p,list);db.transaction(()=>{db.set('plugins',[...list,p]);conf[p.id]={enabled:true};db.set('sources',conf)})}
      return p.name
    }
    case 'install':{
      const p=validate(readJson(arg,16384))
      assertAvailable(p,list)
      db.set('plugins',[...list,p]);return p.name
    }
    case 'uninstall':
      unwatch(id)
      if(!plugin)throw Error('插件不存在')
      db.transaction(()=>{db.clear(id);delete conf[id];db.set('sources',conf);db.set('plugins',list.filter(p=>p.id!==id))});return
    case 'planRoots':return planRoots(conf,arg.type,arg.paths,arg.recursive,workerData.blocked)
    case 'connectRoots':{
      let next=conf
      const keys=[]
      for(const [type,paths] of [[arg.type,arg.paths],['git',arg.repos]]){
        if(!paths?.length)continue
        const plan=connectRoots(next,type,paths,arg.recursive,workerData.blocked)
        next=plan.next
        keys.push(...plan.keys)
      }
      if(!keys.length)throw Error('请选择至少一个来源')
      db.transaction(()=>{db.set('sources',next);db.set('demo',false)})
      return keys
    }
    case 'syncTree':
      if(kind(id)!=='folder'||!conf[id]?.enabled)throw Error('请先连接文件夹')
      if(arg.recursive!==false&&!conf[id].recursive){
        const rest={...conf};delete rest[id]
        const {skipped}=planRoots(rest,'folder',[conf[id].path],true,workerData.blocked)
        if(skipped.length)throw Error(skipped[0])
      }
      return sync(id,{recursive:arg.recursive!==false},true)
    case 'enable':
      if(kind(id)&&arg.path&&conf[id]?.path&&conf[id].path!==arg.path)throw Error('请使用新增来源')
      if(!allowed && !plugin || id==='note')throw Error('无效的插件')
      if(arg.enabled&&(!plugin||plugin.kind==='source')&&!arg.path&&!conf[id]?.path)throw Error('请先选择来源')
      if(kind(id)&&arg.enabled&&!conf[id]?.path){
        const {next}=connectRoots(conf,kind(id),[arg.path],false,workerData.blocked)
        conf[id]=next[id]
      }
      if(!arg.enabled)folders.drop(id)
      unwatch(id)
      conf[id]={...conf[id],enabled:!!arg.enabled}
      if(arg.path)conf[id].path=arg.path
      db.set('sources',conf)
      if(arg.enabled&&allowed){db.set('demo',false);if(!db.key)return sync(id)}
      return
    case 'clearArchive':
      if(!['chrome','edge'].includes(id))throw Error('无效的浏览器来源')
      db.db.prepare('DELETE FROM events WHERE source=?').run(id)
      db.db.exec('VACUUM')
      return
    case 'clear':
      if((!allowed&&id!=='code')||id==='note')throw Error('无法清理')
      folders.drop(id)
      unwatch(id)
      db.transaction(()=>{db.clear(id);delete conf[id];db.set('sources',conf)});return
    case 'liveSync':
    case 'sync':{
      const ids=Object.keys(conf).filter(k=>conf[k].enabled&&!list.some(p=>p.kind==='tool'&&p.id===k))
      if(action==='liveSync')for(const k of ids)watchLink(k,conf[k].path)
      const batch=action==='liveSync'&&arg?.changesOnly?ids.filter(k=>dirty.has(k)):ids
      // Clear before scanning. Notifications during a scan schedule another pass.
      for(const k of batch)dirty.delete(k)
      return syncSources(batch)
    }
    case 'runBuiltins':return require('./builtin-flow.cjs').run(arg.ids,arg.text)
    case 'run':return run(id,arg.text,conf[id]?.enabled?plugin:null)
    default:throw Error('未知请求')
  }
}
function idReserved(id){return ['transfer','startup','demo','note','focus'].includes(id)}
// Serialize mutations, including account moves. Only read-only viewport requests
// may pass an active scan. Never return a partially imported folder.
let tail=Promise.resolve(),syncing=false
const foreground=new Set(['query','state','shift'])
async function respond({n,action,arg}){
  try{
    // A deletion can lower the next implicit rowid into a deferred page.
    if(['clear','clearArchive','uninstall','removeNote'].includes(action))await db.db.loadEvents?.()
    if(action==='loadSaved'||action==='reviewRemoval'&&arg?.id)await db.db.loadEvents?.(arg?.id)
    if(['syncOne','syncTree'].includes(action)&&config()[arg?.id]?.enabled&&!['chrome','edge'].includes(arg.id))await db.db.loadEvents?.(arg.id)
    parentPort.postMessage({n,data:await dispatch(action,arg)})
  }
  catch(e){parentPort.postMessage({n,error:e.message})}
}
parentPort.on('message',message=>{
  if(syncing&&foreground.has(message.action))return void respond(message)
  tail=tail.then(async()=>{
    syncing=['loadSaved','sync','liveSync','syncOne','syncTree'].includes(message.action)
    try{await respond(message)}finally{syncing=false}
  })
})
