'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const {tools}=require('../lib/tools.cjs')
const wf=require('../lib/workflow.cjs')
const builtin=require('../lib/builtin-flow.cjs')
const {discover}=require('../lib/tool-router.cjs')
const {ModelService}=require('../lib/model.cjs')
const {identity}=require('../lib/assistant.cjs')
const source=file=>fs.readFileSync(path.join(__dirname,'..','ui',file),'utf8')

test('all built-ins have typed presets and local routes, system changes stay interactive',async()=>{
  for(const [id,name] of tools){
    const spec=builtin.preset([id])
    assert.equal(spec.steps[0].op,'text.'+id)
    assert.equal(spec.inputs.length,id==='uuid'?0:1)
    assert.deepEqual(discover(name,[],{}).ids,[id])
  }
  assert.match(builtin.run(['uuid'],''),/^[a-f0-9-]{36}$/)
  assert.equal(builtin.preset(['transfer']).steps[0].op,'file.move')
  assert.equal(await wf.execute(builtin.preset(['startup']),{},{startupList:async()=>'[]'}),'[]')
  for(const name of ['移动文件夹','开机自启'])assert.match(discover(name,[],{}).answer,/确认/)
  for(const id of ['transfer','startup','model','file.delete'])assert.throws(()=>builtin.run([id],''))
  assert.throws(()=>builtin.preset(['json','uuid']))
})

test('file, toolbox and chat pipelines pass entire step results in order',async()=>{
  const text='a,b\r\n1,2',ids=['csv','base64']
  const spec=builtin.preset(ids,true)
  assert.deepEqual(spec.steps.map(s=>s.op),['readText','text.csv','text.base64'])
  const result=await wf.execute(spec,{src:path.resolve('data.csv')},{readText:async()=>text})
  assert.equal(builtin.run(ids,text),result)
  assert.deepEqual(JSON.parse(Buffer.from(result,'base64').toString()),[{a:'1',b:'2'}])
  assert.deepEqual(discover('帮我把这个文件转成 JSON',[],{},{valid:true,stream:true,format:'csv'}).ids,['csv'])
  assert.equal(discover('帮我把这个文件转成 JSON',[],{},{valid:true,stream:true,format:'json'}),undefined)
  const msg=discover('帮我把这份 CSV 文件转换成 JSON，再进行 Base64 编码',[],{},{valid:true,text})
  assert.deepEqual(msg.ids,ids)
  assert.ok(msg.answer.includes(result))
  assert.match(discover('帮我去重再排序：b\na\nb',[],{}).answer,/\na\nb\n/)
  assert.match(discover('格式化 JSON：{',[],{}).answer,/处理失败/)
  assert.match(discover('帮我格式化 JSON',[],{},{valid:false}).answer,/UTF-8/)
  assert.match(builtin.attached('json',{valid:true,text:'{"a":1}'}).answer,/"a": 1/)
  for(const q of ['不要格式化 JSON','怎么做 JSON 格式化？','分析 JSON 文件','举例说明 SHA-256','请帮我写一个去重函数'])assert.equal(discover(q,[],{}),undefined)
})

test('cloud profile chat processes whole text attachment locally, without preview truncation',async()=>{
  const cfg={mode:'cloud',base:'https://example.invalid/v1',model:'test'}
  const text=' '.repeat(170000)+'{"tail":true}'
  const file=Object.assign(new Blob([text],{type:'application/json'}),{name:'data.json'})
  const ctx={TextDecoder,document:{addEventListener(){}}}
  vm.runInNewContext(source('analysis.js'),ctx)
  const input=await ctx.extract(file,{files:[file]})
  assert.equal(input.toolFile,true)
  assert.ok(!input.text.includes('tail'))
  let saved
  const service=new ModelService(async(action,arg)=>{
    if(action==='modelGet')return cfg
    if(action==='lookup')return {match:discover(arg.question,[],{},arg.attachments)}
    if(action==='chatMatch'){saved=arg;return 'thread'}
    throw Error(action)
  })
  const arg={question:'帮我把这个 JSON 文件格式化',target:'auto',provider:identity(cfg),ids:['a'],inputs:[input],runStream:ids=>stream.convert([Buffer.from(text)],ids)}
  assert.equal(await service.run('chatSend',arg),'thread')
  assert.equal(saved.label,'内置工具#json')
  assert.match(saved.answer,/"tail": true/)
  assert.equal(saved.inputs,undefined)
})

test('tool dialog reads, runs, saves and invalidates stale output when edited',async()=>{
  const panel={isConnected:true,querySelector:k=>k==='#output'?out:{}},out={},input={focus(){}}
  const elements={'#builtinRun':panel,'#input':input,'#output':out,'#toolFileName':{}}
  const text='a\r\nb'
  let saved
  const ctx={state:{tools},$:k=>elements[k],btn:k=>k,grow:'',icon:()=>'',dialog(){},modal:{open:true,querySelector:()=>null},notify(){},
    act:()=>ctx.runBuiltinPanel(panel),
    async call(action,arg){
      if(action==='openToolText')return {name:'source.txt',key:'file',text}
      if(action==='runToolFile')return {...await stream.convert([Buffer.from(text)],arg.ids),...arg}
      if(action==='runBuiltins')return builtin.run(arg.ids,arg.text)
      if(action==='saveToolText'){saved=arg.key?builtin.run(arg.ids,text):arg.text;return true}
      throw Error(action)
    }}
  vm.runInNewContext(source('workflow.js'),ctx)
  ctx.builtinDialog(['base64'])
  await ctx.loadToolFile()
  input.value='a\nb'
  await ctx.runBuiltinPanel(panel)
  await ctx.saveToolResult()
  assert.equal(saved,Buffer.from(text).toString('base64'))
  panel.oninput()
  assert.equal(out.value,'')
  await ctx.runBuiltinPanel(panel)
  assert.equal(out.value,Buffer.from(input.value).toString('base64'))
})

const stream=require('../lib/tool-stream.cjs')
const {ToolSession}=require('../lib/tool-session.cjs')
test('CSV handles quotes, double quotes, embedded CRLF and split multibyte text',async()=>{
  const source='\ufeff"id","name","comment"\r\n1,"上海,浦东","前\r\n后""🚀"""\r\n2,"",\r\n'
  const bytes=Buffer.from(source)
  for(let n=1;n<bytes.length;n++){
    const res=await stream.convert([bytes.subarray(0,n),bytes.subarray(n)],['csv'])
    assert.deepEqual(JSON.parse(res.preview),[{id:'1',name:'上海,浦东',comment:'前\r\n后"🚀"'},{id:'2',name:'',comment:''}])
  }
  for(const bad of ['a,a','a\n"x"y','a\np"','a\n"x','a,b\n1','a,b\n1,2,3'])assert.throws(()=>builtin.run(['csv'],bad))
})
test('byte-by-byte transforms match direct tools, including escaped JSON and UTF-8',async()=>{
  const raw='Hello 你😀\r\n foo \n\nfoo\nhello'
  const cases={json:'{"nested":[null,{},false,true,[],1.2e-9,"\\u4f60\\\\\\"😀"],"id":999999999999999999}',csv:'x,y\n1,"a,b"',url:raw,unurl:encodeURIComponent(raw),
    hash:raw,count:raw,sort:raw,dedupe:raw,whitespace:raw,base64:raw,unbase64:Buffer.from(raw).toString('base64'),time:'1710000000'}
  for(const [id,input] of Object.entries(cases)){
    const bytes=Array.from(Buffer.from(input),c=>Buffer.from([c]))
    const {preview}=await stream.convert(bytes,[id])
    assert.equal(preview,builtin.run([id],input),id)
    if(id==='json'){
      assert.deepEqual(JSON.parse(preview),JSON.parse(input))
      assert.ok(preview.includes('999999999999999999'))
    }
  }
  for(const bad of ['','[1,]','{"a":1,}','[1 2]','{1:2}','["\\q"]','1e','nullx','01','"abc','false true'])assert.throws(()=>builtin.run(['json'],bad),/JSON/)
})
test('large file workflow saves the full stream exclusively, with stale-file protection',async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'daylog-stream-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file=path.join(dir,'example.csv'),dest=path.join(dir,'example.txt')
  fs.writeFileSync(file,'a,b\n'+'1,"a,b"\n'.repeat(82000)+'2,last')
  const session=new ToolSession({generation:1,expired:()=>false},null,()=>[])
  const ids=stream.chain(builtin.preset(['csv','json','base64'],true))
  const result=await session.workflow(file,ids,1)
  assert.ok(result.truncated&&result.length>2000000)
  await session.run(result.key,ids,1,dest)
  const rows=JSON.parse(Buffer.from(fs.readFileSync(dest,'utf8'),'base64').toString())
  assert.equal(rows.length,82001)
  assert.equal(rows.at(-1).b,'last')
  await assert.rejects(session.run(result.key,ids,1,dest),/已存在/)
  fs.appendFileSync(file,'\nbad')
  await assert.rejects(session.run(result.key,ids,1),/变化/)
  const partial=path.join(dir,'incomplete.json')
  await assert.rejects(stream.convert([Buffer.from('x\n1\n'),Buffer.from('"bad')],['csv'],{dest:partial}),/未闭合/)
  assert.equal(fs.existsSync(partial),false)
})
