'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {parseTool,editTool,storedTool,copyTool}=require('../lib/tool-builder.cjs')
const {runForm}=require('../lib/recipes.cjs')
const {run}=require('../lib/tools.cjs')
const file={adapter:'files',source:'file',operation:'copy',name:'复制'}
const folder={...file,source:'folder',extensions:['.PNG','pdf'],groupBy:'month',name:'归档'}
const form={name:'折扣',adapter:'form',fields:[{type:'number',label:'金额'}],expression:['mul',['field',0],0.5]}
const build=s=>parseTool(JSON.stringify(s))
test('editing keeps chat links and checks the new file rules, including legacy copies',()=>{
  for(const before of [build(file),copyTool]){
    const updated=editTool(before,folder,[before])
    assert.equal(updated.id,before.id)
    assert.equal(updated.definitionId,build(folder).id)
    const saved=storedTool(JSON.parse(JSON.stringify(updated)))
    assert.equal(saved.id,before.id)
    assert.deepEqual(saved.extensions,['pdf','png'])
    assert.equal(saved.groupBy,'month')
    assert.throws(()=>storedTool({...updated,groupBy:'none'}))
    assert.throws(()=>editTool(updated,{...folder,prefix:'../'},[]))
    assert.throws(()=>editTool(updated,{...folder,path:'X:'},[]))
  }
})
test('editing rejects duplicate recipes, built-ins, sources and adapter changes',()=>{
  const old=build(file)
  assert.throws(()=>editTool(build(folder),{...file,name:'同样的复制'},[copyTool]))
  assert.throws(()=>editTool(old,{...folder,name:'其他名称'} ,[old,build(folder)]))
  assert.throws(()=>editTool(old,{...folder,name:'文本去重'},[old]))
  assert.throws(()=>editTool({kind:'source',adapter:'files'},file,[]))
  assert.throws(()=>editTool(undefined,file,[]))
  assert.throws(()=>editTool(old,form,[]))
})
test('editing formula and model instruction preserves the execution mode',()=>{
  const updated=editTool(build(form),{...form,expression:['mul',['field',0],0.7]},[])
  assert.equal(runForm(storedTool(updated),['100']),'70')
  const prompt={adapter:'form',name:'摘要',fields:[{label:'原文',type:'multiline'}],instruction:'整理'}
  assert.throws(()=>editTool(updated,prompt,[]))
  const revised=editTool(build(prompt),{...prompt,instruction:'缩写为一句话'},[])
  assert.equal(runForm(storedTool(revised),['原文'])[0].content,'缩写为一句话')
  assert.throws(()=>editTool(revised,form,[]))
  assert.throws(()=>editTool(updated,{...form,expression:['field',9]},[]))
})
test('imported tools retain their version and command, edited rules take effect',()=>{
  const p={api:1,kind:'tool',adapter:'lines',version:'2.0.0',id:'custom',name:'整理',sort:true}
  const u=editTool(p,{name:'标记',adapter:'lines',prefix:'> ',trim:true},[])
  assert.equal(u.version,'2.0.0')
  assert.equal(u.id,p.id)
  assert.equal(run(u.id,' a ',storedTool(u)),'> a')
  const v=editTool({...p,adapter:'pipeline',steps:['sort']},{name:'整理',adapter:'pipeline',steps:['sort','dedupe']},[])
  assert.equal(run(v.id,'z\na\nz',storedTool(v)),'a\nz')
  assert.throws(()=>editTool(v,{adapter:'pipeline',name:'整理',steps:['invalid']},[]))
})
