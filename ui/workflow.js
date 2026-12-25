'use strict'
const workflowTypes={multiline:'多行文本',text:'短文本',number:'数字',select:'单选',file:'文件',folder:'文件夹'}
const flowPath=t=>t==='folder'||t==='file'
const flowOptions=(pairs,v)=>pairs.map(([k,label])=>'<option value="'+esc(k)+'" '+(k===v?'selected':'')+'>'+esc(label)+'</option>').join('')
function flowLocation(id,type,value,optional){
  return '<div class="wf-row"><input data-path="'+esc(id)+'" value="'+esc(value||'')+'" placeholder="'+
    (optional?'默认位置可留空，运行时选择':'选择或粘贴路径')+'"><button class="outline" data-browse="'+type+'">'+icon('folder-open')+'浏览</button></div>'
}
async function browseFlow(b){
  const input=b.previousElementSibling
  try{
    const path=await call('pickToolPath',b.dataset.browse)
    if(path&&input.isConnected&&modal.open){
      input.value=path
      input.dispatchEvent(new Event('input',{bubbles:true}))
    }
  }catch(e){notify(e.message)}
}
async function workflowEditor(id){
  const ops=await call('workflowCatalog')
  const init=id?await call('readWorkflow',{id}):{}
  const defaults=init.defaults||{}
  const fresh=(name,inputs,steps)=>({api:2,kind:'tool',name,
    inputs:inputs.map(([type,label],i)=>({id:'i'+(i+1),label,type})),
    steps:steps.map(([op,refs,params],i)=>({id:'s'+(i+1),op,in:refs,params:params||{}})),output:'s'+steps.length})
  const presets={
    blank:()=>fresh('',[['multiline','输入文本']],[['text.whitespace',['i1']]]),
    data:()=>fresh('从文件提取 JSON 字段',[['file','JSON 文件']],[
      ['readText',['i1']],['data.get',['s1'],{path:'items.0.name'}],['text.whitespace',['s2']]]),
    report:()=>fresh('目录清单与统计',[['folder','选择目录']],[
      ['file.list',['i1'],{format:'name'}],['text.sort',['s1']],['file.stats',['i1']],['join',['s3','s2']]]),
    text:()=>fresh('去重并统计',[['multiline','输入文本']],[
      ['text.dedupe',['i1']],['text.sort',['s1']],['text.count',['s1']],['join',['s2','s3']]]),
    calc:()=>fresh('折后总价',[['number','原价'],['number','折扣比例'],['number','件数']],[
      ['calc',['i1','i2'],{expression:['mul',['field',0],['field',1]]}],
      ['calc',['s1','i3'],{expression:['round',['mul',['field',0],['field',1]],2]}]])
  }
  let flow=init.flow||presets.blank(),serial=0
  const uid=()=>{let key;do{key='v'+(++serial)}while([...flow.steps,...flow.inputs].some(f=>f.id===key));return key}
  const button=(key,body,title='',off=false)=>'<button data-wf="'+key+'" title="'+esc(title)+'" '+(off?'disabled':'')+'>'+body+'</button>'
  const field=(title,body)=>'<label><span>'+esc(title)+'</span>'+body+'</label>'
  const options=(name,pairs,v)=>'<select data-key="'+name+'">'+flowOptions(pairs,v)+'</select>'
  const input=(key,v,placeholder='',type='text')=>'<input type="'+type+'" data-key="'+key+'" value="'+esc(String(v??''))+'" placeholder="'+esc(placeholder)+'">'
  dialog(id?'编排步骤':'新建工具','<div id="flowEditor"></div>',
    btn('copyFlow',icon('copy')+'复制 JSON','link')+grow+btn('dismiss','取消','outline')+btn('saveFlow',id?'保存修改':'保存并启用','primary',id))
  const el=$('#flowEditor')
  function settings(s,source){
    const p=s.params
    if(s.op==='data.get')return field('字段路径 · 数组序号从 0 开始',input('path',p.path,'例如 items.0.name'))
    if(s.op==='readText')return '<div class="sub">读取不超过 100 KB 的 UTF-8 文本文件</div>'
    if(s.op==='calc')return '<div class="wf-row wf-presets"><small>常用公式</small>'+
      [['add','相加'],['sub','相减'],['mul','相乘'],['div','相除'],['length','长度'],['upper','大写']].map(([key,title])=>button('formula-'+key,title)).join('')+'</div>'+field('公式 · ["field",0] 代表第一个输入，序号从 0 开始',input('expression',typeof p.expression==='string'?p.expression:JSON.stringify(p.expression),'["mul",["field",0],2]'))+
      '<div class="sub">可嵌套 add、sub、mul、div、round、if、concat、replace 等运算</div>'
    if(s.op==='model')return field('模型指令 · 每次发送前确认',input('instruction',p.instruction,'例如 将输入整理为三条要点'))
    if(s.op==='join')return field('分隔符 · 输入 \\n 换行',input('separator',(p.separator??'\n').replaceAll('\n','\\n')))
    let params,active
    if(s.op==='lines'){
      params={trim:{label:'去空白',type:'boolean'},unique:{label:'去重',type:'boolean'},sort:{label:'排序',type:'boolean'},prefix:{label:'行首添加'},suffix:{label:'行尾添加'}}
      active=Object.keys(params)
    }else if(s.op.startsWith('file.')&&flowPath(source)){
      params=fileToolSchema.params
      active=fileToolSchema.fields({operation:s.op.slice(5),source,scope:p.scope}).filter(k=>params[k].type!=='path')
    }else return ''
    if(!active.length)return ''
    const fields=active.map(k=>{
      const f=params[k],v=p[k]??f.default
      if(f.type==='boolean')return '<label class="wf-check"><input type="checkbox" data-key="'+k+'" '+(v?'checked':'')+'>'+esc(f.label)+'</label>'
      return field(f.label,f.items?options(k,f.items,v):input(k,Array.isArray(v)?v.join(', '):v,f.placeholder,f.type==='integer'?'number':'text'))
    }).join('')
    const diff=active.filter(k=>k in p&&JSON.stringify(p[k])!==JSON.stringify(params[k].default)).length
    return '<details '+(s.open||s.op==='file.rename'||s.op==='lines'?'open':'')+'><summary>处理参数'+(diff?' · 已配置 '+diff+' 项':'')+'</summary><div class="wf-grid">'+fields+'</div></details>'
  }
  function render(){
    const top=el.scrollTop
    let refs=flow.inputs.map(f=>({...f,label:'输入 · '+f.label}))
    const inputs=flow.inputs.map((f,i)=>'<section data-index="'+i+'"><div class="wf-row">'+
      input('label',f.label,'输入名称')+options('type',Object.entries(workflowTypes),f.type)+button('removeInput',icon('x'),'移除输入')+'</div>'+
      (f.type==='select'?input('choices',f.choices.join('，'),'用逗号分隔选项'):flowPath(f.type)?flowLocation(f.id,f.type,defaults[f.id],true):'')+'</section>').join('')
    const steps=flow.steps.map((s,i)=>{
      const op=ops[s.op]
      const choices=s.in.map((v,j)=>{
        const port=op.ports[j]||'value'
        const compatible=refs.filter(f=>port==='path'?flowPath(f.type):port==='value'?f.type&&!flowPath(f.type):port===f.type)
        if(v===null)s.in[j]=compatible.filter(f=>!s.in.includes(f.id)).at(-1)?.id||''
        if(!compatible.some(f=>f.id===s.in[j]))s.in[j]=''
        const label=port==='folder'?'目标文件夹':port==='path'||port==='file'?'源位置':'输入 '+(j+1)
        return '<div class="wf-row"><small>'+label+'</small>'+options('ref'+j,[['',compatible.length?'请选择数据来源':'请先添加匹配的输入'],...compatible.map(f=>[f.id,f.label])],s.in[j])+
          (s.in.length>op.ports.length?button('drop'+j,icon('x'),'移除此项'):'')+'</div>'
      }).join('')
      const source=refs.find(f=>f.id===s.in[0])?.type
      if(s.op.startsWith('file.')&&flowPath(source)){
        const active=fileToolSchema.fields({operation:s.op.slice(5),source,scope:s.params.scope})
        for(const key in s.params)if(!active.includes(key))delete s.params[key]
      }
      const type=op.output==='same'?source:op.output
      const title=(i+1)+' · '+op.label
      refs.push({id:s.id,label:'步骤 '+title,type})
      return '<article data-index="'+i+'"><div class="wf-row"><b>'+(i+1)+'</b>'+
        options('op',Object.entries(ops).map(([key,o])=>[key,o.label]),s.op)+
        '<small>输出 · '+(type==='text'?'文本':workflowTypes[type]||'待选择')+'</small>'+grow+
        button('up',icon('arrow-up'),'上移',!i)+button('down',icon('arrow-down'),'下移',i===flow.steps.length-1)+
        button('remove',icon('trash-2'),'删除步骤',flow.steps.length===1)+'</div>'+
        choices+(s.in.length<op.max?button('more',icon('plus')+'添加引用'):'')+settings(s,source)+'</article>'
    }).join('')
    el.innerHTML=(!id?'<div class="wf-row wf-presets"><small>快速开始</small>'+button('text','去重并统计')+button('report','目录报告')+button('data','提取字段')+button('calc','折后总价')+btn('newFileTool','单步文件工具','link')+'</div>':'')+
      field('工具名称',input('name',flow.name,'给工具起个名字'))+
      '<div class="wf-row"><h3>运行时输入</h3>'+grow+button('addInput',icon('plus')+'添加输入','',flow.inputs.length>=16)+'</div>'+inputs+
      '<div class="wf-row"><h3>处理步骤</h3><small>按顺序运行，可复用任意前序结果</small></div>'+steps+
      button('add',icon('plus')+'添加步骤','',flow.steps.length>=32)+
      '<div class="wf-row"><h3>最终输出</h3>'+options('output',refs.slice(flow.inputs.length).map(f=>[f.id,f.label]),flow.output)+'</div>'
    draw()
    el.scrollTop=top
  }
  el.oninput=e=>{
    const t=e.target,key=t.dataset.key
    if(t.dataset.path){defaults[t.dataset.path]=t.value.trim();return}
    if(!key)return
    const row=t.closest('[data-index]'),i=Number(row?.dataset.index)
    const f=flow.inputs[i],s=flow.steps[i],v=t.value
    if(key==='name')flow.name=v
    else if(key==='output')flow.output=v
    else if(key==='label')f.label=v
    else if(key==='choices')f.choices=v.split(/[,，]/)
    else if(key==='type'){
      f.type=v
      delete defaults[f.id]
      delete f.choices
      if(v==='select')f.choices=['选项一','选项二']
    }else if(key==='op'){
      s.op=v
      s.in=ops[v].ports.map(()=>null)
      s.params=v==='calc'?{expression:['field',0]}:{}
      s.open=false
    }else if(key.startsWith('ref')){
      s.in[Number(key.slice(3))]=v
    }else{
      s.open=true
      s.params[key]=t.type==='checkbox'?t.checked:t.type==='number'?Number(v):
        key==='extensions'?v.split(/[,，\s]+/).filter(Boolean):key==='separator'?v.replaceAll('\\n','\n'):v
      if(key==='scope'&&v!=='matched')for(const k of fileToolSchema.filters)delete s.params[k]
    }
    if(t.tagName==='SELECT'&&key!=='output')render()
  }
  el.onchange=e=>{
    if(e.target.dataset.key==='label'){
      const f=flow.inputs[Number(e.target.closest('section').dataset.index)]
      for(const opt of el.querySelectorAll('option'))if(opt.value===f.id&&opt.parentElement.dataset.key.startsWith('ref'))opt.textContent='输入 · '+f.label
    }
  }
  el.onclick=e=>{
    const b=e.target.closest('button')
    if(!b)return
    if(b.dataset.browse)return browseFlow(b)
    const a=b.dataset.wf
    if(!a)return
    const i=Number(b.closest('[data-index]')?.dataset.index),s=flow.steps[i]
    if(Object.hasOwn(presets,a)){
      flow=presets[a]()
      for(const k of Object.keys(defaults))delete defaults[k]
    }else if(a==='addInput')flow.inputs.push({id:uid(),label:'输入 '+(flow.inputs.length+1),type:'text'})
    else if(a==='removeInput')flow.inputs.splice(i,1)
    else if(a==='up'||a==='down')flow.steps.splice(i+(a==='up'?-1:1),0,...flow.steps.splice(i,1))
    else if(a==='remove'){
      flow.steps.splice(i,1)
      if(flow.output===s.id)flow.output=flow.steps.at(-1).id
    }else if(a==='more')s.in.push(null)
    else if(a.startsWith('drop'))s.in.splice(Number(a.slice(4)),1)
    else if(a==='add'){
      const last=flow.steps.at(-1),key=uid()
      if(flow.output===last.id)flow.output=key
      flow.steps.push({id:key,op:'text.whitespace',in:[null],params:{}})
    }
    render()
    if(a==='add')el.scrollTop=el.scrollHeight
    if(a==='addInput')el.querySelector('section:last-of-type input').focus()
  }
  el.read=()=>{
    const spec=structuredClone(flow)
    for(const [n,s] of spec.steps.entries()){
      delete s.open
      if(s.op==='calc'&&typeof s.params.expression==='string'){
        try{s.params.expression=JSON.parse(s.params.expression)}catch{throw Error('第 '+(n+1)+' 步的公式格式有误')}
      }
    }
    const local=Object.fromEntries(spec.inputs.filter(f=>flowPath(f.type)&&defaults[f.id]).map(f=>[f.id,defaults[f.id]]))
    return {spec,defaults:local}
  }
  render()
}
async function copyWorkflow(){
  const spec=await call('workflowManifest',$('#flowEditor').read().spec)
  await call('copy',JSON.stringify(spec,null,2))
  notify('已复制工具定义，不含默认位置')
}
function workflowRunDialog(p){
  const defaults=state.sources[p.id].flowDefaults||{}
  const fields=p.inputs.map(f=>{
    const input=flowPath(f.type)?flowLocation(f.id,f.type,defaults[f.id]):f.type==='select'?
      '<select>'+flowOptions(f.choices.map(v=>[v,v]))+'</select>':f.type==='multiline'?'<textarea></textarea>':
      '<input type="'+f.type+'">'
    return '<div data-field="'+esc(f.id)+'"><span>'+esc(f.label)+'</span>'+input+'</div>'
  }).join('')
  dialog(p.name,'<div id="flowRun"><div class="sub">'+esc(p.summary)+'</div>'+fields+
    '<label>结果<textarea id="output" readonly placeholder="运行后在这里查看结果"></textarea></label></div>',
    btn('copyOutput','复制结果','outline')+btn('runWorkflow','运行 '+p.steps.length+' 步','primary',p.id))
  $('#flowRun').onclick=e=>{
    const b=e.target.closest('[data-browse]')
    if(b&&!moving)return browseFlow(b)
  }
}
async function runWorkflow(id){
  const panel=$('#flowRun'),out=$('#output'),p=state.plugins.find(t=>t.id===id)
  const values=Object.fromEntries([...panel.querySelectorAll('[data-field]')].map(el=>[el.dataset.field,el.querySelector('input,textarea,select').value]))
  moving=true
  panel.inert=true
  out.value='运行中…'
  try{out.value=await call('runWorkflow',{id,definitionId:p.definitionId||p.id,values})}
  catch(e){out.value='';throw e}
  finally{panel.inert=false;moving=false}
}
