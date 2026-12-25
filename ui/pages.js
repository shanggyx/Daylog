'use strict'
let pluginTab='sources',sourceCounts={}
const rootType=id=>id.split(':')[0]
const rootKeys=()=>Object.keys(state.sources).filter(id=>['folder','git'].includes(rootType(id))&&state.sources[id].path)
function addRoots(){
  return btn('addRoot',icon('folder-plus')+'添加文件夹','outline','folder')
}
function rootStatus(id,s){
  if(rootType(id)!=='folder')return '当前分支'
  const scope=s.recursive?'含子目录':'仅顶层'
  const scan=s.found!=null?' · '+s.found+' 个文件':''
  const mode=s.incremental?' · 上次增量 '+s.changed+' 个新增或修改':s.fullScan?' · 上次全量':''
  return scope+scan+mode+(s.skipped?' · '+s.skipped+' 项不可访问':'')+(!s.fullScan&&s.found>s.count?' · 请重新同步补全历史':'')
}
function syncRoot(id,s){
  if(rootType(id)!=='folder')return btn('syncOne',icon('refresh-cw')+'同步','outline',id)
  const tree=s.recursive===true
  return '<div class="folder-sync">'+btn(tree?'syncOne':'syncTree',icon('refresh-cw')+'同步（含子目录）','outline',id)+
    btn(tree?'syncTop':'syncOne','仅同步顶层','outline',id)+'</div>'
}
function rootOverview(groups){
  const ids=rootKeys()
  if(state.demo||!ids.length)return ''
  return '<section class="card roots">'+cardTitle('文件夹与仓库',addRoots())+ids.map(id=>{
    const s=state.sources[id],count=groups.find(g=>g.id===id)?.count||0
    const status=!s.enabled?'已暂停':s.error?'同步失败':s.summarize===false?'已排除总结':state.pendingCounts[id]?'副本未加载':!s.last?'待同步':count?'本期 '+count+' 条':'本期无可总结记录'
    return '<div class="flex root-line">'+badge(rootType(id))+'<div class="grow clip" title="'+esc(s.path)+'"><b>'+esc(state.labels[id])+'</b><div class="sub">'+status+' · '+rootStatus(id,s)+'</div></div>'+
      (s.enabled&&s.summarize===false?btn('includeSource','参与总结','link',id):'')+
      (state.pendingCounts[id]?btn('loadOverview','加载副本','link',id):s.last?btn('sourceHistory','全部时间','link',id):'')+
      (!s.enabled?btn('toggle','恢复同步','outline',id):syncRoot(id,s))+'</div>'
  }).join('')+'</section>'
}
function workBar(title,history=false){
  const action=btn('nav',icon('list-filter')+'管理来源','outline','plugins')
  const tabs='<div class="history-tabs flex">'+[['home','整体概览'],['history','历史明细']].map(([id,t])=>btn('nav',t,view===id?'selected':'',id)).join('')+grow+
    (state.hidden?btn('loadSaved',icon('archive-restore')+'加载已保存副本 · '+Object.values(state.pendingCounts).reduce((a,b)=>a+b,0)+' 条','link'):'')+'</div>'
  const period=history&&filters.all?'':'<div class="period-row flex">'+dates()+(unit==='live'?'':btn('now',icon('calendar-days')+'回到今天','link'))+'</div>'
  return heading('历史记录',(!history&&!state.demo&&!rootKeys().length?addRoots():'')+action+syncBtn())+tabs+period
}
function pluginView(){
  const builtins={chrome:'网页标题、网址与访问时间',edge:'网页标题、网址与访问时间'}
  const sources=[...[...Object.keys(builtins).filter(id=>state.browsers.includes(id)||state.sources[id]?.path||state.archives[id]),...rootKeys()].map(id=>({id,name:state.labels[id]})),...state.plugins.filter(p=>p.kind==='source')]
  const enabled=p=>!!state.sources[p.id]?.enabled
  const connected=sources.filter(enabled),rest=sources.filter(p=>!enabled(p))
  const paused=rest.filter(p=>state.sources[p.id]?.path)
  const unused=rest.filter(p=>!state.sources[p.id]?.path&&state.browsers.includes(p.id))
  const saved=rest.filter(p=>!state.sources[p.id]?.path&&!state.browsers.includes(p.id)&&state.archives[p.id])
  const ext=pluginTab==='extensions'
  function sourceRow(p){
    const {id,name}=p,s=state.sources[id]||{},on=enabled(p),summary=on&&s.summarize!==false,n=sourceCounts[id]||0
    const detail=(['chrome','edge'].includes(id)?'只读链接 · ':'')+(s.path||builtins[id]||'从 JSON 数组文件读取活动')
    const root=['folder','git'].includes(rootType(id))
    const copy=root&&s.path?actionIcon('extraRootPath','copy','复制目录路径',id,'path-copy'):''
    const head='<div class="flex source-name">'+badge(rootType(id))+'<div class="grow"><h3>'+esc(name)+(p.kind?' <small>扩展</small>':'')+'</h3><div class="sub source-location"><span class="clip" title="'+esc(detail)+'">'+esc(detail)+'</span>'+copy+'</div></div></div>'
    const status=on?'<span class="source-live">'+(s.error?(n?'同步失败，保留已加载记录':'同步失败'):s.last?'上次同步 '+dateText(s.last)+' '+time(s.last):'已连接')+'</span>':s.path?'<span class="sub">同步已暂停</span>':''
    const records=n?btn('sourceHistory','查看已加载的 '+n+' 条'+icon('chevron-right'),'link',id):'<span class="sub">本次未加载</span>'
    const toggle=saved.includes(p)?'':btn('toggle',on?'暂停同步':s.path?'恢复同步':icon('plus')+'连接',on||s.path?'outline':'connect',id)
    return '<article class="source-row"><div class="flex">'+head+grow+(on?syncRoot(id,s):'')+toggle+'</div>'+
      (on||s.path||n?'<div class="source-strip flex">'+status+(root?'<span class="sub">'+rootStatus(id,s)+'</span>':'')+records+grow+(on&&rootType(id)==='folder'?btn('rescan','重新全量扫描','link',id):'')+(on?btn('includeSource',icon(summary?'check-square':'square')+'参与总结',summary?'participating':'outline',id):'')+(s.path?btn('clear',icon('unlink')+'断开','link',id):'')+'</div>':'')+
      (state.pendingCounts[id]||state.archives[id]?'<div class="flex sub archive-strip">'+(state.archives[id]?'浏览器旧副本':'拾光加密副本')+' · '+(state.archives[id]||state.pendingCounts[id])+' 条 · '+(state.pendingCounts[id]?'未加载':'已加载')+grow+
        (state.pendingCounts[id]?btn('loadSource','加载此来源副本','link',id):'')+(state.archives[id]?btn('clearArchive','清理拾光旧副本','link',id):'')+'</div>':'')+
      (s.error?'<div class="message">'+esc(s.error)+'</div>':'')+'</article>'
  }
  function extension(p){
    const on=enabled(p),tool=p.kind==='tool'
    return '<div class="line">'+badge('',tool?'wrench':'database')+'<div class="grow"><b>'+esc(p.name)+'</b><span class="sub">'+(tool?'工具箱 · 文本处理':'数据源 · JSON 文件')+' · '+(on?'已启用':'未启用')+'</span></div>'+
      (tool?(on?btn('tool','使用工具','primary',p.id):'')+btn('toggle',on?'停用':'启用','outline',p.id):btn('pluginTab','配置来源','outline','sources'))+
      btn('uninstall','卸载','link danger',p.id)+'</div>'
  }
  const group=(title,list)=>list.length?'<div class="section flex"><h2>'+title+'</h2><span class="count">'+list.length+'</span></div><div class="card sources">'+list.map(sourceRow).join('')+'</div>':''
  return heading('数据源',ext?btn('install',icon('plus')+'安装插件','primary'):connected.length?btn('sync',icon('refresh-cw')+'同步全部','outline'):'')+
    (!ext?'<div class="flex root-add">'+addRoots()+'</div>':'')+
    '<div class="seg source-tabs">'+btn('pluginTab','数据源',!ext?'sel':'','sources')+btn('pluginTab','扩展插件 · '+state.plugins.length,ext?'sel':'','extensions')+'</div>'+
    (ext?'<p class="muted section">安装本机 JSON 清单，为工具箱添加工具，或为工作记录添加新的数据来源。</p><div class="card section">'+(state.plugins.map(extension).join('')||empty('尚未安装扩展插件'))+'</div>':
    '<p class="muted section">添加文件夹可多选。选中 Git 仓库根目录时，可另选当前分支提交。<br>'+(connected.length?'「同步」读取原应用，「加载」只查看已有副本。文件夹首次全量扫描，之后优先增量同步。「同步全部」沿用上次范围。浏览器记录仅本次可见。':'连接后手动同步。浏览器只读链接到原文件，退出后释放本次读取的记录。')+'</p>'+group('已连接',connected)+group('已暂停',paused)+group('可连接',unused)+group('旧副本',saved)+group('扩展来源',rest.filter(p=>p.kind&&!state.sources[p.id]?.path)))
}
