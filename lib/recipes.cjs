'use strict'
// A model describes data, never renderer markup, executable code or filesystem paths.
const invalid=()=>{throw Error('工具字段或步骤不符合规范')}
function keys(object,allowed){
  if(!object||typeof object!=='object'||Array.isArray(object)||Object.keys(object).some(k=>!allowed.includes(k)))invalid()
}
function text(s,max=60){
  if(typeof s!=='string'||!s.trim()||s.length>max||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s))invalid()
  return s.trim()
}
const schema=require('../ui/file-schema.js')
function param(key,value){
  const field=schema.params[key]
  switch(field.type){
    case 'select':if(!field.items.some(i=>i[0]===value))invalid();return value
    case 'boolean':if(typeof value!=='boolean')invalid();return value
    case 'extensions':
      if(!Array.isArray(value)||value.length>48||value.some(v=>typeof v!=='string'||!/^\.?[a-z0-9_-]{1,20}$/i.test(v)))invalid()
      return [...new Set(value.map(v=>v.replace(/^\./,'').toLowerCase()))].sort()
    case 'integer':
      if(!Number.isSafeInteger(value)||value<0||value>Number.MAX_SAFE_INTEGER/1024)invalid()
      return value
    case 'segment':if(/[<>:"/\\|?*]/.test(value))invalid()
    case 'text':return value===''?'':text(value,field.max)
    default:invalid()
  }
}
function files(s){
  const {source,operation}=s
  const active=schema.fields(s).filter(k=>schema.params[k].type!=='path')
  // Retain canonical key order and empty fields for v0.8.30–31 recipe hashes.
  const legacy=['copy','list','stats'].includes(operation)?
    {recursive:source==='folder',extensions:[],contains:'',prefix:'',suffix:'',groupBy:'none'}:{}
  keys(s,['name','adapter','source','operation',...active,...Object.keys(legacy)])
  for(const key of Object.keys(legacy)){
    if(!active.includes(key)&&key in s&&JSON.stringify(s[key])!==JSON.stringify(legacy[key]))invalid()
  }
  const out={source,operation,...legacy}
  for(const key of active){
    const field=schema.params[key]
    const value=param(key,s[key]===undefined?field.default:s[key])
    if(key in legacy||JSON.stringify(value)!==JSON.stringify(field.default))out[key]=value
  }
  if(out.maxKB&&out.minKB>out.maxKB)throw Error('最小大小不能超过最大大小')
  if(out.scope==='matched'&&!out.extensions?.length&&!out.contains&&!out.exclude&&!out.minKB&&!out.maxKB)
    throw Error('请至少填写一个筛选条件，以免处理所有文件')
  return out
}
const ops={
  add:[2,2,(a,b)=>num(a)+num(b)],sub:[2,2,(a,b)=>num(a)-num(b)],mul:[2,2,(a,b)=>num(a)*num(b)],
  div:[2,2,(a,b)=>num(a)/num(b)],pow:[2,2,(a,b)=>num(a)**num(b)],mod:[2,2,(a,b)=>num(a)%num(b)],
  round:[1,2,(a,b=0)=>Number(num(a).toFixed(Math.min(12,Math.max(0,num(b)))))],
  min:[2,12,(...a)=>Math.min(...a.map(num))],max:[2,12,(...a)=>Math.max(...a.map(num))],
  concat:[1,24,(...a)=>a.join('')],trim:[1,1,a=>String(a).trim()],upper:[1,1,a=>String(a).toUpperCase()],
  lower:[1,1,a=>String(a).toLowerCase()],length:[1,1,a=>[...String(a)].length],
  replace:[3,3,(a,b,c)=>{
    const str=String(a),match=String(b),replacement=String(c)
    if(!match||str.split(match).length*replacement.length>200000)throw Error('替换结果过长或查找内容为空')
    return str.replaceAll(match,()=>replacement)
  }],
  eq:[2,2,(a,b)=>a===b],lt:[2,2,(a,b)=>num(a)<num(b)],if:[3,3,(a,b,c)=>a?b:c]
}
function num(v){
  if(!String(v).trim()||!Number.isFinite(Number(v)))throw Error('请输入有效数字')
  return Number(v)
}
function expression(root,count,values){
  let budget=160
  function visit(node,level){
    if(--budget<0||level>18)invalid()
    if(typeof node==='string'&&node.length<=512||typeof node==='number'&&Number.isFinite(node))return node
    if(!Array.isArray(node))invalid()
    const [op,...args]=node
    if(op==='field'){
      if(args.length!==1||!Number.isInteger(args[0])||args[0]<0||args[0]>=count)invalid()
      return values?.[args[0]]
    }
    if(typeof op!=='string'||!Object.hasOwn(ops,op))invalid()
    const [min,max,apply]=ops[op]
    if(args.length<min||args.length>max)invalid()
    if(values&&op==='if')return visit(args[visit(args[0],level+1)?1:2],level+1)
    const inputs=args.map(v=>visit(v,level+1))
    if(!values)return
    const out=apply(...inputs)
    if(typeof out==='number'&&!Number.isFinite(out))throw Error('计算结果无效，请检查除数或输入范围')
    if(String(out).length>100000)throw Error('工具输出过长')
    return out
  }
  return visit(root,0)
}
function form(s){
  keys(s,['adapter','name','fields','expression','instruction'])
  if(!Array.isArray(s.fields)||!s.fields.length||s.fields.length>10)invalid()
  const fields=s.fields.map(f=>{
    keys(f,['label','type','choices'])
    const {type,choices}=f,label=text(f.label,40)
    if(type==='select'){
      if(!Array.isArray(choices)||choices.length<2||choices.length>24)invalid()
      const options=choices.map(c=>text(c))
      if(new Set(options).size!==options.length)invalid()
      return {label,type,choices:options}
    }
    if(!['text','number','multiline'].includes(type)||choices!==undefined)invalid()
    return {label,type}
  })
  if(new Set(fields.map(f=>f.label)).size!==fields.length)invalid()
  if(s.instruction!==undefined){
    if(s.expression!==undefined)invalid()
    return {fields,instruction:text(s.instruction,1500)}
  }
  if(!Array.isArray(s.expression)||!JSON.stringify(s.expression).includes('["field",'))invalid()
  expression(s.expression,fields.length)
  return {fields,expression:s.expression}
}
function normalize(spec){
  const options=spec.adapter==='files'?files(spec):form(spec)
  return {name:text(spec.name,32),adapter:spec.adapter,...options}
}
function runForm(p,values){
  if(!Array.isArray(values)||values.length!==p.fields.length)invalid()
  const inputs=p.fields.map(({label,type,choices},i)=>{
    const value=values[i]
    if(typeof value!=='string'||!value.trim()||value.length>20000)throw Error('请填写「'+label+'」，最多 2 万字')
    if(choices&&!choices.includes(value))invalid()
    return type==='number'?num(value):value
  })
  if(p.instruction)return [{role:'system',content:p.instruction},{role:'user',content:JSON.stringify(p.fields.map((f,i)=>[f.label,inputs[i]]))}]
  return String(expression(p.expression,inputs.length,inputs))
}
function summary(p){
  if(p.adapter==='form')return (p.instruction?'调用当前模型':'本机计算')+' · '+p.fields.map(f=>f.label).join('、')
  const op=schema.operations[p.operation]
  const what=p.source==='file'?'文件':p.scope==='matched'?'筛选出的文件':op.effect==='move'||op.effect==='trash'?'整个文件夹':p.recursive?'文件夹（含子目录）':'文件夹（仅顶层）'
  return [op.label+' · '+what,p.extensions?.join(' / '),p.contains&&'包含「'+p.contains+'」',p.exclude&&'排除「'+p.exclude+'」',
    p.minKB&&'至少 '+p.minKB+' KB',p.maxKB&&'最多 '+p.maxKB+' KB',p.prefix&&'前缀 '+p.prefix,p.suffix&&'后缀 '+p.suffix,p.newName,
    ...['groupBy','format','breakdown','order'].map(k=>schema.params[k].items.find(([v])=>v===p[k]&&v!==schema.params[k].default)?.[1])
  ].filter(Boolean).join(' · ')
}
module.exports={normalize,summary,runForm,operations:Object.keys(ops)}
