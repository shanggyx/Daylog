'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {plan}=require('../ui/route-task.js')
test('回顾过去的操作不同于现在打开文件或查询内容',()=>{
 for(const s of ['我昨天用过哪些文件？','上周我浏览过哪些文档','昨天我打开过多少个目录','What files did I edit yesterday?','Review my file activity this month.']){
  assert.equal(plan(s).route,'recap',s)
 }
 for(const s of ['打开昨天的汇总文件','删除我昨晚用过的文件','翻译我上周处理过的文档','toolkit.txt 里讲了什么','邮件里写了哪些内容？','我今天用过的文件内容有哪些'])assert.notEqual(plan(s).route,'recap',s)
})
test('歧义指代和暂停不应触发资料检索或执行',()=>{
 for(const s of ['把那个东西改了','终止当前任务','维持原状，中止本次任务','先不要执行','Put that thing in the other folder.','Do that again.'])assert.equal(plan(s).route,'clarify',s)
})
test('对比场景遵守用户指定范围',()=>{
 assert.equal(plan('不要看正文，将图片放进归档文件夹').route,'shelf')
 assert.equal(plan('给我解释下这词是啥意思').route,'api')
 assert.equal(plan('Suggest seven names for an imaginary character').route,'api')
 assert.equal(plan('请修复项目中发生的白屏问题').route,'t3')
})

test('拒绝读取的范围覆盖整句，包括文件名、否定后缀和云端识别选项',()=>{
 const parse=require('../ui/library-intent.js')
 const {lookup}=require('../lib/assistant.cjs')
 const blocked=()=>{throw Error('不允许读取本机记录')}
 const store=new Proxy({}, {get:blocked})
 for(const q of [
  '有啥区别，别翻我的资料。','请只回答概念，不必查询本机文件。',
  'toolkit.txt 里有系统命令吗？先别检索本机资料。','昨天做了什么，不要查我的历史记录。',
  'Explain this without using my local files.',"Don't use my history. What did I do this week?",
  'Tell me what toolkit.txt says, but do not access files.',
  'What is onboarding? No need to check my local notes.',
  '先不要读取我电脑里的日志，总结一下今天的工作。'
 ]){
   assert.equal(parse(q),undefined,q)
   for(const connected of [false,true]){
      const result=plan(q,connected)
      assert(['api','clarify'].includes(result.route),JSON.stringify([q,result]))
   }
   assert.equal(lookup(store,q,'auto',blocked),null,q)
 }
 for(const q of ['能不能查找 toolkit.txt 里的配置','我不知道在哪里查找 toolkit.txt，能帮我吗','我不记得文件名，资料里怎么说的？','不用联网，只查本机资料']){
   assert.equal(parse.boundary(q),null,q)
 }
})

test('回顾日期按当地周一、自然日和明确的范围定位',()=>{
 const {parse}=require('../ui/recap-intent.js')
 const {range}=require('../lib/core.cjs')
 const clock=+new Date(2026,11,30,11,35)
 for(const [q,start,finish] of [['请总结周一到周三我做了什么','2026-12-28','2026-12-30'],['Recap my work Mon thru Wed','2026-12-28','2026-12-30'],['我上周四干了啥','2026-12-24','2026-12-24'],['Review my Tuesday work','2026-12-29','2026-12-29']]){
  const a=parse(q,clock),r=range(a.date,a.unit,0,0,clock,a.custom)
  assert.equal(r.first,start,q)
  assert.equal(r.last,finish,q)
 }
})
