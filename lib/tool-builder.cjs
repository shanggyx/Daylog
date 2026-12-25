'use strict'
const {validate}=require('./plugins.cjs')
const {tools}=require('./tools.cjs')
const {createHash}=require('node:crypto')
function wantsTool(question,target='auto'){
  question=question.trim()
  if(/^\/(?:tool|新建工具)\s+\S/i.test(question))return true
  if(!['auto','off'].includes(target))return false
  if(/^(?:请|帮我|麻烦|先|\s)*(?:不要|别|无需|不需要|不用|不添加|仅说明|只解释|只演示|只写|如何|怎么|假设|能否)|示例代码|工具的代码|工具的教程|工具的步骤|可以吗|[？?]$/.test(question))return false
  const prefix=question.replace(/^(?:请|我想|帮我|给我|麻烦|直接|为我|\s){0,12}/i,'')
  if(/^(?:我需要|需要|想要|要)?(?:一个|一款).{0,120}工具/.test(prefix))return true
  if(/^(?:在|往|到|给)?(?:拾光|daylog)?的?工具箱(?:里|中)?\s*(?:新增|添加|创建|安装|新建|做|制作|生成|开发|设计|写|定制|构建|加)/i.test(prefix))return true
  return /^(?:在|往|到|自动|拾光|daylog|的|里|中|\s){0,12}(?:新增|添加|创建|安装|新建|做|制作|生成|开发|设计|写|定制|构建|加|搞|建)[^。；\n]{0,500}工具/i.test(prefix)
}
const recipes=require('./recipes.cjs')
// v0.8.29 installations stay usable. Newly designed tools always come from the model.
const copyTool={api:1,kind:'tool',version:'1.0.0',id:'daylog-file-copy',adapter:'file-copy',name:'复制文件'}
function toolPrompt(question,repair=false){
  const content=[
    '你是拾光工具设计器。根据这一句话创建一个可反复运行的工具。只输出一个 JSON 对象，不写代码、路径、命令、Markdown 或解释。name 是简洁中文名，最多32字。选择能精确完成需求的一种格式。未要求的参数请省略。',
    require('../ui/file-schema.js').prompt(),
    '多输入计算、格式转换用本地表单，如 {"name":"每小时平均值","adapter":"form","fields":[{"label":"数量","type":"number"},{"label":"小时","type":"number"}],"expression":["round",["div",["field",0],["field",1]],2]}。fields 为1至10项，type 为 number、text、multiline，或 select 并附 choices 字符串数组。expression 用嵌套数组，["field",从0开始的索引]引用值，数字或字符串为常量。允许运算 '+recipes.operations.join('、')+'。四则运算为二元，replace(原文,查找,替换)，if(条件,真值,假值)。',
    '需要翻译、归纳、写作、语义分析等模型能力时，用 {"name":"邮件改写","adapter":"form","fields":[{"label":"原文","type":"multiline"},{"label":"语气","type":"select","choices":["正式","轻松"]}],"instruction":"根据用户选择的语气改写原文，只输出邮件正文。"}。instruction 单行，只解释如何结合输入字段生成结果，不能声称执行文件或系统操作。不得与 expression 并存。',
    '单输入文本工具优先用 {"name":"待办清单","adapter":"lines","trim":true,"unique":true,"sort":false,"prefix":"- [ ] ","suffix":""} 或 {"name":"去重排序","adapter":"pipeline","steps":["dedupe","sort"]}。steps 只能选 1 到 8 个内置文本操作 '+JSON.stringify(tools.map(([id,name])=>[id,name]))+'。',
    '无法实现或描述不明确时输出 {"reason":"具体原因或需要补充的条件"}。不要用文本建议替代真实操作。',
    repair?'上次结果未通过校验。重新选择正确格式，检查字段名、操作名、参数数量和 JSON 语法，去掉多余字段。':''
  ].join('\n')
  return [{role:'system',content},{role:'user',content:question}]
}
function fileManifest(spec){
  if(spec?.adapter!=='files')throw Error('请选择文件工具')
  const normalized=recipes.normalize(spec)
  const {source,operation,name}=normalized
  const schema=require('../ui/file-schema.js')
  const params={}
  for(const key of schema.fields(normalized)){
    if(schema.params[key].type!=='path'&&normalized[key]!==undefined)params[key]=normalized[key]
  }
  return {api:schema.version,kind:'tool',adapter:'files',name,source,operation,...params}
}
function buildRecipe(spec){
  const normalized=recipes.normalize(spec)
  const {name,...behavior}=normalized
  const id='ai-'+createHash('sha256').update(JSON.stringify(behavior)).digest('hex').slice(0,16)
  return {api:1,kind:'tool',version:'1.0.0',id,...normalized,summary:recipes.summary(normalized)}
}
// The saved ID is the target of existing chat links. A separate digest follows edits.
function storedTool(p){
  if(p.id===copyTool.id&&p.adapter==='file-copy')return copyTool
  if(!p.definitionId)return checkTool(p)
  const {id,definitionId,...body}=p
  return {...checkTool({...body,id:definitionId}),id}
}
function matchesRecipe(p,tool){
  if(p.id===copyTool.id&&p.adapter==='file-copy')return tool.adapter==='files'&&tool.source==='file'&&tool.operation==='copy'&&!tool.prefix&&!tool.suffix
  return p.adapter===tool.adapter&&(p.definitionId||p.id)===tool.id
}
function editTool(original,spec,list){
  if(original?.kind!=='tool'||!spec||typeof spec.name!=='string')throw Error('请选择用户工具并填写名称')
  const adapter=original.adapter==='file-copy'?'files':original.adapter
  if(spec.adapter!==adapter)throw Error('不能更改工具类型')
  const name=spec.name.trim()
  if(!name||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(name))throw Error('请填写有效名称')
  if(name!==original.name&&(list.some(p=>p.id!==original.id&&p.name===name)||tools.some(t=>t[1]===name)||['移动文件夹','开机自启'].includes(name)))throw Error('已有同名工具')
  const id=original.id
  if(adapter==='files'||adapter==='form'){
    if(adapter==='form'&&!!original.instruction!==!!spec.instruction)throw Error('不能切换本机计算与模型调用')
    const next=buildRecipe({...spec,name})
    if(list.some(p=>p.id!==id&&matchesRecipe(p,next)))throw Error('已有相同功能的工具')
    return {...next,id,definitionId:next.id}
  }
  if(adapter==='lines'&&!(spec.trim||spec.unique||spec.sort||spec.prefix||spec.suffix))throw Error('请至少设置一项处理规则')
  return validate({...spec,name,id,kind:'tool',api:1,version:original.version})
}
function checkTool(p){
  if(!['files','form'].includes(p?.adapter))return validate(p)
  const {api,kind,version,id,summary,...spec}=p
  const tool=buildRecipe(spec)
  if(tool.id!==id||kind!=='tool'||api!==1||version!==tool.version)throw Error('工具校验失败')
  return tool
}
async function design(question,ask,signal){
  for(const retry of [false,true]){
    signal.throwIfAborted()
    const result=await ask(toolPrompt(question,retry))
    signal.throwIfAborted()
    try{return parseTool(result)}
    catch(e){if(retry)throw e}
  }
}
function parseTool(text){
  try{
    if(text.length>9000)throw Error()
    const spec=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''))
    if(['files','form'].includes(spec?.adapter))return buildRecipe(spec)
    if(typeof spec?.reason==='string')throw Object.assign(Error(spec.reason),{reason:true})
    if(!spec||!['pipeline','lines'].includes(spec.adapter)||Object.keys(spec).some(k=>!['adapter','name','trim','unique','sort','prefix','suffix','steps'].includes(k)))throw Error()
    if(spec.adapter==='lines'&&!(spec.trim||spec.unique||spec.sort||spec.prefix||spec.suffix))throw Error()
    if(typeof spec.name!=='string'||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(spec.name))throw Error()
    if([spec.prefix,spec.suffix].some(v=>typeof v==='string'&&/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(v)))throw Error()
    const name=spec.name.trim()
    const id='ai-'+createHash('sha256').update(name).digest('hex').slice(0,12)
    return validate({...spec,name,api:1,id,kind:'tool',version:'1.0.0'})
  }catch(e){
    const reason=e.reason?e.message.replace(/[\x00-\x1f]/g,' ').slice(0,140):'模型返回的工具定义无效。请说明需要的输入和期望结果，或切换模型重试。'
    throw Error('未添加工具。'+reason)
  }
}
function describe(p){
  if(p.summary)return '已添加并启用「'+p.name+'」。\n'+p.summary+'。\n点击「立即使用」即可运行，以后可在工具箱中找到。'
  const steps=p.adapter==='pipeline'?p.steps.map(id=>tools.find(t=>t[0]===id)[1]):
    [p.trim&&'去空行与首尾空白',p.unique&&'去重',p.sort&&'排序',p.prefix&&'行首加 '+JSON.stringify(p.prefix),p.suffix&&'行尾加 '+JSON.stringify(p.suffix)].filter(Boolean)
  return '已添加并启用「'+p.name+'」。\n'+steps.join(' → ')+'\n在「工具箱 → 用户工具」中可运行、编辑、停用或卸载，也可以在对话中输入 /'+p.id+' 后跟待处理文本。'
}
module.exports={fileManifest,buildRecipe,matchesRecipe,storedTool,editTool,copyTool,design,checkTool,wantsTool,toolPrompt,parseTool,describe}
