'use strict'
const wf=require('./workflow.cjs')
const {storedTool}=require('./tool-builder.cjs')
const {tools}=require('./tools.cjs')

// Match only the user's current instruction. Never treat quoted input, a model
// response or a tool description as authority to perform a file operation.
const actions=[
  ['file.copy',/复制|拷贝|备份|copy\b/i],['file.move',/移动|移到|搬到|剪切/],
  ['file.rename',/重命名|改名/],['file.delete',/删除|移入回收站/],
  ['file.list',/列出|生成清单|文件清单/],['file.stats',/统计.*(?:文件|目录)|(?:文件|目录).*统计/],
  ['text.dedupe',/去重|去掉重复|删除重复行/],['text.sort',/排序|按行排列/],
  ...tools.filter(([id])=>!['dedupe','sort','count','whitespace'].includes(id)).map(([id,label])=>['text.'+id,new RegExp(label.replaceAll(' ','\\s*'),'i')]),
  ['text.count',/字数统计|统计字数/],['text.whitespace',/清理空白|空白清理/]
]
const compact=s=>s.toLowerCase().replace(/[\s「」“”"『』]/gu,'')
function transfer(q){
  const s=q.replace(/^(?:请|帮我|麻烦|给我|将|把|直接|\s)+/,'')
  const pair=s.match(/^(.+?)\s*(?:复制|拷贝|备份)(?:一份)?\s*(?:至|到|进)\s*(.+)$/)
    ||s.match(/^(?:复制|拷贝|备份)\s*(.+?)\s*(?:至|到|进)\s*(.+)$/)
  if(!pair||/[\n；;，,]|然后|并且|再把|并删除/.test(q))return
  const clean=v=>v.trim().replace(/^[「“"]|[」”"]$/g,'').trim()
  const from=clean(pair[1]),parent=clean(pair[2].replace(/[。！!]$/,'').replace(/\s*(?:文件夹|目录)(?:下|里|内|中)?$/,''))
  if(from&&parent)return {from,parent}
}
function capabilities(flow){
  const ops=new Set()
  for(const {op,params} of flow.steps){
    ops.add(op)
    if(op==='lines'){
      if(params.unique)ops.add('text.dedupe')
      if(params.sort)ops.add('text.sort')
    }
  }
  return ops
}
function discover(question,list,conf,attachments){
  const builtins=require('./builtin-flow.cjs')
  if(attachments||/内置工具/.test(question.split(/[：:\n]/,1)[0]))return builtins.match(question,attachments)
  const raw=question.trim()
  const parts=raw.match(/^(.{1,300}?)(?:[：:]|\r?\n)\s*([\s\S]+)$/)
  const head=parts&&!/^[\\/]/.test(parts[2])?parts[1]:raw
  if(!head||head.length>500||/^(?:\/|https?:)|不要|不需要|不用|别|禁止|如何|怎么|为什么|解释|算法|教程|代码|函数|脚本|假设|举例|(?:能否|可以).*吗|[?？]$/.test(head))return
  const q=compact(head),pair=parts&&head===parts[1]?undefined:transfer(raw)
  const explicit=/^(?:请|帮我|麻烦|给我|直接|我想)*(?:运行|执行|调用|使用|用|打开|查找|搜索|找一下|找个|找找)/
  const browse=/^(?:请|帮我|我)?(?:有哪些|查看|列出|搜索|查找)(?:已启用的|我的)?用户工具$/.test(q)
  const ops=actions.map(([op,re])=>({op,index:head.search(re)})).filter(m=>m.index!==-1).sort((a,b)=>a.index-b.index).map(m=>m.op)
  const isFile=/(?:文件|文件夹|目录|桌面|[a-z]:[\\/]|\.[\w]{1,10}\b)/i.test(head)
  const wanted=ops.filter(op=>op.startsWith('file.')?isFile:!pair)
  const use=explicit.test(q)||q.includes('工具')
  const keywords=q.replace(explicit,'').replace(/^(?:请|帮我|给我|麻烦|我想|计算|算一算|算|处理|把|将)+/,'').replace(/用户工具|工具箱|工具|一下|一个|的/g,'')
  const candidates=[]
  for(const entry of list){
    if(entry.kind!=='tool'||!conf[entry.id]?.enabled)continue
    let p,flow
    try{p=storedTool(entry);flow=wf.definition(p)}catch{continue}
    const name=compact(p.name),named=name.length>=2&&q.includes(name)
    const exact=named&&(use||q===name||!!parts)
    const caps=capabilities(flow)
    const byOp=wanted.length>0&&wanted.every(op=>caps.has(op))
    const copy=flow.steps.length===1&&flow.steps[0].op==='file.copy'
    const source=copy&&flow.inputs.find(f=>f.id===flow.steps[0].in[0])?.type
    const type=pair&&(/(?:目录|文件夹)$/.test(pair.from)?'folder':/\.[\w-]+$/.test(pair.from)?'file':'')
    if(type&&source&&type!==source)continue
    // A fuzzy hit can offer a card, never authorize execution.
    const related=keywords.length>=2&&(name.includes(keywords)||use&&[compact(p.summary||''),...flow.steps.map(s=>compact(wf.catalog[s.op].label))].some(v=>v.includes(keywords)))
    const score=exact?4:byOp&&copy&&pair?3:byOp?2:related||browse?1:0
    if(score)candidates.push({p,flow,score,copy})
  }
  const top=candidates.reduce((n,c)=>Math.max(n,c.score),0)
  const best=candidates.filter(c=>c.score===top)
  if(!best.length){
    if((pair&&isFile)||browse)return {ids:[],answer:'没有找到匹配的已启用用户工具。请在工具箱启用或添加工具。'}
    return builtins.match(question)
  }
  const choices=best.slice(0,5),ids=choices.map(c=>c.p.id)
  if(best.length>1||browse)return {ids,answer:'找到 '+best.length+' 个已启用的用户工具，请选择'+(best.length>5?'（仅显示前 5 个）':'')+'。'}
  const [{p,flow,copy}]=best
  const name='「'+p.name+'」'
  if(copy&&pair&&wanted.length===1&&wanted[0]==='file.copy'&&top>=3&&flow.inputs.length===2){
    return {ids,answer:'已匹配'+name+'，请选择路径并确认复制。',copy:{id:p.id,name,definition:flow,...pair}}
  }
  const simple=flow.steps.length===wanted.length&&flow.steps.every((s,i)=>s.op===wanted[i])
  if(parts&&head===parts[1]&&(top===4||simple)&&p.adapter!=='form'){
    try{
      if(!wf.compile(flow).chat)return {ids,answer:'已找到'+name+'，请点击下方工具填写参数并运行。'}
      const value=wf.runText(p,parts[2])
      if(value.length<=12000)return {ids,answer:'已运行'+name+'\n\n'+(value||'结果为空')}
    }catch(e){return {ids,answer:name+'运行失败，'+e.message}}
  }
  return {ids,answer:'已找到'+name+'，点击下方工具填写参数并运行。'}
}
// Only exact local paths. A bare name is looked up in known locations, never
// by a fuzzy disk-wide search. The native runner rechecks links and conflicts.
async function locate(copy,dirs,roots){
  const fs=require('node:fs/promises'),path=require('node:path')
  const places={桌面:'desktop',下载:'downloads',文档:'documents',图片:'pictures',视频:'videos'}
  const [from,parent]=copy.definition.steps[0].in
  const folder=copy.definition.inputs.find(f=>f.id===from).type==='folder'
  async function resolve(value,dir){
    let paths=[]
    const prefix=value.match(/^(桌面|下载|文档|图片|视频)(?:上)?(?:的|[\\/]| +|$)\s*(.*)$/)
    if(path.isAbsolute(value))paths=[value]
    else if(prefix){
      const base=dirs[places[prefix[1]]],name=prefix[2].replace(/^[“「"]|[”」"]$/g,'')
      if(base&&!/[\\/:]/.test(name)&&name!=='.'&&name!=='..')paths=[path.join(base,name)]
    }else if(!/[\\/:]/.test(value)&&value!=='.'&&value!=='..'){
      for(const base of new Set([dirs.desktop,...roots])){
        if(!base||!path.isAbsolute(base))continue
        if(dir&&path.basename(base).toLowerCase()===value.toLowerCase())paths.push(base)
        paths.push(path.join(base,value))
      }
    }
    const found=new Set()
    for(const p of paths){
      if(process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(p))continue
      try{
        const st=await fs.lstat(p)
        if(dir?st.isDirectory():st.isFile()){
          const real=await fs.realpath(p)
          if(!path.relative(real,p))found.add(real)
        }
      }catch{/* Missing or inaccessible paths require manual selection. */}
    }
    if(found.size===1)return [...found][0]
  }
  const a=await resolve(copy.from,folder),b=await resolve(copy.parent,true)
  if(a&&b)return {[from]:a,[parent]:b}
}
module.exports={discover,locate}
