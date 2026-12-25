const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {wantsTool,parseTool,checkTool,design}=require('../lib/tool-builder.cjs')
const {runForm}=require('../lib/recipes.cjs')
const {ModelService}=require('../lib/model.cjs')
const {prepare,execute}=require('../lib/file-recipe.cjs')
const build=s=>parseTool(JSON.stringify(s))
const folder={name:'项目备份',adapter:'files',source:'folder',operation:'copy'}
const calc={name:'折后价',adapter:'form',fields:[{label:'原价',type:'number'},{label:'比例',type:'number'}],expression:['round',['mul',['field',0],['field',1]],2]}
function setup(t){
  const base=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'daylog-recipe-'))
  t.after(()=>fs.rmSync(base,{force:true,recursive:true}))
  const src=path.join(base,'项目'),dest=path.join(base,'副本')
  fs.mkdirSync(path.join(src,'甲','空目录'),{recursive:true})
  fs.mkdirSync(dest)
  const f=path.join(src,'甲','报告.PDF')
  fs.writeFileSync(f,'test')
  fs.writeFileSync(path.join(src,'note.txt'),'abc')
  return {base,src,dest,f}
}
test('tool creation is driven by model output, with one retry and no paths or scripts',async()=>{
  const q='帮我生成一个工具到工具箱，这个工具是复制一个文件夹到另一个文件夹内'
  for(const s of [q,'在工具箱里添加一个每月备份','/tool 邮件润色','帮我做个折扣工具，不要联网','我想要一个备份工具'])assert.ok(wantsTool(s),s)
  for(const s of ['不要添加备份工具','帮我复制文件夹','如何创建一个工具','这个工具有用吗？'])assert.equal(wantsTool(s),false)
  const calls=[]
  const tool=await design(q,async messages=>{
    calls.push(messages)
    return JSON.stringify(calls.length===1?{...folder,from:'somewhere'}:folder)
  },new AbortController().signal)
  assert.equal(calls.length,2)
  assert.equal(calls[0][1].content,q)
  assert.match(calls[1][0].content,/上次结果/)
  assert.deepEqual(checkTool(tool),tool)
  assert.equal(build({...folder,name:'新名字',recursive:true}).id,tool.id)
  assert.notEqual(build({...folder,recursive:false}).id,tool.id)
  await assert.rejects(design(q,async()=>'{}',new AbortController().signal),/未添加/)
  for(const extra of [{operation:'delete',permanent:true},{shell:'cmd'},{prefix:'../'},{extensions:['../']},{script:'code'},{source:'network'}])
    assert.throws(()=>build({...folder,...extra}))
})
test('dynamic numeric and text forms evaluate only bounded expressions',()=>{
  const p=checkTool(build(calc))
  assert.equal(runForm(p,['19.90','0.8']),'15.92')
  assert.throws(()=>runForm(p,['','12']))
  assert.throws(()=>runForm(build({...calc,expression:['div',['field',0],0]}),['1','2']))
  const choice={label:'格式',type:'select',choices:['大写','小写']}
  const convert=build({...calc,fields:[{label:'文本',type:'text'},choice],expression:['if',['eq',['field',1],'大写'],['upper',['field',0]],['lower',['field',0]]]})
  assert.equal(runForm(convert,['Abc','大写']),'ABC')
  assert.throws(()=>runForm(convert,['Abc','非法']))
  for(const expression of [['eval',['field',0]],['constructor',['field',0]],['add',['field',99],1],['div',['field',0]]])
    assert.throws(()=>build({...calc,expression}))
  assert.throws(()=>checkTool({...p,expression:['field',1]}))
})
test('running a generated AI form requires confirmation and shares only the fields',async t=>{
  const tool=build({name:'改写',adapter:'form',fields:[{label:'原稿',type:'multiline'}],instruction:'改写为邮件'})
  const cfg={mode:'cloud',base:'https://fixture.example/v1',model:'demo',secret:'eA=='}
  let approved=false,calls=0
  const service=new ModelService(async(action,arg)=>{
    if(action==='modelGet')return cfg
    assert.equal(action,'enabledTool');assert.equal(arg.id,tool.id)
    return tool
  },{decryptString:()=> 'fixture'},undefined,async(_,detail)=>{
    assert.match(detail,/改写为邮件/);assert.match(detail,/明天开会/)
    return approved
  })
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    calls++
    assert.deepEqual(JSON.parse(opts.body).messages,runForm(tool,['明天开会']))
    return Response.json({choices:[{message:{content:'会议通知'}}]})
  })
  const arg={id:tool.id,values:['明天开会']}
  assert.equal(await service.run('runForm',arg),'')
  assert.equal(calls,0)
  approved=true
  assert.equal(await service.run('runForm',arg),'会议通知')
  assert.equal(calls,1)
})
test('directory copy preserves nested files, empty folders, originals and conflicts',async t=>{
  const {src,dest,base,f}=setup(t),tool=build(folder)
  await assert.rejects(prepare(tool,src,src),/子目录/)
  await assert.rejects(prepare(tool,src,dest,[base]),/系统/)
  const job=await prepare(tool,src,dest)
  assert.equal(job.files.length,2)
  assert.equal(job.bytes,7)
  assert.ok(!fs.existsSync(job.to))
  await execute(job)
  assert.ok(fs.statSync(path.join(job.to,'甲','空目录')).isDirectory())
  for(const file of [f,path.join(job.to,'甲','报告.PDF')])assert.equal(fs.readFileSync(file,'utf8'),'test')
  await assert.rejects(prepare(tool,src,dest),/同名/)
  await assert.rejects(execute(job),/同名/)
})
test('local recipes combine filters, grouping, naming, stats and read-only file lists',async t=>{
  const {src,dest}=setup(t)
  const filtered={...folder,extensions:['pdf','docx'],groupBy:'month',prefix:'备份_'}
  const job=await prepare(build(filtered),src,dest)
  assert.equal(job.files.length,1)
  assert.match(job.files[0].out,/^\d{4}-\d{2}[/\\]甲[/\\]备份_报告.PDF$/)
  await execute(job)
  assert.equal(fs.readFileSync(path.join(job.to,job.files[0].out),'utf8'),'test')
  const report=await prepare(build({...folder,operation:'stats'}),src)
  assert.match(report.text,/2 个文件 · 7 字节/)
  const list=await prepare(build({...folder,operation:'list',recursive:false}),src)
  assert.match(list.text,/note.txt/)
  assert.doesNotMatch(list.text,/PDF/)
})
test('reject links and changed sources after preview, even for a single input',async t=>{
  const {src,dest,base,f}=setup(t)
  const job=await prepare(build({...folder,source:'file'}),f,dest)
  fs.appendFileSync(f,'changed')
  await assert.rejects(execute(job),/变化/)
  assert.equal(fs.existsSync(job.to),false)
  fs.symlinkSync(base,path.join(src,'link'),process.platform==='win32'?'junction':'dir')
  await assert.rejects(prepare(build(folder),src,dest),/链接/)
})
