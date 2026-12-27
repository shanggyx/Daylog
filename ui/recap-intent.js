'use strict'
;((root)=>{
 function day(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')}
 // Calendar dates are local civil days. A range includes both named dates.
 const dateToken=/(?<![0-9])(?:(\d{4})\s*[-/年]\s*)?(\d{1,2})\s*(?:月|[-/])\s*(\d{1,2})(?:\s*[日号])?(?![0-9])/g
 const joinDates=/^\s*(?:至|到|[-–—~]|thru|to|through)\s*$/i
 const invalid=(error='日期无效，请选择有效的日历日期。')=>({unit:'invalid',label:'请核对日期',error})
 const serial=x=>Date.UTC(x.getFullYear(),x.getMonth(),x.getDate())/86400000
 function span(start,finish){
  const amount=serial(finish)-serial(start)+1
  if(finish.getFullYear()>9999||start.getFullYear()<1000||finish.getFullYear()===9999&&finish.getMonth()===11&&finish.getDate()===31)return invalid()
  if(amount<1)return invalid('结束日期早于开始日期，请核对日期顺序。')
  const end=new Date(finish);end.setDate(end.getDate()+1)
  return {unit:'custom',custom:{amount,scale:'day',end:+end},label:day(start)+' 至 '+day(finish)}
 }
 function calendar(s,d){
  const matches=[...s.matchAll(dateToken)].filter(m=>m[1]||m[0].includes('月')||m[0].includes('/'))
  if(!matches.length)return
  if(matches.length>2)return invalid('一次请选择一个日期或一段连续日期。')
  const [a,b]=matches
  const build=(m,year)=>{
   const x=new Date(year,+m[2]-1,+m[3])
   return x.getFullYear()===year&&x.getMonth()===+m[2]-1&&x.getDate()===+m[3]&&year>=1000?x:null
  }
  if(a[1]==='0000'||b?.[1]==='0000')return invalid()
  let year=Number(a[1])||d.getFullYear()
  if(!b){
   const x=build(a,year)
   if(!x)return invalid()
   return {date:day(x),unit:'day',label:day(x)}
  }
  if(!joinDates.test(s.slice(a.index+a[0].length,b.index)))return invalid('请用「至」连接同一段日期的起止两天。')
  const cross=Number(b[2])<Number(a[2])
  if(!a[1]&&b[1])year=Number(b[1])-Number(cross)
  if(!a[1]&&!b[1]&&cross&&Number(b[2])<=d.getMonth()+1)year--
  const start=build(a,year),finish=build(b,Number(b[1])||year+Number(cross))
  return start&&finish?span(start,finish):invalid()
 }
 function parse(text,clock=Date.now()){
  const s=text.normalize('NFKC').toLowerCase()
  const d=new Date(clock)
  const dates=calendar(s,d)
  if(dates)return dates
  const back=(n,unit='day',label='')=>{
    if(unit==='month'){d.setDate(1);d.setMonth(d.getMonth()-n)}
    else if(unit==='year')d.setFullYear(d.getFullYear()-n,0,1)
    else d.setDate(d.getDate()-n)
    return {date:day(d),unit,label}
  }
  const period=(amount,scale,label)=>({unit:'custom',custom:{amount,scale,end:clock},label})
  // Calendar weekdays use local time. A bare weekday means its most
  // recent occurrence. Explicit this/last-week ranges are anchored on Monday.
  const weekdays=/(?:上(?:个)?|本|这(?:个)?)?(?:星期|周|礼拜)[一二三四五六日天]|\b(?:(?:last|this)\s+)?(?:mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi
  const hits=[...s.matchAll(weekdays)]
  if(hits.length&&hits.length<=2){
    const index=q=>{
      const key=q.toLowerCase().split(' ').pop().slice(0,3)
      const i=['mon','tue','wed','thu','fri','sat','sun'].indexOf(key)
      return i>=0?i:'一二三四五六日'.indexOf(q.slice(-1).replace('天','日'))
    }
    const first=hits[0][0],a=index(first),isLast=/^(?:上|last)/i.test(first),isThis=/^(?:本|这|this)/i.test(first)
    const localDay=(d.getDay()+6)%7
    const delta=localDay-a+(isLast?7:!isThis&&a>localDay?7:0)
    if(hits.length===1)return back(delta,'day',first+' · '+day(new Date(d.getFullYear(),d.getMonth(),d.getDate()-delta)))
   if(joinDates.test(s.slice(hits[0].index+first.length,hits[1].index))){
    const last=hits[1][0],b=index(last)
    const start=new Date(d.getFullYear(),d.getMonth(),d.getDate()-delta)
    const explicit=/^(上|last|本|这|this)/i.test(last)
    const offset=explicit?b-localDay-(/^(上|last)/i.test(last)?7:0):(b-a+7)%7-delta
    const result=span(start,new Date(d.getFullYear(),d.getMonth(),d.getDate()+offset))
    if(!result.error)result.label=first+' 至 '+last+' · '+result.label
    return result
   }
   return invalid('请使用连续的日期范围。')
  }
  const n=s.match(/(?:最近|近|这|过去|上一个|过去的|last\s+|past\s+|over\s+)\s*([0-9]{1,3}|[一二两三四五六七八九十]|two|three|seven)\s*(个?月|小时|天|周|days?|weeks?|hours?|months?)/)
  if(n){
   const amount=Number(n[1])||({两:2,two:2,three:3,seven:7})[n[1]]||'一二三四五六七八九十'.indexOf(n[1])+1
   const scale=/天|day/.test(n[2])?'day':/周|week/.test(n[2])?'week':/月|month/.test(n[2])?'month':'hour'
   if(amount>0&&amount<=365)return period(amount,scale,'最近 '+amount+({day:' 天',week:' 周',month:' 个月',hour:' 小时'})[scale])
  }
  if(/前天|day before yesterday/.test(s))return back(2,'day','前天')
  if(/昨天|昨日|昨晚|yesterday|last night/.test(s))return back(1,'day','昨天')
  if(/上(?:一)?(?:个)?(?:星期|周|礼拜)|last week/.test(s))return back(7,'week','上周')
  if(/上(?:一)?个?月|last month/.test(s))return back(1,'month','上月')
  if(/上年|去年|last year/.test(s))return back(1,'year','去年')
  if(/这(?:个)?(?:星期|周|礼拜)|本(?:星期|周)|周报|this week|weekly/.test(s))return back(0,'week','本周')
  if(/这个?月|本月|月报|this month|monthly/.test(s))return back(0,'month','本月')
  if(/今年|本年|年报|this year/.test(s))return back(0,'year','今年')
  if(/(?:最近|过去|近)\s*(?:一|1)\s*分钟|\b(?:last|past) (?:1 )?minute\b/.test(s))return period(1,'minute','最近 1 分钟')
  if(/最近|近期|这阵子|这几天|recent|lately/.test(s))return period(7,'day','最近 7 天')
  if(/刚才|刚刚|last hour|past hour/.test(s))return period(1,'hour','最近 1 小时')
  return back(0,'day',/今天|今日|今天的|日报|today/.test(s)?'今天':'今天（可切换）')
 }
 function intent(raw,advice={}){
  const s=String(raw||'').normalize('NFKC').trim()
  if(!s||s.length>600||s.includes('【资料引用')||s.includes('【工作回顾')||/^\s*(?:不要|先不|不必|不想|别|取消|停止|放弃|不用|不要再|暂停)|\b(?:cancel|skip|don't|do not|stop)\b/i.test(s))return null
  const explicit=/^\/(?:回顾|recap|today)(?:$|\s)/i.test(s)
  // A recorded action is different from a request to read a file's contents.
  // Require a time/actor and a past-tense action. Never infer from "file" alone.
  const timeBound=/(?:今天|早上|上午|下午|晚上|昨[天晚日]|前天|刚刚|这[周月几]|最近|过去|本[周月年]|上[周月个]|近[一二三四五六七八九十0-9]|today|yesterday|this (?:week|month|morning)|last (?:night|week|month)|past \d+)/i
  const dated=!!calendar(s,new Date())
  const activity=/(?:做过|干了|做了|操作过|处理过|处理了|动过|编辑过|打开过|访问过|新建过|读过|浏览过|改过|改了|使用过|用过|查看过|启动过|保存过|创建过|提交过|下载过|新增了|录入了|变更过|查看了|处理的|忙过|工作轨迹|工作量|操作记录|活动轨迹)|\b(?:file (?:activity|actions|operations|history)|activity (?:log|history)|i (?:have |had )?(?:worked on|opened|edited|modified|visited|touched|created|saved)|did i (?:handle|edit|use|visit|open|view|touch|create|access|update|work on))\b/i
  const excluded=/资料引用|原文|全文|第.{0,6}行|文件内容|具体内容|(?:文档|文件|笔记)(?:中|里)|再打开|重新打开|然后|再把|并把|打开一下|删除|移动|移除|改成|发给|上传|发送|搜索|翻译|摘要|润色|生成代码|代码实现|密码|密钥|授权|[a-z]:[\\/]|[.](?:md|csv|pdf|txt|json|docx?|xlsx?)\b|\b(?:contents?|quote|inside|modify|move|delete|forward|email|template|send|upload|translate)\b/i
  if(!explicit&&(dated||timeBound.test(s))&&activity.test(s)&&!excluded.test(s)&&/(?:我|本人|自己|个人|回顾|回忆|复盘|回溯|盘点|梳理|哪些|什么|哪几|哪一|\b(?:i|my|summari[sz]e|recap|review|list)\b)/i.test(s))
    return {route:'recap',period:parse(s),title:'工作回顾',message:'只回顾已授权的本机活动记录。没有记录的操作不会出现在这里。'}
  if(!explicit&&/模板|范文|样例|虚构|示例|翻译|改写|润色|写一封|代码|复测|打开|启动|资料里|文档|附件|文件|怎么写|如何写|录音|手册|笔记里|纪要|密码|密钥|\.([A-Z0-9]{2,6})\b|\b(?:draft|template|example|translate|email|document|folder|attachment|files?|how to)\b/i.test(s))return null
  const time=/今天|昨[晚天日]|前天|近[几一二三四五六七八九十0-9]|本(?:周|月|年|星期)|最近|近期|这[一两三几周月段阵]|上(?:个|周|月|一)|今年|过去|today|yesterday|last |this (?:week|month|year)|recent/i
  const meaning=/自己|本人|我(?:的|都)?|工作|活动|进展|成果|任务|都?(?:做了|做过|在忙|忙了|干了|处理了)|行程|回顾|复盘|总结|盘点|记录|accomplish|progress|activity|did i|(?:what )?i (?:already |actually |have )?(?:did|done|worked on|finished)|\b(?:my|our|we|recap|accomplished|worked|done|completed)\b|my work|my day/i
  if(explicit||/工作(?:日报|周报|月报|回顾|记录|总结)|我([^，。.]{0,9})(?:干了|做了|做过|忙了|完成了)(?:什么|啥|哪些)|回顾一下自己|自己的工作|我的(?:日报|周报|月报|工作|活动)(?:记录)?|what did i (?:do|work on)|my (?:activity|work|progress) (?:log|history|report)/i.test(s)||
    (dated||time.test(s))&&meaning.test(s)&&/回顾|复盘|总结|盘点|梳理|忙|完成|做了|做过|干了|处理了|进展|工作量|记录|成果|recap|review|activity|accomplish|completed|summarize my|summarise my|what (?:have|did) i|i (?:already |actually |have )?(?:did|done|worked on|finished)/i.test(s)||
    advice.label==='recap'&&Number(advice.margin)>=.25&&meaning.test(s))
    return {route:'recap',period:parse(s),title:'工作回顾',message:'只读取本机允许参与总结的活动，按时间和来源筛选，不会发送给模型。'}
  return null
 }
 const api=Object.freeze({parse,intent})
 if(typeof module!=='undefined')module.exports=api
 else root.RecapIntent=api
})(globalThis)
