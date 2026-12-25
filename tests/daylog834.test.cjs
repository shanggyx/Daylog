'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {report,range,Store}=require('../lib/core.cjs')
const rules=require('../lib/offline.cjs')
const {ModelService,prompt}=require('../lib/model.cjs')
const {identity,changeModel}=require('../lib/assistant.cjs')
const period=range('2026-03-11','week')
const rows=['folder:1','chrome','chrome','note','note','chrome'].map((source,i)=>({
  source,id:'id'+i,title:['文件','文档','资料','😀例子','{来源}','新闻'][i],name:source,ts:period.start+100000-i
}))
const custom={...rules.defaults,summaryTemplate:'{日期} · {记录数} 条 / {来源数} 个来源 {重点}',
  sourceOrder:'priority',itemTemplate:'{来源}({条数}) {标题}',titleLength:1,maxSources:1,titlesPerSource:1,dailyHighlights:1}
test('offline rules shape overview, daily recap and Markdown without changing evidence or cloud prompt',()=>{
  const before=report(rows,period,'week')
  const after=report(rows,period,'week',custom)
  assert.equal(before.sources[0].id,'chrome')
  assert.equal(after.summary,after.date+' · 6 条 / 3 个来源 note(2) 😀…。')
  assert.deepEqual(after.daily[0].highlights,['😀例子'])
  assert.equal(after.sources[0].titles.length,1)
  assert.match(after.markdown,/6 条 \/ 3 个来源 note/)
  assert.equal(before.signature,after.signature)
  assert.deepEqual(prompt(before),prompt(after))
  const recent=report(rows,period,'week',{...custom,sourceOrder:'recent',dailyHighlights:0})
  assert.equal(recent.sources[0].id,'folder:1')
  assert.equal(recent.daily.length,0)
  assert.ok(!recent.markdown.includes('每日回顾'))
  assert.equal(report([],period,'week',{...custom,emptyText:'暂时没有'}).summary,'暂时没有')
  assert.equal(report(rows.slice(4,5),period,'week',{...custom,titleLength:20}).summary.endsWith('{来源}。'),true)
})
test('rejected templates, fields, ranges and invalid model JSON cannot be stored as rules',()=>{
  for(const v of [{maxSources:99},{titleLength:0},{sourceOrder:'sql'},{dailyHighlights:-1},{priority:{note:1}},
    {version:2},{apiKey:'no'},{itemTemplate:'{日期}'},{summaryTemplate:'{正文}'},{emptyText:''},{summaryTemplate:'{{时段}}'}]){
    assert.throws(()=>rules.parse(JSON.stringify({...custom,...v})))
  }
  assert.throws(()=>rules.parse('null'))
  assert.throws(()=>rules.parse('{'))
  assert.throws(()=>rules.suggestion('{"reason":"不支持"}'),/不支持/)
  assert.throws(()=>rules.suggestion('{"maxSources":3}'))
  assert.deepEqual(rules.suggestion('```json\n'+JSON.stringify(custom)+'\n```'),custom)
})
test('offline settings survive profile changes and invalid writes rollback atomically',t=>{
  const store=new Store(':memory:')
  t.after(()=>store.db.close())
  const local={mode:'local',model:'test',base:'http://localhost:1234/v1'}
  store.put('note','笔记',[{title:'有效记录',key:'abc',ts:period.start+100}])
  changeModel(store,'modelSet',local)
  assert.throws(()=>changeModel(store,'modelSet',{mode:'rules',rulesText:'{}'}))
  assert.deepEqual(store.get('model'),local)
  changeModel(store,'modelSet',{mode:'rules',rulesText:JSON.stringify(custom)})
  assert.deepEqual(store.get('model'),{mode:'rules'})
  changeModel(store,'profileSelect',identity(local))
  assert.deepEqual(store.get('offlineRules'),custom)
  assert.match(store.query({date:'2026-03-11',unit:'week'}).report.summary,/笔记\(1\)/)
  store.set('sources',{note:{enabled:true,summarize:false}})
  assert.equal(store.query({date:'2026-03-11',unit:'week'}).report.count,0)
})
test('assistant can use a saved model from offline mode without reading activity or switching models',async t=>{
  const profile={mode:'cloud',base:'https://example.invalid/v1',model:'demo',secret:'eA=='}
  let approve=false,n=0
  const service=new ModelService(async action=>{
    if(action==='modelGet')return {mode:'rules'}
    assert.equal(action,'profileList')
    return [profile]
  },{decryptString:()=> 'test-secret'},undefined,async(_,detail)=>{
    assert.ok(detail.includes('优先笔记'))
    return approve
  })
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    n++
    assert.equal(url,profile.base+'/chat/completions')
    assert.ok(!opts.body.includes('test-secret')&&!opts.body.includes('PRIVATE'))
    assert.deepEqual(JSON.parse(JSON.parse(opts.body).messages[1].content),{request:'优先笔记',rules:rules.defaults})
    return Response.json({choices:[{message:{content:JSON.stringify(custom)}}]})
  })
  const arg={provider:identity(profile),text:JSON.stringify(rules.defaults),goal:'优先笔记',history:'PRIVATE'}
  await assert.rejects(service.run('rulesSuggest',{...arg,provider:'unregistered'}))
  assert.equal(await service.run('rulesSuggest',arg),null)
  assert.equal(n,0)
  approve=true
  assert.deepEqual(await service.run('rulesSuggest',arg),custom)
  assert.equal(n,1)
})
