'use strict'
let pluginTab='sources',sourceCounts={}
function workBar(title,history=false){
  const action=btn('nav',icon('list-filter')+'管理来源','outline','plugins')
  const tabs='<div class="history-tabs flex">'+[['home','整体概览'],['history','历史明细']].map(([id,t])=>btn('nav',t,view===id?'selected':'',id)).join('')+grow+
    (state.hidden?btn('loadSaved',icon('archive-restore')+'加载已保存副本 · '+Object.values(state.pendingCounts).reduce((a,b)=>a+b,0)+' 条','link'):'')+'</div>'
  const period=history&&filters.all?'':'<div class="period-row flex">'+dates()+(unit==='live'?'':btn('now',icon('calendar-days')+'回到今天','link'))+'</div>'
  return heading('历史记录',action+syncBtn())+tabs+period
}
function pluginView(){
  const builtins={chrome:'网页标题、网址与访问时间',edge:'网页标题、网址与访问时间',code:'本地历史中的文件保存记录',git:'选择一个仓库，读取当前分支提交',folder:'选择文件夹，读取最近修改的文件'}
  const sources=[...Object.keys(builtins).map(id=>({id,name:state.labels[id]})),...state.plugins.filter(p=>p.kind==='source')]
  const enabled=p=>!!state.sources[p.id]?.enabled
  const connected=sources.filter(enabled),unused=sources.filter(p=>!enabled(p))
  const ext=pluginTab==='extensions'
  function sourceRow(p){
    const {id,name}=p,s=state.sources[id]||{},on=enabled(p),summary=on&&s.summarize!==false,n=sourceCounts[id]||0
    const detail=(['chrome','edge'].includes(id)?'只读链接 · ':'')+(s.path||builtins[id]||'从 JSON 数组文件读取活动')
    const head='<div class="flex source-name">'+badge(id)+'<div class="grow"><h3>'+esc(name)+(p.kind?' <small>扩展</small>':'')+'</h3><div class="sub clip" title="'+esc(detail)+'">'+esc(detail)+'</div></div></div>'
    const status=on?'<span class="source-live">'+(s.error?(n?'同步失败，保留已加载记录':'同步失败'):s.last?'上次同步 '+dateText(s.last)+' '+time(s.last):'已连接')+'</span>':s.path?'<span class="sub">同步已暂停</span>':''
    const records=n?btn('sourceHistory','查看已加载的 '+n+' 条'+icon('chevron-right'),'link',id):'<span class="sub">本次未加载</span>'
    const toggle=btn('toggle',on?'暂停同步':s.path?'恢复同步':icon('plus')+'连接',on||s.path?'outline':'connect',id)
    return '<article class="source-row"><div class="flex">'+head+grow+(on?btn('syncOne',icon('refresh-cw')+'同步','outline',id):'')+toggle+'</div>'+
      (on||s.path||n?'<div class="source-strip flex">'+status+records+grow+(on?btn('includeSource',icon(summary?'check-square':'square')+'参与总结',summary?'participating':'outline',id):'')+(s.path?btn('clear',icon('unlink')+'断开','link',id):'')+'</div>':'')+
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
  return heading('数据源与插件',ext?btn('install',icon('plus')+'安装插件','primary'):connected.length?btn('sync',icon('refresh-cw')+'同步全部','outline'):'')+
    '<div class="seg source-tabs">'+btn('pluginTab','数据源',!ext?'sel':'','sources')+btn('pluginTab','扩展插件 · '+state.plugins.length,ext?'sel':'','extensions')+'</div>'+
    (ext?'<p class="muted section">安装本机 JSON 清单，为工具箱添加工具，或为工作记录添加新的数据来源。</p><div class="card section">'+(state.plugins.map(extension).join('')||empty('尚未安装扩展插件'))+'</div>':
    '<p class="muted section">'+(connected.length?'切页不会同步。选择「同步」读取原应用，选择「加载」查看拾光中已保存的副本。浏览器只读链接到原文件，退出后释放本次读取的记录。':'连接后手动同步。浏览器只读链接到原文件，退出后释放本次读取的记录。')+'</p>'+group('已连接',connected)+group('可连接',unused))
}
