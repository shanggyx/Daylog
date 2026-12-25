'use strict'
function fileToolDialog(p,run=false){
  const schema=fileToolSchema
  const defaults=state.sources[p?.id]?.fileDefaults||{}
  const source=p?.source||'file',operation=p?.operation||'copy'
  const title=run?p.name:p?'编辑用户工具':'新建文件工具'
  function control(key,field,value){
    const id='edit-'+key
    if(field.type==='select')return '<select id="'+id+'">'+field.items.map(([v,label])=>
      '<option value="'+esc(v)+'" '+(v===value?'selected':'')+'>'+esc(label)+'</option>').join('')+'</select>'
    if(field.type==='boolean')return '<input type="checkbox" id="'+id+'" '+(value?'checked':'')+'>'
    if(field.type==='path')return '<div class="file-location"><input type="text" id="'+id+'" autocomplete="off" placeholder="浏览或粘贴完整路径" value="'+esc(value)+'">'+
      btn('pickToolPath',icon('folder-open')+'浏览','outline',key)+'</div>'
    const num=field.type==='integer'
    const display=Array.isArray(value)?value.join(', '):num&&!value?'':value
    return '<input id="'+id+'" value="'+esc(display)+'" placeholder="'+esc(field.placeholder||(num?'不限':''))+'" '+
      (num?'type="number" min="0" step="1"':'maxlength="'+field.max+'"')+'>'
  }
  const label=(key,f,body)=>'<div data-field="'+key+'"><label for="edit-'+key+'">'+f.label+'</label>'+body+'</div>'
  const controls=keys=>keys.map(key=>{
    const f=schema.params[key]
    return label(key,f,control(key,f,f.type==='path'?defaults[key]:p?.[key]??f.default))
  }).join('')
  const primary=['from','parent','scope']
  const extra=Object.keys(schema.params).filter(k=>!primary.includes(k)&&!schema.filters.includes(k))
  const heading=run?'<div class="file-kind">'+icon('folder-cog')+schema.operations[operation].label+' · '+(source==='folder'?'文件夹':'单个文件')+'</div>':
    '<label>工具名称<input id="edit-name" maxlength="32" placeholder="例如 每月备份照片" value="'+esc(p?.name)+'"></label>'+
    '<div class="tool-pair"><label>选择对象'+control('source',schema.source,source)+'</label>'+
    '<label>处理方式'+control('operation',schema.operation,operation)+'</label></div>'
  const editor='<div id="fileEditor" class="tool-editor" data-source="'+source+'" data-operation="'+operation+'">'+heading+
    '<div class="file-hint sub"></div><div class="file-block"><b>'+(run?'本次位置':'默认位置')+'</b><span class="sub">'+
    (run?'本次调整不会改写卡片':'可留空，运行时再选')+'</span></div>'+
    '<div class="file-fields">'+controls(primary)+controls(extra)+'</div>'+
    '<details class="file-filters"><summary>文件筛选<span class="sub"></span></summary><div class="file-fields">'+controls(schema.filters)+'</div></details></div>'
  dialog(title,editor,(run?'':btn('copyFileSpec',icon('braces')+'复制定义','link')+grow)+btn('dismiss','取消','outline')+(run?btn('executeFileTool','运行','primary',p.id):
    btn('saveFileTool',p?'保存修改':'添加并启用','primary',p?.id||'')))
  const el=$('#fileEditor')
  const filters=el.querySelector('.file-filters')
  const updateFilterLabel=()=>{
    const flags=schema.filters.filter(k=>{
      const v=$('#edit-'+k).value.trim()
      return k!=='recursive'&&(schema.params[k].type==='integer'?Number(v)>0:!!v)
    })
    filters.querySelector('span').textContent=($('#edit-recursive').checked?'含子目录':'仅顶层')+' · '+(flags.length?flags.length+' 项条件':'不限类型和大小')
  }
  el.oninput=updateFilterLabel
  filters.ontoggle=updateFilterLabel
  const refresh=()=>{
    const spec={...el.dataset,scope:$('#edit-scope').value}
    const op=schema.operations[spec.operation]
    const active=schema.fields(spec)
    for(const field of el.querySelectorAll('[data-field]'))field.hidden=!active.includes(field.dataset.field)
    const scope=spec.source==='folder'&&op.matched
    filters.hidden=!active.includes('recursive')
    if(scope&&spec.scope==='matched')filters.open=true
    updateFilterLabel()
    const note=el.querySelector('.file-hint')
    note.classList.toggle('impact',op.effect==='trash'||op.effect==='move')
    note.textContent=(scope?(spec.scope==='matched'?'只处理匹配文件，至少填写一项筛选条件。':'将处理整个文件夹及其全部内容。'):'')+op.hint
    if(run)modal.querySelector('[data-do=executeFileTool]').textContent=op.effect==='read'?op.label:'预览并确认'
  }
  el.onchange=e=>{
    if(e.target.id==='edit-source'){
      el.dataset.source=e.target.value
      $('#edit-from').value=''
      $('#edit-recursive').checked=true
    }
    if(e.target.id==='edit-operation'){
      el.dataset.operation=e.target.value
      if(['move','delete','rename'].includes(e.target.value))$('#edit-from').value=''
    }
    refresh()
  }
  refresh()
}
async function pickFileLocation(key){
  const el=$('#fileEditor'),field=fileToolSchema.params[key],input=$('#edit-'+key)
  const kind=field.picker==='source'?el.dataset.source:'parent'
  const selected=await call('pickToolPath',kind)
  if(selected&&modal.open&&input.isConnected)input.value=selected
}
function fileArguments(){
  const el=$('#fileEditor')
  const spec={adapter:'files',operation:el.dataset.operation,source:el.dataset.source}
  const paths={}
  if($('#edit-name'))spec.name=$('#edit-name').value.trim()
  for(const key of fileToolSchema.fields({...spec,scope:$('#edit-scope').value})){
    const input=$('#edit-'+key),v=input.value.trim(),f=fileToolSchema.params[key]
    if(f.type==='path'){
      if(v)paths[key]=v.replace(/^"(.+)"$/,'$1')
    }else if(f.type==='boolean')spec[key]=input.checked
    else if(f.type==='integer'){
      if(input.validity.badInput||!input.checkValidity()||!Number.isSafeInteger(Number(v)))throw Error('文件大小应为非负整数')
      spec[key]=Number(v)
    }else if(f.type==='extensions')spec[key]=v.split(/[,，\s]+/).filter(Boolean)
    else spec[key]=v
  }
  return {spec,paths}
}
async function copyFileSpec(){
  const {spec}=fileArguments()
  const manifest=await call('fileManifest',spec)
  await call('copy',JSON.stringify(manifest,null,2))
  notify('已复制 JSON 工具定义，未包含本机路径')
}
async function executeFileTool(id){
  const args=fileArguments()
  const title=state.plugins.find(p=>p.id===id).name
  if(args.spec.operation==='rename'&&!args.spec.newName)throw Error('请填写新名称')
  moving=true
  try{
    const result=await call('runFileTool',{id,...args})
    if(!result)return
    if(result.text){
      dialog(title,'<textarea id="output" readonly></textarea>',btn('copyOutput','复制结果','outline'))
      $('#output').value=result.text
    }else{
      modal.close()
      notify(result.message)
    }
  }finally{moving=false}
}
