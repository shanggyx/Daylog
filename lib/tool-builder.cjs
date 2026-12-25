'use strict'
const {validate}=require('./plugins.cjs')
const {tools}=require('./tools.cjs')
const {createHash}=require('node:crypto')
function wantsTool(question,target='auto'){
  question=question.trim()
  if(!['auto','off'].includes(target))return false
  if(/^\/(?:tool|新建工具)\s+\S/i.test(question))return true
  if(/[？?]|不要|别添加|无需|不需要|不添加|不用|仅说明|只解释|示例代码|工具的代码|工具的教程|工具的步骤|只演示|只写|如何|怎么|假设|能否|可以吗/.test(question))return false
  return /^(?:请|帮我|给我|麻烦|在|往|到|为我|直接|自动|拾光|daylog|的|工具箱|里|中|\s)*(?:新增|添加|创建|安装|新建|做|生成|加)(?:一个|个|一款)?[^。；\n]{0,96}工具/i.test(question)
}
// Only explicit user requests can install this fixed capability. No paths or scripts.
const copyTool=Object.freeze({api:1,id:'daylog-file-copy',kind:'tool',adapter:'file-copy',name:'复制文件',version:'1.0.0'})
function localTool(question,target){
  if(!wantsTool(question,target))return
  if(/移动|剪切|改名|重命名|删除|覆盖|上传|同步|批量|多个|定时|剪贴板|文件名|文件内容|路径|文本|脚本|命令|内容复制|不要|不用|不需要|不允许|[？?]/.test(question))return
  if(/(?:复制|拷贝|复製|copy)\s*(?:一[个份]|单个|指定的?|选中的?|某个|一个指定的)?\s*(?:文件(?!夹)|files?\b)|文件(?:复制|拷贝)|将(?:一个)?文件(?:复制|拷贝)/i.test(question))return copyTool
}
function toolPrompt(question){
  return [{role:'system',content:'你是拾光工具设计器。只输出一个 JSON 对象，不写代码、解释或 Markdown。仅允许两种格式。按行处理示例 {"name":"待办清单","adapter":"lines","trim":true,"unique":true,"sort":false,"prefix":"- [ ] ","suffix":""}，trim 表示去首尾空白和空行，unique 按行去重，sort 按字典序升序，前后缀为纯文字。顺序组合示例 {"name":"去重排序","adapter":"pipeline","steps":["dedupe","sort"]}。steps 只能选 1 到 8 个内置文本操作 '+JSON.stringify(tools.map(([id,name])=>[id,name]))+'。不支持脚本、文件、网络、系统操作。无法精确实现或需求不明确时只返回 {}。'},
    {role:'user',content:question}]
}
function parseTool(text){
  try{
    if(text.length>3000)throw Error()
    const spec=JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/i,'').replace(/\s*\x60{3}$/,''))
    if(!spec||!['pipeline','lines'].includes(spec.adapter)||Object.keys(spec).some(k=>!['adapter','name','trim','unique','sort','prefix','suffix','steps'].includes(k)))throw Error()
    if(spec.adapter==='lines'&&!(spec.trim||spec.unique||spec.sort||spec.prefix||spec.suffix))throw Error()
    if(typeof spec.name!=='string'||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(spec.name))throw Error()
    if([spec.prefix,spec.suffix].some(v=>typeof v==='string'&&/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/u.test(v)))throw Error()
    const name=spec.name.trim()
    const id='ai-'+createHash('sha256').update(name).digest('hex').slice(0,12)
    return validate({...spec,name,api:1,id,kind:'tool',version:'1.0.0'})
  }catch{throw Error('未添加工具。请描述具体的文本处理步骤，例如「添加一个先去重再排序的工具」。也可说「添加一个复制文件到另一个文件夹的工具」。不支持任意脚本或网络操作。')}
}
function describe(p){
  if(p.adapter==='file-copy')return '已添加并启用「复制文件」。在工具箱中点「使用」，选择一个文件和目标文件夹，确认后复制。保留原文件，不覆盖同名文件。'
  const steps=p.adapter==='pipeline'?p.steps.map(id=>tools.find(t=>t[0]===id)[1]):
    [p.trim&&'去空行与首尾空白',p.unique&&'去重',p.sort&&'排序',p.prefix&&'行首加 '+JSON.stringify(p.prefix),p.suffix&&'行尾加 '+JSON.stringify(p.suffix)].filter(Boolean)
  return '已添加并启用「'+p.name+'」。\n'+steps.join(' → ')+'\n在「工具箱 → 我的扩展工具」中可使用、停用或卸载，也可以在对话中输入 /'+p.id+' 后跟待处理文本。'
}
module.exports={copyTool,localTool,wantsTool,toolPrompt,parseTool,describe}
