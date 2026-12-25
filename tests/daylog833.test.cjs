'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const wf=require('../lib/workflow.cjs'),native=require('../lib/file-recipe.cjs')
const {parseTool,checkTool,storedTool,toolPrompt,copyTool}=require('../lib/tool-builder.cjs')
const {run}=require('../lib/tools.cjs')
const tool=(inputs,steps,output)=>({api:2,kind:'tool',name:'组合示例',
  inputs:inputs.map(([id,type])=>({id,type,label:id})),
  steps:steps.map(([id,op,refs,params])=>({id,op,in:refs,params:params||{}})),output:output||steps.at(-1)[0]})
const text=tool([['raw','multiline']],[
  ['a','text.dedupe',['raw']],['b','text.sort',['a']],['c','text.count',['a']],['end','join',['b','c'],{separator:' | '}]
])
test('workflow routes branches by stable IDs, merges and chooses the published result',()=>{
  const built=parseTool(JSON.stringify(text))
  assert.deepEqual(wf.definition(checkTool(built)),text)
  assert.equal(built.chat,true)
  assert.match(run(built.id,'b\na\nb',built),/^a\nb \| .*行数 2$/)
  const edited={...built,id:'old-link',definitionId:built.id}
  assert.equal(storedTool(edited).id,'old-link')
  assert.equal(wf.execute({...text,output:'a'},{raw:'b\na\nb'}),'b\na')
  for(const key of Object.keys(wf.catalog))assert.ok(toolPrompt('写组合工具')[0].content.includes(key))
  assert.throws(()=>checkTool({...built,output:'a'}))
})
test('validate every edge and parameter before any side effect',()=>{
  for(const change of [
    f=>f.steps[0].in=['a'],f=>f.steps[0].in=['end'],f=>f.steps[1].id='raw',f=>f.steps[1].id='constructor',
    f=>f.steps[0].params={file:'private'},f=>f.steps[1].op='shell',f=>f.output='raw',
    f=>f.steps[1].op='file.delete',f=>f.steps[2].op='readText',f=>f.steps[3].in=['a'],
    f=>f.inputs[0].default='path',f=>f.steps[2].op='toString',f=>f.steps[1].in=['missing']
  ]){
    const f=structuredClone(text);change(f);assert.throws(()=>wf.build(f))
  }
  assert.throws(()=>wf.execute(text,{raw:'ok',extra:'x'}))
  assert.throws(()=>wf.build(tool([['src','file']],[['op','file.move',['src','src']]])))
  assert.throws(()=>wf.build(tool([['src','folder']],[['op','file.delete',['src'],{scope:'matched'}]])))
  assert.throws(()=>wf.build(tool([['src','text']],[['m','model',['src'],{instruction:'生成路径'}],['rm','file.delete',['m']]])))
})
test('file capability survives copy, read and JSON extraction feed calculation and model',async t=>{
  const base=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'flow-test-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const src=path.join(base,'例子.json'),dest=path.join(base,'测试')
  fs.mkdirSync(dest)
  fs.writeFileSync(src,'{"items":[{"qty":3}]}')
  const flow=tool([['src','file'],['dest','folder'],['price','number']],[
    ['backup','file.copy',['src','dest']],['body','readText',['backup']],
    ['qty','data.get',['body'],{path:'items.0.qty'}],
    ['cost','calc',['qty','price'],{expression:['mul',['field',0],['field',1]]}],
    ['reply','model',['cost'],{instruction:'复述金额'}],['end','join',['reply','cost']]
  ])
  assert.equal(wf.build(flow).chat,false)
  assert.throws(()=>run('custom','foo',wf.build(flow)),/工具箱/)
  const result=await wf.execute(flow,{src,dest,price:'10'},{
    async file(cfg,values){return native.execute(await native.prepare(cfg,values.from,values.parent))},
    async readText(file){assert.equal(file,path.join(dest,'例子.json'));return native.readText(file,[])},
    async model(messages){
      assert.equal(messages[0].content,'复述金额')
      assert.equal(JSON.parse(messages[1].content)[0][1],'30')
      assert.ok(!messages[1].content.includes(src))
      return '总金额'
    }
  })
  assert.equal(result,'总金额\n30')
  assert.deepEqual(wf.defaults(flow,{src,dest}),{src,dest})
  assert.throws(()=>wf.defaults(flow,{price:src}))
  await assert.rejects(native.readText(src,[base]))
  fs.writeFileSync(src,Buffer.alloc(100001))
  await assert.rejects(native.readText(src,[]))
  fs.writeFileSync(src,Buffer.from([255]))
  await assert.rejects(native.readText(src,[]))
})
test('async error stops later steps, points to the correct step and reports prior effects',async()=>{
  const flow=tool([['src','text']],[
    ['a','model',['src'],{instruction:'处理'}],['b','text.json',['a']],['c','model',['b'],{instruction:'继续'}]
  ])
  let count=0
  await assert.rejects(wf.execute(flow,{src:'hello'},{async model(){count++;return 'not json'}}),/第 2 步.*\n.*1 模型处理/)
  assert.equal(count,1)
  await assert.rejects(wf.execute(flow,{src:'hello'},{async model(){throw Error('取消')}}),/第 1 步.*取消/)
})
test('v1 adapters compile without changing stored definitions or commands',()=>{
  for(const spec of [
    {adapter:'lines',prefix:'* '},{adapter:'pipeline',steps:['sort','dedupe']},
    {adapter:'files',source:'folder',operation:'copy',extensions:['txt']},
    {adapter:'form',fields:[{label:'数量',type:'number'}],expression:['mul',['field',0],2]}
  ]){
    const p=parseTool(JSON.stringify({name:'旧工具',...spec}))
    const before=structuredClone(p),flow=wf.definition(p)
    assert.deepEqual(wf.definition(wf.build(flow)),flow)
    assert.deepEqual(p,before)
  }
  assert.equal(wf.definition(copyTool).steps[0].op,'file.copy')
})
