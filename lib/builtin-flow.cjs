'use strict'
const wf=require('./workflow.cjs')
const {tools}=require('./tools.cjs')
const names=new Map(tools.map(([id,name])=>[id,name]))
const systems=new Map([['startup','开机自启'],['transfer','移动文件夹']])

// A built-in is a preset, never a second persisted copy of a plugin.
function preset(ids,file=false){
  if(!Array.isArray(ids)||!ids.length||ids.length>32)throw Error('请选择内置操作')
  const inputs=[],steps=[]
  const input=(id,type,label)=>{inputs.push({id,type,label});return id}
  const add=(op,...refs)=>{
    const id='s'+(steps.length+1)
    steps.push({id,op,in:refs,params:{}})
    return id
  }
  let output
  if(ids.length===1&&ids[0]==='transfer'){
    output=add('file.move',input('from','folder','源文件夹'),input('parent','folder','目标父目录'))
  }else if(ids.length===1&&ids[0]==='startup'){
    output=add('startup.list')
  }else{
    if(ids.some((id,i)=>!names.has(id)||(id==='uuid'&&(i||file))))throw Error('内置步骤或输入类型无效')
    if(ids[0]!=='uuid')output=file?add('readText',input('src','file','选择 UTF-8 文件')):input('src','multiline','输入文本')
    for(const id of ids)output=add('text.'+id,...(output?[output]:[]))
  }
  const title=ids.map(id=>names.get(id)||systems.get(id)).join(' → ')
  return wf.compile({api:2,kind:'tool',name:('我的'+title).slice(0,32),inputs,steps,output}).flow
}
function run(ids,text){
  if(!Array.isArray(ids)||ids.some(id=>!names.has(id)))throw Error('仅支持内置文本操作')
  const flow=preset(ids)
  return wf.execute(flow,flow.inputs.length?{src:text}:{})
}

const aliases=[
  ['json',/^(?:json(?:文件)?(?:格式化|美化)|(?:格式化|美化)(?:一下)?(?:这个|这份|这段|附件里?的?)?json)/],
  ['csv',/^csv(?:文件)?(?:转换?(?:为|成)?|到|to|→)json/],
  ['base64',/^(?:编码成|转成|转为)base64/],
  ['dedupe',/^(?:文本)?(?:去重|去掉重复行|删除重复行)/],
  ['sort',/^(?:文本|按行|自然)?排序/],
  ['unbase64',/^解码base64/],['unurl',/^解码url/],
  ['whitespace',/^(?:空白清理|清理空白)/],
  ['count',/^(?:字数统计|统计字数)/],
  ['uuid',/^生成(?:一个|个)?uuid/],
  ['time',/^(?:时间戳转换|转换时间戳)/],
  ['hash',/^(?:计算)?sha-?256/],
  ['transfer',/^移动文件夹/],['startup',/^(?:管理|查看|设置)?开机自启/]
]
function parse(head,format){
  let s=head.toLowerCase().replace(/\s+/g,'').replace(/^(?:请|帮我|给我|麻烦|使用|运行|调用|打开|用|内置工具|内置|先|将|把|这个|这份|这段|附件中的|附件里的|附件的|附件|上传的文件|上传的|文件里的|文件中的|文件|进行)+/,'')
  if(format==='csv'&&/^(?:转换?(?:为|成)?|到|to|→)json/.test(s))s='csv'+s
  if(format==='json'&&/^(?:格式化|美化)(?:一下)?(?:文件|附件)?[。！]?$/.test(s))s='json'+s
  const ids=[]
  while(s&&ids.length<32){
    const hit=aliases.find(([,re])=>re.test(s))
    const exact=tools.find(([,name])=>s.startsWith(name.toLowerCase().replace(/\s+/g,'')))
    if(!hit&&!exact)return
    const id=hit?hit[0]:exact[0]
    if(ids.length&&(id==='uuid'||systems.has(id)||systems.has(ids[0])))return
    ids.push(id)
    s=hit?s.replace(hit[1],''):s.slice(exact[1].replace(/\s+/g,'').length)
    s=s.replace(/^(?:文件|工具|一下|。|！|附件)+/,'')
    if(s){
      const next=s.replace(/^[，,、]?(?:然后再?|再|并且|并|接着|→|后再|后)(?:进行|做)?/,'')
      if(next===s||!next)return
      s=next
    }
  }
  if(!s&&ids.length)return ids
}
function match(question,attachments){
  const parts=question.trimStart().match(/^([^：:\r\n]{1,180})(?:(?:[：:]|\r?\n)([\s\S]*))?$/)
  if(!parts)return
  const ids=parse(parts[1],attachments?.format)
  if(!ids)return
  return respond(ids,parts[2],attachments)
}
function respond(ids,body,attachments){
  const title=ids.map(id=>names.get(id)||systems.get(id)).join(' → ')
  const result=answer=>({builtin:true,ids,answer})
  if(systems.has(ids[0]))return result('请打开「'+title+'」选择并确认操作。')
  if(attachments&&(!attachments.valid||body?.trim()||ids[0]==='uuid'))return result('请使用单个 UTF-8 文本附件，或打开工具选择文件。')
  if(attachments?.stream)return {builtin:true,ids,stream:true,title}
  const text=attachments?attachments.text:(body??'')
  if(!text&&!['uuid','time'].includes(ids[0]))return result('已找到「'+title+'」。打开工具选择文件，或在指令后换行粘贴文本。')
  if(text&&ids[0]==='uuid')return
  try{
    const value=run(ids,text)
    if(value.length>12000)return result('结果超过对话显示限制，请打开工具运行并另存完整结果。')
    const fence='~'.repeat(Math.max(3,...(value.match(/~+/g)||[]).map(x=>x.length+1)))
    return result('已运行「'+title+'」\n\n'+fence+'\n'+value+'\n'+fence)
  }catch(e){return result('「'+title+'」处理失败，'+e.message)}
}
function attached(id,attachments){
  if(names.has(id))return respond([id],undefined,attachments)
}
module.exports={preset,run,match,attached}
