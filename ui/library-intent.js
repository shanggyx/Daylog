'use strict'
function libraryIntent(value){
  const raw=value.trim()
  if(localLookupBoundary(raw))return
  const explicit=/^\/资料(?=\s|$)/.test(raw)
  if(!raw||raw.includes('【资料引用')||raw.length>512&&!explicit)return
  if(explicit&&raw.length>512)return {explicit,tooLong:true}
  const text=raw.replace(/^\/资料\s*/,'')
  if(!explicit){
    if(/^(?:\/|不要|不用|别)|不要查|不想查|请勿|https?:\/\/|daylog:\/\//i.test(text))return
    const askingAbout=/(?:\.[a-z0-9]+|toolkit)[”」》"'\s]*(?:里|中|记录的|提到的)/i.test(text)
    if(!askingAbout&&/复制|移动|删除|改名|重命名|修改|编辑|写入|创建|新建|上传|发送|翻译|去重|排序|另存|打开|下载|运行|执行/.test(text))return
  }
  const ext='(?:txt|md|markdown|csv|tsv|json|jsonl|ini|log|yaml|yml|rst)'
  const match=new RegExp('["“「《\x60]([^"”」》\x60\\\\/]+?\\.'+ext+')["”」》\x60]|([a-z0-9_.-][a-z0-9_.-]*\\.'+ext+')(?![a-z0-9_])|([\\u4e00-\\u9fff\\w-]+\\.'+ext+')(?![a-z0-9_])','i').exec(text)
  const toolkit=/(?:^|[^a-z0-9_-])(toolkit)(?![a-z0-9_.-])/i.exec(text)
  const topic=/^(?:请|帮我|查一下|查找|搜索|找找|搜一下|查查|在|从)*(?:本机|本地|我的)?(?:资料|文档|文件)(?:库)?(?:里面|里|中)(?=的|找|搜|查|有|关于|检索)/
  const local=topic.test(text)
  if(!explicit&&!match&&!toolkit&&!local)return
  const name=(match?.[1]||match?.[2]||match?.[3]?.replace(/^(?:请问|请|帮我|看看|找找|查询|查找|搜索|查一下|告诉我|读取|在|从|问问)+/,'')||toolkit?.[1]||'').trim()
  const direct=match?.index===0&&/^(?:$|\s|里|中)/.test(text.slice(match[0].length))
  if(!explicit&&!local&&!direct&&text!==name&&!/问|查|找|搜|摘|内容|介绍|总结|讲|说|里面|里有|里.*[？?]|在哪|位置|列出|看看|怎么|如何|什么|哪些|写了|显示|查看|读一下|关于|[？?]/.test(text)&&!/^(?:toolkit|[^\s]+\.[a-z0-9]+)\s/i.test(text))return
  const terms=local?text.replace(topic,'').replace(/^(?:有没有|有无|有|查找|查询|搜索|检索|搜一下|查一下|找一下|找找|查查|找|搜|查|的)?(?:关于)?/,''):text
  const query=terms.replace(match?.[0]||toolkit?.[1]||'',' ')
    .replace(/^(?:请问|请|帮我|从|在|看一下|看看|告诉我|给我|读取|查一下|查找|查询|搜索|搜一下|找找|我的|桌面上?的?|本机|本地|资料库?里|文件里|文档里|[「」《》“”\s,，：:])+/,'')
    .replace(/^(?:这个文件|文件|文档)?(?:里面|中的|里边|里|中|的|关于|搜索|查找|查询|找找|找一下|搜一下|查一下|[，,：:\s])*/,'').trim()
  return {name,query:/^(?:有什[么麽]|有什么内容|有什么东西|写了什么|内容|在哪[里儿]?|位置|有哪些内容|大致内容|都有什么|说了什么|讲了什么)?[?？。!！]*$/.test(query)?'':query,explicit}
}
// Check the entire instruction, including suffixes. A filename or a
// high-scoring model suggestion does not authorize a lookup.
function localLookupBoundary(value){
  const text=String(value||'').normalize('NFKC').replace(/(?<=[识分特级个类性判鉴区辨告离])别/g,'□')
  const neg=/(?:未经授权|没有授权|不要|不用|不许|(?<!能)不能|别|请勿|切勿|无需|不需要|不必|禁止|不允许|不想|不得|避免|先不|暂不|(?<!能)不(?=查|看|读|搜|翻|使|访问|扫描|打开|参考|检索|浏览))(?!(?:只是?|光|仅|单单|是))[^。；,，!?！？\n]{0,16}?(?:引用|附带|翻[阅看]?|检索|搜(?:索|寻)?|查(?:阅|找|看|询)?|读取|访问|调用|使用|浏览|打开|依赖|参考|扫描|碰|调取)[^。；,，!?！？\n]{0,42}?(?:本机|本地|电脑|磁盘|桌面|存档|资料|内容|文件|目录|附件|原文|文档|历史|数据|活动|记录|笔记|日记|旧稿|日志|手册|纪要|聊天|工具|toolkit|[.](?:txt|log|md|csv|pdf|ini|docx?|json))|(?:资料|文件|记录|历史|文档|电脑|本机|本地|桌面|[.](?:txt|log|md|csv|pdf|ini|docx?|json))[^。；,，!?！？\n]{0,14}?(?:不要|别|不必|无需|请勿|禁止)(?:再|去)?(?:碰|翻|搜|读|查|使用|打开|访问|扫描)|\b(?:do not|don['’]t|avoid|skip|never|without|no(?: need to)?)\s+(?:(?!only\b|just\b)[a-z-]+\s+){0,4}(?:read|open|check|search|scan|access|inspect|use|using|consider|reference|look|browse|consult|query|fetch)\w*\s+[^,.;!?\n]{0,46}\b(?:history|computer|device|disk|local|personal|activity|data|documents?|folders?|notes?|records?|files?|logs?|the library|toolkit|attachments?)\b/i
  const match=neg.exec(text)
  const pure=/(?:仅|只)(?:用|依靠|根据|依据|基于|做|需要|进行)?(?:纯文字|纯文本|文字回答|你自己的知识|常识|聊天内容|给定文本|上述内容)|(?:别|不要|请勿|禁止|不用)(?:操作电脑|访问本机|查本地|查资料|搜文件)|\b(?:answer from memory|text only|no file access|no local (?:search|lookups?|files?)|no external tools?)\b/i.test(text)
  if(!match&&!pure)return null
  const documentsOnly=!!match&&!pure&&!/电脑|磁盘|本机|本地|桌面|历史|活动|记录|数据|日记|日志|工具|device|disk|local|computer|activity|history|records?|data|logs?/i.test(match[0])
  return {documentsOnly}
}
libraryIntent.boundary=localLookupBoundary
if(typeof module!=='undefined')module.exports=libraryIntent
