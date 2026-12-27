'use strict'
// Identical planner in the task composer and the main process. No I/O.
// A prediction is a hint, never an app id, a file name or permission to run.
;(function(root) {
  const node=typeof module!=='undefined'
  const routing=node?require('./route-engine.js'):root.LocalRouting
  const parse=node?require('./library-intent.js'):libraryIntent
  const {desktopIntent:desktop,simpleIntent:simple}=node?require('./intent.js'):root
  const shelf=node?require('./shelf-intent.js'):root.ShelfIntent
  const daily=node?require('./daily-reminder.js'):root.DailyReminder
  const review=node?require('./recap-intent.js'):root.RecapIntent
  const plan=(text,withModel=false)=>{
    const raw=String(text||'').trim()
    const advice=routing.decide(raw)
    function result(route,message='',source=advice.source){
      return {route,message,source,advice:advice.label,margin:advice.margin}
    }
    if(!raw)return result('empty')
    if(/群/.test(raw)&&desktop(raw)?.group)return result('clarify','拾光不再定位群聊。可以打开微信或 QQ 后，在客户端自行搜索。','guard')
    if(raw.includes('【资料引用'))return result('clarify','已插入本机资料。请核对内容后手动选择执行方式，自动分流不会发送选段。','guard')
    if(raw.includes('【工作回顾'))return result('clarify','回顾已插入，自动分流不会转发工作记录。请先核对并手动选择执行方式。','guard')
    const proposed=daily.suggest(raw)
    if(proposed)return {...result('reminder','先核对时间和内容，确认后才启用本机每日提醒。','explicit'),proposed}
    if(/(?:每天|每日|每晚|每早|daily|every day).*(?:提醒|remind)|(?:提醒我|remind me).*(?:每天|每日|daily|every day)/i.test(raw)&&/取消|停止|关闭|不要|别再|不用|别提醒|cancel|stop|disable|don't|do not/i.test(raw))
      return result('clarify','未改变提醒设置。可在工具箱的「每日提醒」中查看或关闭。','guard')
    const scope=parse.boundary(raw)
    if(scope){
      const recap=scope.documentsOnly&&review.intent(advice.focus||raw,advice)
      if(recap)return {...result('recap','只汇总本机已授权的活动记录，不检索文档。','explicit'),period:recap.period}
      const plain=/(?:文字|概括|起草|拟稿|致辞|拟一|草拟|拟写|改写|重写成|说明|解释|只回答|意思|原理|讲讲|举例|翻译|写一|译成|润色|撰写|问题|科普|常识|translat\w*|answer|explain|summari[sz]\w*|rewrite|draft|rephrase)/i.test(raw)
      if(plain&&!/(?:取消|暂停|停止|不许发送|禁止发送|不要发送|不要回答|先别回答|不要联网|\b(?:stop|cancel|do not send)\b)/i.test(raw))
        return result('api','已关闭本次自动检索。只保留文字草稿，选择模型后再提交。','explicit')
      return result('clarify','已关闭本次资料检索，没有访问本机文件或发送内容。','guard')
    }
    if(advice.source==='guard')return result('clarify','本次未提交。要停止进行中的任务，请在委派记录里操作。')
    const focus=advice.focus||raw
    if(advice.source==='unclear')return result('clarify','请补充对象或选择本次要做的事。','unclear')
    const organize=shelf.intent(focus)
    if(organize)return {...result('shelf',organize.message,'explicit'),organize}
    if(advice.contrast&&advice.label==='desktop')return result('clarify','已识别新的定位要求。为避免打开错误目标，请单独输入要定位的文件或目录。')
    const recap=review.intent(focus,advice)
    if(recap)return {...result('recap',recap.message,advice.label==='recap'?advice.source:'explicit'),period:recap.period}
    if(advice.label==='shelf'&&!/^(?:打开|查找|搜索|定位)|建议|怎么|如何|原文|解释|翻译|编写|工程|项目|仓库|代码|脚本|文件(?:里|中)|\b(?:how|explain|find|locate|open|write)\b/i.test(raw)){
      const organize={mode:'type',title:'整理文件',message:'可能是文件管理需求。请先选择本机文件夹和整理方式，尚未移动文件。'}
      return {...result('shelf',organize.message),organize}
    }
    if(advice.contrast){
      if(advice.label==='api')return result('api','建议核对草稿后手动选择文字模型，未发送。')
      if(advice.label==='t3')return result('t3','可将完整要求交给工程成员。请检查限制与目标。')
      if(advice.label==='library'&&raw.length<=512)return result('library','仅在已授权的本机资料中查找，可重新筛选。')
      return result('clarify','包含多种约束，请单独说明当前要做的事。','guard')
    }
    if(!withModel&&/(?:删除|移除|修改|移动|替换|创建|清理).{0,20}(?:项目|工程|仓库)|(?:项目|工程|仓库).{0,18}(?:删除|移除|修改|移动|替换|创建|清理)/.test(raw)&&!/(?:怎么|如何|建议|原文|内容)/.test(raw))return result('t3','工程文件变更，须核对项目和委派权限。','rule')
    const hit=parse(raw)
    if(hit?.tooLong)return result('clarify','资料问题最多 512 字，请缩短后查找。','guard')
    const local=withModel?simple(raw):desktop(raw)
    if(!hit&&advice.label==='library'&&advice.source==='svm'&&!local&&(!Number.isFinite(advice.margin)||advice.margin<.42)&&!/(资料|文档|内容|记录|说了|第.{1,5}行|文件|笔记|讲了|录音|原文|查找|本机|手册|备忘|纪要|提到|提过|写过|翻出|摘录|搜索|查阅|写了|怎么用|教程|文献|\.txt|\.md|\.pdf|\b(?:source|extract|quote|notes?|docs?|files?|handbook|look up|find)\b)/i.test(raw))
      return result('clarify','是否要查本机资料？请先明确目标。','unsure')
    const namedQuestion=hit&&(hit.explicit||!local||/里|内容|说了|提到|原文|摘录|记录了|怎么|什么|哪些|如何|写了/.test(raw))
    if(namedQuestion&&!(advice.label==='desktop'&&advice.source==='rule')||advice.label==='library'&&!local&&!/^(?:帮我|请|现在)*(?:删除|移动|转发|运行|执行|重命名|修改|改写|写入|上传|发送|复制到)/.test(raw)){
      if(raw.length>512)return result('clarify','资料问题最多 512 字，请缩短后查找。','guard')
      return result('library','只查本机授权范围，可筛选原文、勾选和插入草稿。',namedQuestion?'explicit':advice.source)
    }
    if(local?.kind==='clarify')return result('clarify','请单独说明需要的本机操作。','guard')
    if(local)return result('desktop','','rule')
    if(withModel)return result('model','','configured')
    if(advice.label==='api')return result('api','建议使用文字问答。选择执行器后再发送，不能操作项目。')
    if(advice.label==='t3')return result('t3','建议交给工程成员，须核对项目并确认执行。')
    if(advice.label==='desktop')return result('clarify','尚未识别可执行的本机操作。请补充具体应用名、文件名或目录。')
    return result('clarify','请补充具体目标和操作，或手动选择执行方式。')
  }
  const api=Object.freeze({plan})
  if(node)module.exports=api
  else root.TaskRouting=api
})(globalThis)
