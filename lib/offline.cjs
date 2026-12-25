'use strict'
// This configuration controls presentation only. It cannot select additional
// records, change source permissions or define executable expressions.
const defaults={
  version:1,
  summaryTemplate:'{时段}收录 {记录数} 条记录，来自 {来源数} 个来源。{重点}',
  itemTemplate:'{来源} {动作}了「{标题}」',
  sourceOrder:'count',
  maxSources:2,
  titleLength:38,
  titlesPerSource:3,
  dailyHighlights:2,
  priority:{note:3,git:3,folder:2,chrome:1,edge:1},
  emptyText:'这一时段没有参与总结的记录。可切换日期，或查看来源的同步状态。'
}
const tokens={summaryTemplate:['时段','日期','记录数','来源数','活跃天数','重点'],itemTemplate:['来源','动作','标题','条数']}
const limits={maxSources:[0,12],titleLength:[1,120],titlesPerSource:[1,12],dailyHighlights:[0,8]}
const orders=['count','recent','priority']
function exact(obj,expected){
  if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error('规则和 priority 必须是 JSON 对象')
  for(const k of Object.keys(obj))if(!Object.hasOwn(expected,k))throw Error('未知字段 '+k.slice(0,50))
  for(const k of Object.keys(expected))if(!Object.hasOwn(obj,k))throw Error('缺少字段 '+k)
}
function integer(key,n,[min,max]){
  if(!Number.isInteger(n)||n<min||n>max)throw Error(key+' 需为 '+min+' 至 '+max+' 的整数')
}
function validate(r){
  exact(r,defaults)
  if(r.version!==1)throw Error('version 必须为 1')
  if(!orders.includes(r.sourceOrder))throw Error('sourceOrder 仅支持 count、recent 或 priority')
  exact(r.priority,defaults.priority)
  for(const [k,v] of Object.entries(r.priority))integer('priority.'+k,v,[0,9])
  for(const [k,range] of Object.entries(limits))integer(k,r[k],range)
  for(const key of ['summaryTemplate','itemTemplate','emptyText']){
    const s=r[key]
    if(typeof s!=='string'||!s.trim()||s.length>256||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s))
      throw Error(key+' 需为 1 至 256 字的单行文本')
    if(tokens[key]){
      const rest=s.replace(/\{([^{}]+)\}/g,(_,name)=>{
        if(!tokens[key].includes(name))throw Error(key+' 不支持占位符 {'+name+'}')
        return ''
      })
      if(/[{}]/.test(rest))throw Error(key+' 的占位符格式错误')
    }
  }
  if(!r.maxSources&&r.summaryTemplate.trim()==='{重点}')throw Error('仅展示重点时，maxSources 至少为 1')
  return r
}
function parse(text){
  if(typeof text!=='string'||text.length>8192)throw Error('规则 JSON 最长 8192 字符')
  let obj
  try{obj=JSON.parse(text)}catch(e){throw Error('JSON 语法错误 · '+e.message.slice(0,140))}
  return validate(obj)
}
function priority(r,id){
  const kind=id.split(':')[0]
  return Object.hasOwn(r.priority,kind)?r.priority[kind]:1
}
function ordered(sources,r){
  if(r.sourceOrder==='recent')return sources
  return sources.sort((a,b)=>(r.sourceOrder==='priority'?priority(r,b.id)-priority(r,a.id):0)||b.count-a.count)
}
const fill=(template,values)=>template.replace(/\{([^{}]+)\}/g,(_,k)=>values[k])
function summary(r,{count,sources,unit,date,days}){
  if(!count)return r.emptyText
  const verbs={git:'提交',code:'编辑',note:'记录',folder:'更新',edge:'浏览',chrome:'浏览'}
  const items=sources.slice(0,r.maxSources).map(g=>{
    const title=Array.from(g.titles[0])
    const kind=g.id.split(':')[0]
    return fill(r.itemTemplate,{来源:g.name,条数:g.count,动作:Object.hasOwn(verbs,kind)?verbs[kind]:'记录',
      标题:title.slice(0,r.titleLength).join('')+(title.length>r.titleLength?'…':'')})
  })
  return fill(r.summaryTemplate,{日期:date,记录数:count,来源数:sources.length,活跃天数:days,
    时段:['hour','live'].includes(unit)?'该时段':unit==='day'?'本日':'共 '+days+' 天有活动，',
    重点:items.length?items.join('，')+'。':''})
}
function messages(r,goal){
  if(typeof goal!=='string'||!goal.trim()||goal.length>1000)throw Error('请填写修改要求，最多 1000 字')
  const system=[
    '你是拾光离线规则编辑器。仅返回完整 JSON 对象，不写 Markdown、代码或额外字段。保留所有未要求修改的字段，version 固定为 1。',
    'summaryTemplate 是摘要，itemTemplate 是每个重点的句式。单行最多 256 字。占位符使用花括号，仅可用 '+JSON.stringify(tokens)+'。{重点} 自带句号，{时段} 是时段前缀。emptyText 是无记录时的纯文本。',
    'sourceOrder 为 count 按数量、recent 按最近、priority 按优先级。priority 各来源 0 到 9，越大越优先，用于排序和每日回顾。',
    'maxSources 为重点来源上限，titleLength 为重点标题长度，titlesPerSource 为按来源展开的标题数，dailyHighlights 为每日回顾条数，0 关闭。整数范围 '+JSON.stringify(limits)+'。',
    '不要猜测记录或写入网址、密钥。无法满足时只返回 {"reason":"简短原因"}。'
  ].join('\n')
  return [{role:'system',content:system},{role:'user',content:JSON.stringify({rules:validate(r),request:goal.trim()})}]
}
function suggestion(text){
  const raw=text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,'')
  let obj
  try{obj=JSON.parse(raw)}catch{throw Error('模型未返回合法 JSON，请重试或更换模型')}
  if(typeof obj?.reason==='string')throw Error(obj.reason.slice(0,160))
  return validate(obj)
}
module.exports={defaults,validate,parse,priority,ordered,summary,messages,suggestion}
