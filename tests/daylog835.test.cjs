'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {discover,locate}=require('../lib/tool-router.cjs')
const {buildRecipe,wantsTool}=require('../lib/tool-builder.cjs')
const {identity}=require('../lib/assistant.cjs')
const wf=require('../lib/workflow.cjs')
const q='帮我把桌面的 path.txt 复制到 AI-Agent 文件夹下'
const single=buildRecipe({name:'项目归档',adapter:'files',source:'file',operation:'copy'})
const tree=buildRecipe({name:'复制目录',adapter:'files',source:'folder',operation:'copy'})
const text={api:1,kind:'tool',adapter:'pipeline',steps:['dedupe','sort'],id:'my-clean',name:'整理名单'}
const flow=wf.build({api:2,kind:'tool',name:'日常备份',inputs:[
  {id:'dst',type:'folder',label:'目标'},{id:'src',type:'file',label:'原件'}
],steps:[{id:'out',op:'file.copy',in:['src','dst'],params:{}}],output:'out'})
function match(s,...list){return discover(s,list,Object.fromEntries(list.map(p=>[p.id,{enabled:true}])))}
test('discover the enabled operation, distinguish file vs folder and decline ties',()=>{
  assert.equal(wantsTool(q),false)
  assert.equal(match(q,single,tree,text).copy.id,single.id)
  assert.equal(match('把下载的 项目文件夹 备份到 桌面',tree,single).copy.id,tree.id)
  assert.equal(discover(q,[single],{[single.id]:{enabled:false}}).ids.length,0)
  assert.equal(match(q,single,flow).copy,undefined)
  assert.deepEqual(match(q,single,flow).ids,[single.id,flow.id])
  assert.deepEqual(match('有哪些用户工具',single,text).ids,[single.id,text.id])
  assert.deepEqual(match('搜索归档工具',single,text).ids,[single.id])
})
test('single text input by name or operations, no accidental file/model invocation',()=>{
  for(const s of ['帮我用整理名单','帮我去重再排序']){
    assert.equal(match(s+'：b\na\nb',single,text).answer,'已运行「整理名单」\n\na\nb')
  }
  for(const s of ['你好','不要'+q,'如何复制文件','怎么用整理名单','解释一下排序算法','请写一个去重函数', '/my-clean test'])assert.equal(match(s,single,text),undefined,s)
  assert.doesNotMatch(match('帮我排序：z\\nz',text).answer,/已运行/)
  assert.equal(match('运行日常备份：'+q,flow).copy,undefined)
  const calc={...text,name:'折后价计算'}
  assert.deepEqual(match('帮我算一下折后价',calc).ids,[calc.id])
})
test('resolve redirected desktop, connected folder, duplicate paths and v2 ports',async t=>{
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-find-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const dirs={desktop:path.join(base,'重定向桌面')},dst=path.join(base,'Study','AI-Agent')
  const src=path.join(dirs.desktop,'path.txt')
  fs.mkdirSync(dirs.desktop)
  fs.mkdirSync(dst,{recursive:true})
  fs.writeFileSync(src,'temporary')
  const {copy}=match(q,flow)
  assert.equal(await locate(copy,dirs,[]),undefined)
  assert.deepEqual(await locate(copy,dirs,[dst,dst]),{src:fs.realpathSync(src),dst:fs.realpathSync(dst)})
  fs.mkdirSync(path.join(dirs.desktop,'AI-Agent'))
  assert.equal(await locate(copy,dirs,[dst]),undefined)
  assert.equal(await locate({...copy,from:'桌面的 ../path.txt'},dirs,[dst]),undefined)
})
for(const [model,base] of [['gemini','https://generativelanguage.googleapis.com/v1beta/openai'],['deepseek','https://api.deepseek.com/v1']]){
  test(model+' cloud chat uses local tool route without credentials, replay or provider call',async()=>{
    const cfg={mode:'cloud',base,model}
    let runs=0,saved
    const service=new (require('../lib/model.cjs').ModelService)(async(action,arg)=>{
      if(action==='modelGet')return cfg
      if(action==='lookup')return {match:match(arg.question,single)}
      if(action==='chatMatch'){saved=arg;return 'thread'}
      throw Error(action)
    })
    const arg={question:q,target:'auto',provider:identity(cfg),runCopy:async copy=>{runs++;assert.equal(copy.id,single.id);return '完成'}}
    assert.equal(await service.run('chatSend',arg),'thread')
    assert.equal(saved.answer,'完成')
    assert.equal(saved.label,'用户工具#'+single.id)
    assert.equal(saved.autoTitle,undefined)
    await service.run('chatSend',{...arg,queueKey:'queued'})
    assert.equal(runs,1)
    assert.match(saved.answer,/选择路径/)
  })
}
