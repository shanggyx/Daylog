'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {Store,range}=require('../lib/core.cjs')
const {Chats}=require('../lib/chats.cjs')
const {intent,lookup,enrich}=require('../lib/assistant.cjs')
const {desktopIntent,simpleIntent,localDocument}=require('../ui/intent.js')

test('Automatic references skip translated text, fiction, templates and opt-outs',t=>{
  const db=new Store(':memory:')
  t.after(()=>db.db.close())
  db.put('note','随手记',[{key:'test',title:'private_test_note',ts:Date.now(),detail:'not for translation'}])
  const sync=()=>assert.fail('No background sync')
  for(const q of ['翻译“我今天做了什么”','假设今天我做了三件事，请编个故事','把“今天的工作”翻译成英文','translate “my work last week”','请写一个今天的工作总结模板','不要引用日记，总结今天的工作']){
    const messages=[{role:'user',content:q}]
    const ref=lookup(db,q,'auto',sync)
    assert.equal(ref,null,q)
    enrich(messages,ref)
    assert.deepEqual(messages,[{role:'user',content:q}])
  }
  assert.match(lookup(db,'总结今天的工作','auto',sync).text,/private_test_note/)
  assert.equal(lookup(db,'总结今天的工作','off',sync),null)
})

test('Seven-day window includes its anchor and excludes day eight, even across New Year',t=>{
  const db=new Store(':memory:')
  t.after(()=>db.db.close())
  db.put('note','随手记',Array.from({length:8},(_,i)=>({key:i,title:'SAMPLE_'+i,detail:'sample',ts:+new Date(2026,0,3-i,0,0)})))
  for(const q of ['最近7天的工作总结','总结过去七天的工作','最近 7 天工作总结','last 7 days of my work']){
    const r=lookup(db,'2026-01-03 '+q,'auto',()=>assert.fail('No background sync'))
    assert.match(r.label,/7 条/)
    for(let i=0;i<7;i++)assert.ok(r.text.includes('SAMPLE_'+i))
    assert.ok(!r.text.includes('SAMPLE_7'))
  }
  const quarter=intent('2026-01-03 上季度工作总结')
  const {first,last}=range(quarter.date,quarter.unit,0,0,undefined,quarter.custom)
  assert.equal(first,'2025-10-01')
  assert.equal(last,'2025-12-31')
  assert.equal(intent('my work last month').unit,'month')
  assert.equal(intent('my work this year').unit,'year')
})

test('Long historical questions and answers both retain valid Unicode within budget',t=>{
  const store=new Store(':memory:')
  t.after(()=>store.db.close())
  const chats=new Chats(store,null),provider=JSON.stringify(['local','http://localhost','sample'])
  const id=chats.commit({provider,question:'🫠'.repeat(5500),answer:'🙂'.repeat(15000)})
  for(let n=1;n<=18;n++){
    const args={id,question:'Q'.repeat(n),provider},messages=chats.context(args),preview=chats.context(args,true)
    assert.ok(messages.every(m=>m.content.isWellFormed()))
    assert.ok(preview.truncated&&preview.used<=preview.budget)
    assert.equal(messages.reduce((sum,m)=>sum+m.content.length,0),preview.used)
  }
})

test('File conjunctions preserve quotes and reject follow-up operations',()=>{
  for(const parse of [simpleIntent,desktopIntent]){
    assert.deepEqual(parse('open A.pdf and B.pdf').names,['A.pdf','B.pdf'])
    assert.deepEqual(parse('open A.pdf and "B and C.pdf"').names,['A.pdf','B and C.pdf'])
    assert.deepEqual(parse('open "A.pdf and B.pdf"').names,['A.pdf and B.pdf'])
    assert.deepEqual(parse('open Brand and Sales.pdf').names,['Brand and Sales.pdf'])
    assert.equal(parse('open A.pdf and read it').kind,'clarify')
    assert.equal(parse('不要打开计算器').kind,'clarify')
    assert.equal(parse('选择几个文件').kind,'pick')
    assert.equal(parse('打开思路'),null)
    assert.deepEqual(parse('launch Notepad').ids,['notepad'])
    assert.deepEqual(parse('请帮忙启动一下浏览器 Chrome').ids,['chrome'])
  }
  assert.equal(localDocument('open A.pdf and read it'),false)
})
