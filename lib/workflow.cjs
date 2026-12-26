'use strict'
// One ordered, typed graph. Only an earlier value can feed a port.
// Paths are capabilities: text (including model output) never becomes a path.
const files=require('../ui/file-schema.js')
const recipes=require('./recipes.cjs')
const {tools,runBuiltin}=require('./tools.cjs')
const {createHash}=require('node:crypto')
const values=['text','multiline','number','select']
const paths=['file','folder']
const lineKeys=['trim','unique','sort','prefix','suffix']
const catalog={}
function register(key,label,ports,output='text',max=ports.length){
  catalog[key]={label,ports,output,max}
}
for(const [key,label] of tools)register('text.'+key,label,key==='uuid'?[]:['value'])
register('startup.list','开机自启 · 列出拾光管理的应用',[])
register('readText','读取 UTF-8 文件',['file'])
register('data.get','提取 JSON 字段',['value'])
register('lines','逐行处理',['value'])
register('join','合并内容',['value','value'],'text',10)
register('calc','公式计算',['value'],'text',10)
register('model','模型处理',['value'],'text',10)
for(const [key,op] of Object.entries(files.operations)){
  register('file.'+key,op.label,op.paths.map(k=>k==='from'?'path':'folder'),
    ['move','write'].includes(op.effect)?'same':'text')
}
function keys(obj,allowed){
  if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!allowed.includes(k)))
    throw Error('工具定义包含无效字段')
}
function label(s,max){
  if(typeof s!=='string'||!s.trim()||s.length>max||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s))throw Error('请填写有效名称，最多 '+max+' 字')
  return s.trim()
}
function definition(p){
  if(p.kind!=='tool')throw Error('请选择用户工具')
  if(p.api===2)return {api:2,kind:'tool',name:p.name,inputs:p.inputs,steps:p.steps,output:p.output}
  const inputs=[],steps=[]
  function add(op,refs,params={}){
    const id='s'+(steps.length+1)
    steps.push({id,op,in:refs,params})
    return id
  }
  const pick=ks=>Object.fromEntries(ks.filter(k=>p[k]!==undefined).map(k=>[k,p[k]]))
  if(p.adapter==='files'||p.adapter==='file-copy'){
    const operation=p.operation||'copy',source=p.source||'file'
    const refs=files.operations[operation].paths
    for(const id of refs)inputs.push({id,label:files.params[id].label,type:id==='from'?source:'folder'})
    add('file.'+operation,refs,pick(files.fields({...p,operation,source}).filter(k=>!refs.includes(k))))
  }else if(p.adapter==='form'){
    p.fields.forEach((field,i)=>inputs.push({...field,id:'i'+i}))
    add(p.instruction?'model':'calc',inputs.map(f=>f.id),pick(['instruction','expression']))
  }else if(p.adapter==='lines'||p.adapter==='pipeline'){
    inputs.push({id:'input',type:'multiline',label:'输入文本'})
    if(p.adapter==='lines')add('lines',['input'],pick(lineKeys))
    else p.steps.reduce((ref,key)=>add('text.'+key,key==='uuid'?[]:[ref]),'input')
  }else throw Error('未知的工具定义')
  return {api:2,kind:'tool',name:p.name,inputs,steps,output:steps.at(-1).id}
}
function compile(spec){
  keys(spec,['api','kind','name','inputs','steps','output'])
  if(spec.api!==2||spec.kind!=='tool'||!Array.isArray(spec.inputs)||spec.inputs.length>16||
    !Array.isArray(spec.steps)||!spec.steps.length||spec.steps.length>32)throw Error('请选择 1 至 32 个步骤，最多 16 个输入')
  const name=label(spec.name,32),refs=new Map(),plan=[]
  function unique(id){
    if(typeof id!=='string'||!/^[a-zA-Z][\w-]{0,31}$/.test(id)||id in Object.prototype||refs.has(id))throw Error('输入和步骤标识无效或重复')
    return id
  }
  const inputs=spec.inputs.map(f=>{
    keys(f,['id','label','type','choices'])
    const {type}=f,id=unique(f.id),title=label(f.label,40)
    if([...refs.values()].some(t=>t.label===title))throw Error('输入名称不能重复')
    const input={id,type,label:title}
    if(![...values,...paths].includes(type)||type!=='select'&&f.choices!==undefined)throw Error('输入类型错误')
    if(type==='select'){
      if(!Array.isArray(f.choices)||f.choices.length<2||f.choices.length>24)throw Error('请提供 2 至 24 个选项')
      input.choices=f.choices.map(v=>label(v,60))
      if(new Set(input.choices).size!==input.choices.length)throw Error('选项重复')
    }
    refs.set(id,input)
    return input
  })
  const steps=spec.steps.map((s,i)=>{
    try{
      keys(s,['id','op','in','params'])
      const {op,in:ids,params={}}=s,id=unique(s.id)
      if(typeof op!=='string'||!Object.hasOwn(catalog,op))throw Error('不支持该操作')
      const {ports,output,max}=catalog[op]
      if(!Array.isArray(ids)||ids.length<ports.length||ids.length>max)throw Error('输入数量错误')
      const args=ids.map((key,j)=>{
        const ref=refs.get(key),port=ports[j]||'value'
        if(!ref)throw Error('请选择工具输入或前面步骤的结果')
        if(!(port==='value'?values:port==='path'?paths:[port]).includes(ref.type))throw Error('输入类型不匹配')
        return ref
      })
      let config
      if(op.startsWith('file.')){
        const operation=op.slice(5),source=args[0].type
        keys(params,files.fields({operation,source,scope:params?.scope}).filter(k=>files.params[k].type!=='path'))
        config=recipes.normalize({name,adapter:'files',operation,source,...params})
        if(operation==='rename'&&!config.newName)throw Error('请填写新名称')
      }else if(op==='calc'||op==='model'){
        const key=op==='calc'?'expression':'instruction'
        keys(params,[key])
        if(!Object.hasOwn(params,key))throw Error('请填写公式或模型指令')
        const numberLabels=new Set(ids).size!==ids.length||ids.some(k=>!spec.inputs.some(f=>f.id===k))
        const fields=args.map((a,n)=>({label:numberLabels?(n+1)+' · '+a.label.slice(0,34):a.label,type:a.type==='number'?'number':'multiline'}))
        config=recipes.normalize({name,adapter:'form',fields,...params})
      }else if(op==='data.get'){
        keys(params,['path'])
        label(params.path,256)
      }else if(op==='lines'){
        keys(params,lineKeys)
        require('./plugins.cjs').validate({api:1,kind:'tool',adapter:'lines',name,id:'line-tool',...params})
      }else if(op==='join'){
        keys(params,['separator'])
        if('separator' in params&&(typeof params.separator!=='string'||params.separator.length>256))throw Error('分隔符过长')
      }else keys(params,[])
      refs.set(id,{label:'步骤 '+(i+1)+' '+catalog[op].label,type:output==='same'?args[0].type:output})
      plan.push(config)
      return {id,op,in:ids,params}
    }catch(e){throw Error('第 '+(i+1)+' 步 · '+e.message)}
  })
  if(!steps.some(s=>s.id===spec.output))throw Error('请选择最终输出步骤')
  const chat=inputs.length===1&&['text','multiline'].includes(inputs[0].type)&&steps.every(s=>!s.op.startsWith('file.')&&s.op!=='model'&&s.op!=='startup.list')
  return {flow:{api:2,kind:'tool',name,inputs,steps,output:spec.output},chat,plan}
}
function build(spec){
  const {flow,chat}=compile(spec)
  const {name,...behavior}=flow
  const id='wf-'+createHash('sha256').update(JSON.stringify(behavior)).digest('hex').slice(0,20)
  return {...flow,adapter:'workflow',id,chat,summary:flow.steps.map(s=>catalog[s.op].label).join(' → ')}
}
function defaults(flow,raw={}){
  const ids=flow.inputs.filter(f=>paths.includes(f.type)).map(f=>f.id)
  keys(raw,ids)
  return Object.fromEntries(ids.filter(id=>raw[id]).map(id=>[id,require('./file-recipe.cjs').local(raw[id])]))
}

// Keep pure text tools synchronous for slash commands. Native actions are
// awaited sequentially; each must finish before its result becomes available.
function execute(tool,raw,handlers={}){
  const {flow,plan}=compile(definition(tool)),data=new Map()
  keys(raw,flow.inputs.map(f=>f.id))
  for(const f of flow.inputs){
    const v=raw[f.id]
    if(typeof v!=='string'||v.length>100000||f.choices&&!f.choices.includes(v)||
      f.type==='number'&&(!v.trim()||!Number.isFinite(Number(v))))throw Error('请检查「'+f.label+'」')
    data.set(f.id,paths.includes(f.type)?require('./file-recipe.cjs').local(v):v)
  }
  const effects=[]
  let total=0
  function next(n){
    if(n===flow.steps.length)return data.get(flow.output)
    const s=flow.steps[n],args=s.in.map(key=>data.get(key)),cfg=plan[n]
    function invoke(){
      if(s.op.startsWith('text.'))return runBuiltin(s.op.slice(5),args[0]??'')
      if(s.op==='startup.list'&&handlers.startupList)return handlers.startupList()
      if(s.op==='readText'&&handlers.readText)return handlers.readText(args[0])
      if(s.op==='data.get'){
        let result=JSON.parse(args[0])
        for(const key of s.params.path.split('.')){
          if(!result||typeof result!=='object'||!Object.hasOwn(result,key))throw Error('未找到字段 '+key)
          result=result[key]
        }
        return typeof result==='string'?result:JSON.stringify(result)
      }
      if(s.op==='lines')return runBuiltin('lines',args[0],{...s.params,kind:'tool',adapter:'lines'})
      if(s.op==='join')return args.join(s.params.separator??'\n')
      if(s.op==='calc')return recipes.runForm(cfg,args)
      if(s.op==='model'&&handlers.model)return handlers.model(recipes.runForm(cfg,args),n)
      if(s.op.startsWith('file.')&&handlers.file){
        const fields=files.operations[cfg.operation].paths
        return handlers.file({...cfg,summary:recipes.summary(cfg)},Object.fromEntries(fields.map((key,i)=>[key,args[i]])),n)
      }
      throw Error('请在工具箱中运行')
    }
    function fail(e){
      throw Error('第 '+(n+1)+' 步 · '+catalog[s.op].label+' · '+e.message+
        (effects.length?'\n已执行且不会撤销的步骤：'+effects.join('、'):''))
    }
    function done(result){
      if(s.op==='model'||cfg?.operation&&files.operations[cfg.operation].effect!=='read')effects.push((n+1)+' '+catalog[s.op].label)
      if(typeof result!=='string'||result.length>2000000)fail(Error('结果无效或过长'))
      total+=result.length
      if(total>8000000)fail(Error('步骤总输出超过 800 万字符'))
      data.set(s.id,result)
      return next(n+1)
    }
    let value
    try{value=invoke()}catch(e){fail(e)}
    return value?.then?value.then(done,fail):done(value)
  }
  return next(0)
}
function runText(p,text){
  const flow=definition(p)
  if(!compile(flow).chat||p.adapter==='form')throw Error('请在工具箱中运行该工具')
  return execute(flow,{[flow.inputs[0].id]:text})
}
function prompt(){
  return '组合需求一律使用 api 2。示例 {"api":2,"kind":"tool","name":"目录报告","inputs":[{"id":"src","label":"目录","type":"folder"}],"steps":[{"id":"a","op":"file.list","in":["src"],"params":{"format":"name"}},{"id":"b","op":"text.sort","in":["a"]},{"id":"c","op":"file.stats","in":["src"]},{"id":"d","op":"join","in":["c","b"]}],"output":"d"}。'+
    'inputs 最多16个，type=file/folder/text/multiline/number/select（含 choices）。steps 按序1到32个，id 唯一英文，in 引用输入或更早的步骤 id，output 是最终步骤 id。操作 '+
    Object.keys(catalog).join(', ')+'。file.* 第一个输入为文件或文件夹，copy/move 第二个输入为目标文件夹，copy/move/rename 输出新路径，其余操作输出文本。文件选项放 params，不含路径、operation、source。'+
    'readText 接收单个 file，读取 UTF-8 文本。data.get 输入 JSON 文本，params.path 例如 items.0.name。其他操作只接收普通值。startup.list 无输入，只读列出拾光管理的自启应用。text.uuid 无输入，其他 text.* 单输入，lines 单输入且行规则放 params。join 合并2至10项，params.separator 默认换行。calc/model 按序接收1至10项，params 仅含 expression 或 instruction，公式索引对应 in。禁止编造操作。'
}
module.exports={catalog,build,compile,execute,definition,defaults,runText,prompt}
