'use strict'
function editToolDialog(id){
  const p=state.plugins.find(t=>t.kind==='tool'&&t.id===id)
  if(!p)throw Error('未找到用户工具')
  const adapter=p.adapter==='file-copy'?'files':p.adapter
  const input=(key,label,max=32,value=p[key])=>'<label>'+label+'<input id="edit-'+key+'" maxlength="'+max+'" value="'+esc(value)+'"></label>'
  const options=(items,current)=>items.map(([v,label])=>'<option value="'+esc(v)+'" '+(current===v?'selected':'')+'>'+esc(label)+'</option>').join('')
  const select=(key,label,items)=>'<label>'+label+'<select id="edit-'+key+'">'+options(items,p[key])+'</select></label>'
  const check=(key,label)=>'<label class="tool-choice"><input type="checkbox" id="edit-'+key+'" '+(p[key]?'checked':'')+'>'+label+'</label>'
  const pair=(a,b)=>'<div class="tool-pair">'+a+b+'</div>'
  let body=input('name','工具名称')
  if(adapter==='files'){
    body+=pair(select('source','选择对象',[['file','单个文件'],['folder','文件夹']]),
      select('operation','处理方式',[['copy','复制'],['list','生成清单'],['stats','统计数量与大小']]))+
      '<div class="tool-editor" data-folder>'+check('recursive','包含子文件夹')+
      pair(input('extensions','扩展名（逗号分隔）',1055,p.extensions?.join(', ')),input('contains','文件名包含',60))+'</div>'+
      '<div class="tool-editor" data-copy><div data-folder>'+select('groupBy','分组方式',[['none','不分组'],['extension','按扩展名'],['month','按修改月份']])+'</div>'+
      pair(input('prefix','文件名前缀'),input('suffix','文件名后缀'))+
      '<div class="sub">运行时选择目标文件夹。保留原件，不覆盖同名文件。</div></div>'
  }else if(adapter==='lines'){
    body+='<div class="tool-row-actions">'+check('trim','去首尾空白')+check('unique','去重')+check('sort','排序')+'</div>'+
      pair(input('prefix','行首添加',64),input('suffix','行尾添加',64))
  }else{
    const form=adapter==='form'
    body+='<div><div id="editRows"></div><div class="tool-row-actions"><button id="appendRule" class="outline">'+icon('plus')+
      (form?'添加字段':'添加步骤')+'</button><button id="dropRule" class="link">移除末项</button></div></div>'
    if(form)body+=p.instruction?
      '<label>模型提示词<textarea id="edit-instruction" maxlength="1500">'+esc(p.instruction)+'</textarea></label><p class="sub">运行时会将提示词和填写的内容发送给所选模型。</p>':
      '<label>计算公式（JSON）<textarea id="edit-expression" spellcheck="false">'+esc(JSON.stringify(p.expression))+'</textarea></label>'+
      '<details class="sub"><summary>如何修改公式</summary>字段从 0 编号，例子 ["mul",["field",0],["field",1]] 表示第一项乘以第二项。可嵌套使用 add、sub、mul、div、pow、mod、round、min、max、concat、trim、upper、lower、length、replace、eq、lt、if。</details>'
  }
  const update=['pipeline','lines'].includes(adapter)?btn('updateTool','从 JSON 更新','link',id)+grow:''
  dialog('编辑用户工具','<div class="tool-editor" id="toolEditor" data-adapter="'+esc(adapter)+'">'+body+'</div>',
    update+btn('dismiss','取消','outline')+btn('saveTool','保存修改','primary',id))
  const editor=$('#toolEditor')
  if(adapter==='files'){
    const refresh=()=>{
      for(const el of editor.querySelectorAll('[data-folder]'))el.hidden=$('#edit-source').value!=='folder'
      editor.querySelector('[data-copy]').hidden=$('#edit-operation').value!=='copy'
    }
    editor.onchange=refresh
    refresh()
  }
  const rows=$('#editRows')
  if(!rows)return
  const form=adapter==='form'
  function updateRows(){
    $('#appendRule').disabled=rows.children.length>=(form?10:8)
    $('#dropRule').disabled=rows.children.length<=1
  }
  function append(field){
    const i=rows.children.length
    if(i>=(form?10:8))return
    const row=document.createElement('div')
    row.className='field-row'
    row.innerHTML='<span class="sub">'+(form?i:i+1)+'</span>'+(form?
      '<input aria-label="字段名称" placeholder="字段名称" maxlength="40" value="'+esc(field?.label)+'"><select aria-label="字段类型">'+
      options([['text','文本'],['multiline','多行文本'],['number','数字'],['select','下拉选项']],field?.type)+
      '</select><textarea aria-label="选项" placeholder="每行一个选项，至少两项">'+esc(field?.choices?.join('\n'))+'</textarea>':
      '<select aria-label="处理步骤">'+options(state.tools,field)+'</select>')
    if(form){
      const select=row.querySelector('select')
      select.onchange=()=>{row.querySelector('textarea').hidden=select.value!=='select'}
      select.onchange()
    }
    rows.append(row)
    updateRows()
  }
  for(const f of form?p.fields:p.steps)append(f)
  $('#appendRule').onclick=()=>append()
  $('#dropRule').onclick=()=>{if(rows.children.length>1)rows.lastElementChild.remove();updateRows()}
}
function readToolEdit(){
  const adapter=$('#toolEditor').dataset.adapter
  const val=key=>$('#edit-'+key).value
  const checked=key=>$('#edit-'+key).checked
  const spec={adapter,name:val('name').trim()}
  if(adapter==='files'){
    spec.source=val('source')
    spec.operation=val('operation')
    if(spec.source==='folder'){
      spec.recursive=checked('recursive')
      spec.extensions=val('extensions').split(/[,，\s]+/).filter(Boolean)
      spec.contains=val('contains').trim()
      if(spec.operation==='copy')spec.groupBy=val('groupBy')
    }
    if(spec.operation==='copy')Object.assign(spec,{prefix:val('prefix'),suffix:val('suffix')})
  }else if(adapter==='lines'){
    Object.assign(spec,{trim:checked('trim'),unique:checked('unique'),sort:checked('sort'),prefix:val('prefix'),suffix:val('suffix')})
  }else if(adapter==='pipeline'){
    spec.steps=Array.from($('#editRows').children,r=>r.querySelector('select').value)
  }else if(adapter==='form'){
    spec.fields=Array.from($('#editRows').children,row=>{
      const f={label:row.querySelector('input').value.trim(),type:row.querySelector('select').value}
      if(f.type==='select')f.choices=row.querySelector('textarea').value.split('\n').map(s=>s.trim()).filter(Boolean)
      return f
    })
    if($('#edit-instruction')){
      spec.instruction=val('instruction').trim().replace(/[\r\n\t]+/g,' ')
      if(!spec.instruction)throw Error('请填写模型提示词')
    }
    else try{spec.expression=JSON.parse(val('expression'))}catch{throw Error('请检查计算公式的 JSON 格式')}
  }
  return spec
}
