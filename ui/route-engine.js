'use strict'
// One local linear SVM per application. This module neither executes actions
// nor contacts providers. Scores are decision margins, not probabilities.
;(function(root){
  const m=root.RouteWeights
  const classify=raw=>{
    if(!m||typeof raw!=='string')return null
    const norm=raw.normalize('NFKC').toLowerCase().trim().replace(/\s+/gu,' ')
    if(!norm||norm.length>1024)return null
    const text=Array.from(norm),counts=new Map(),scores=m.b.map(()=>0)
    for(let i=0;i<text.length;i++){
      let g=''
      for(let j=i;j<Math.min(i+m.n,text.length);j++){
        g+=text[j]
        if(Object.hasOwn(m.features,g))counts.set(g,m.binary?1:(counts.get(g)||0)+1)
      }
    }
    let sum=0
    for(const [word,n] of counts){
      const w=m.features[word],amount=w[0]*n
      sum+=amount*amount
      for(let j=0;j<scores.length;j++)scores[j]+=amount*w[1+j]
    }
    if(!sum)return null
    const order=scores.map((x,i)=>[x/Math.sqrt(sum)+m.b[i],m.labels[i]]).sort((a,b)=>b[0]-a[0])
    const margin=order[0][0]-order[1][0],score=order[0][0]
    return {label:order[0][1],margin,score,runnerUp:order[1][1],usable:margin>=.14&&score>-.48}
  }
  const x=Object.freeze({classify,decide,trained:m?.trained??0})
  if(typeof module!=='undefined')module.exports=x
  else root.LocalRouting=x

  function decide(text){
    const full=String(text||'').trim()
    if(!full)return {label:'',source:'empty'}
    // A rejected action can precede a different request. Recognise that action
    // locally for suggestions; never execute a shortened command or upload it.
    const separated=full.match(/^(?:(?:请|先|麻烦|帮我|现在)\s*)*(?:不要|别|请勿|禁止|不是(?:让你)?|不必|无需|不用|不需要|先别|do not\b|don['’]t\b|instead of\b)[^，,;；。\n]{2,110}[，,;；。\n]+\s*(.{4,})$/iu)
    const positive=separated?.[1]?.trim()
    if(/^(?:先|请|现在|暂时|麻烦|\s)*(?:停(?:下|止|一停)|取消|中止|终止|放弃|暂停|等一下|别(?:弄|做|动|急|继续|处理)|不要(?:做|动|继续|再|处理)|算了|hold off\b|stop\b|cancel\b)/i.test(full))return {label:'clarify',source:'guard'}
    const mixed=!!positive&&!/^(?:别|请勿|不|禁止|等待|取消|等等|停止|算了|暂停|cancel\b|wait\b|stop\b)/i.test(positive)
    const raw=mixed?positive:full
    const p=classify(raw)
    const decision=(label,source)=>({label,source,margin:p?Number(p.margin.toFixed(3)):null,...(mixed?{contrast:true,focus:raw}:{})})
    const has=r=>r.test(raw)
    const pause=/^(?:请|先|帮我|麻烦|现在|嗯|还是|\s)*(?:先等|停一下|暂停|别|不用|不需要|不要|请勿|不许|禁止|切勿|无需|不必|不准|取消|算了|等一下)|^(?:please\s+)?(?:do not|don['’]t|cancel|stop|never mind|hold off)\b/i
    if(has(pause)||/禁止.{0,8}(?:执行|操作|查找|打开|启动)|(?:取消|暂停|不要|切勿|先别|先不)(?:执行|操作|启动|运行|发出去)|\b(?:cancel (?:it|this)|hold off|do nothing|do not execute)\b/i.test(full))return decision('clarify','guard')
    if(mixed&&/(?:不要|禁止|别|勿|无需)(?:读取|检索|查询|访问|使用|翻看|调出|发送|上传|查看)(?:我的|本地|本机|个人|任何)?(?:资料|数据|记录|日记|活动|历史|笔记|文件|文档|聊天)|\b(?:do not|don['’]t) (?:read|send|use|search|access)\b/i.test(full)&&!/改写|润色|翻译|定位|所在目录|rephrase|translate/i.test(raw))return decision('clarify','guard')
    // An unclear reference should not become a request to search private notes.
    const unresolved=/(?:就|按|弄|把|改|修|换|删|做|放|发|推|挪|加|处理|恢复|塞)?(?:那个|这个|它|那一项|上面那个|刚才那个|那一份|之前那个|同一个)(?:啥|东西|玩意儿?|事|弄|解决|搞|加|放|塞|改|拿|处理|一下|照旧|发|移动|移[入到]|作废|撤销|转发|修复|给)|^(?:照旧|你看着办|继续吧|再来一次|按上次的|接着来|还是上次那样)[。.!！ ]*$|\b(?:that thing|that one|it instead|same as (?:last time|before)|do (?:that|it)|the other one)\b/i
    const reference=/(?:[a-z]:[\\/]|[\w-]+[.](?:txt|pdf|md|ini|jsonl?|csv|js|docx?|xls[x]?|png|mp[34])\b|^\/|“[^”]+”|「[^」]+」)/i
    if(unresolved.test(raw)&&!reference.test(raw))return decision('clarify','unclear')
    if(has(/(?:撰写|润色|拟写|写一[篇份段封条]|起草|生成|构思|编写|拟一).{0,55}(?:邮件|通知|短信|摘要|公文|报告|文案|稿子|范文|发言稿|介绍信|申请书|贺词)|(?:翻译|译成|改写成|重写成).{0,22}(?:英文|汉语|英语|中文|日语|法语|简短|礼貌|简洁|正式|口语)|\b(?:give|provide|make)\s+me\s+(?:a |an )?.{0,22}(?:version|summary|caption|slogan|translation)\b/i)&&
       !has(/项目|工程|模块|应用程序|读文件|发给|上传|本机资料|我的工作|本人工作|工作记录|自动发送|代码|脚本|打开|查找|运行|\.(?:txt|md|docx?|pdf)|\b(?:app|project|code|file|my (?:work|day|tasks))\b/i))return decision('api','rule')
    const office=/个人|本机|桌面|浏览器|电脑|开启|打开|运行|执行|发送|上传|下载|文件|附件|资料|日记|活动|文档|记录|工作|任务|仓库|工程|项目|组件|模块|源码|代码|脚本|程序|页面|应用|后台|接口|\b(?:files?|docs?|project|repo|app|module|code|component|folder|notebook|open|history|activity)\b/i
    if(!reference.test(raw)&&!office.test(raw)&&has(/(?:啥意思|是什么意思|指什么|什么含义|帮我(?:想|构思|起|拟)|想[几个一二三四五六七八九十0-9]+.{0,12}(?:名字|标题|标签|口号|文案))|^(?:please\s+)?(?:suggest|brainstorm|think of|compose|draft|generate|propose)\s+.{0,64}(?:names?|titles?|tags?|captions?|briefs?|slogans?|phrases?|ideas?)\b/i))return decision('api','rule')
    if(has(/(?:工程|仓库|项目|代码|应用|软件|脚本|程序|组件|模块|函数).{0,46}(?:闪退|崩溃|出错|报错|白屏|异常|失效|无响应|卡死|打不开).{0,30}(?:修|排[查错]|改好|处理|解决)|\b(?:debug|fix|repair)\b.{0,48}\b(?:crash\w*|broken|fails?|regression|exception|errors?|bug)\b/i)&&!has(/只解释|只建议|先别|不要|怎么修|如何修|为什么|建议|原因|如何解决|改写成|概括|解释|翻译|\b(?:how|why|explain|without|do not|suggest)\b/i))return decision('t3','rule')
    if(has(/所在(?:的)?(?:目录|路径|位置)|存在(?:哪里|哪个目录)|在(?:哪个|什么)(?:路径|目录)|(?:定位|打开|显示|弹出).{0,12}(?:所在|所在的|父)目录|\b(?:containing folder|parent directory|where (?:is|are) .+ (?:stored|saved))\b/i)&&!has(/(?:文件|文档|手册|笔记)(?:中|里)|原文|写了|查阅|如何|实现|脚本|开发|修复|代码/))return decision('desktop','rule')
    if(has(/(?:重写|改写|改成|润色|翻译|改得|改.{0,12}(?:客气|口语|友好|正式))|\b(?:rephrase|rewrite|turn .{1,55} into .{0,30}(?:email|note|letter|message|memo))\b/i)&&!has(/(?:源码|脚本|程序|模块|应用|文件|笔记|文档|项目|写入|\.txt|\.md|\.docx|本地|[a-z]:[\\/])|\b(?:code|function|file|script|project)\b/i))return decision('api','rule')
    if(has(/\b(?:fix|repair|debug|implement|extend|update|refactor)\b.{1,70}\b(?:project|codebase|repo|code|test|script|module|component|function)\b|(?:项目|仓库|代码).{0,20}(?:实现|做进去|改好|加上|接入|落地)/i))return decision('t3','rule')
    if(has(/^\/资料(?:\s|$)/))return decision('library','explicit')
    if(has(/^(?:请|帮我|麻烦|可以|能不能|给我)*(?:打开|进入|启动|切到|调出|定位到)|^(?:please )?(?:open|launch|switch to|start)\b/i)&&!has(/代码|报错|崩溃|修复|重构|修改|执行|失败|删除|脚本|发消息|然后|写入|发送|会卡|bug|crash|fail|when |doesn['’]t/i))return decision('desktop','explicit')
    if(has(/(?:用.{1,15}(?:做|搭|开发|弄|写)(?:一|个|款|套)|(?:实现|编写|开发|新增|创建|搭建)(?:一个|一套|个|一款)|(?:重构|修复|调试).{1,25}(?:相关|实现|逻辑|页面|功能|问题)|\b(?:develop|build|implement|program|code|create)\b.{0,24}\b(?:app|component|script|application|tool|function|api|feature|page)\b)/i))return decision('t3','rule')
    if(has(/(?:本机|本地|磁盘|电脑|按名称)(?:查找|搜|找)|\b(?:locate|find|search for)\b.*\.(?:md|txt|pdf|csv|ya?ml|json|log|docx?|ini|xlsx?|pptx?)\b/i)&&!has(/内容|(?:里|中)的|写了|关键词|摘录|\b(?:in|from|quote|inside)\b/i))return decision('desktop','rule')
    if(has(/(?:概括|归纳|总结|找出|读一下).{0,50}\.(?:md|txt|csv|ya?ml|json|log|ini|pdf|docx?|xlsx?|pptx?)\b|(?:from|using|inside|in) .{0,24}(?:docs?|notes?|reports?|documents?|logs?|recordings?)\b/i))return decision('library','rule')
    if(has(/(?:原文|原句|摘录|摘取|第\s*\d+\s*行|哪(?:条|一行)|笔记里|(?:文档|资料|文件)(?:里|中)|(?:录音|手册|清单|笔记|纪要|文档|资料|协议|记录).{0,6}(?:提[到过]|里|上次写|中说|中有|记的)|\.(?:txt|md|csv|log|ini|jsonl?)\s*(?:里|中|写|的内容)|\b(?:in (?:my |the )?(?:notes?|documents?|journal|transcript)|what does .+ say|quote .+ from)\b)/i)&&!has(/写代码|改代码|删除|覆盖|发送|修改|写入|复制到|运行脚本/))return decision('library','rule')
    if(has(/^(?:翻译|润色|改写这段|写一封|帮我写一封|用.{1,4}解释|what is\b|how does\b|translate\b|summarize this\b|draft an? (?:email|message))/i))return decision('api','rule')
    if(has(/(?:修复|改动|修改|调整|重构|实现|调试|编写|接入|更新|扩展|排查|开发).{0,18}(?:代码|源码|工程|项目|接口|模块|脚本|组件|函数|bug)|\b(?:debug|implement|refactor|rebuild|rewrite the code|add unit tests)\b/i))return decision('t3','rule')
    if(has(/(?:介绍|解释|说说|讲讲|说明).{0,15}(?:吗|一下|如何|原理|区别)|说人话|白话|写封信|拟一份/)&&!has(/文件|内容|项目|记录|本地/))return decision('api','rule')
    if(p?.usable&&p.label==='api'&&has(/\b[a-z]:[\\/]|[\\/]users[\\/]|\/home\/|[.](?:txt|json|ini|md|log|csv|pdf|docx?|xlsx?)\b|本机|打开|启动|执行|删除|移动|我的资料/i))return decision('','unsure')
    return p?.usable?decision(p.label,'svm'):decision('','unsure')
  }
})(typeof module!=='undefined'?{RouteWeights:require('./route-weights.js')}:globalThis)
