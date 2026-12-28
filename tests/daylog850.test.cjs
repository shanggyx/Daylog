'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {ModelService}=require('../lib/model.cjs')
const {identity}=require('../lib/assistant.cjs')
const {Approvals}=require('../lib/copy-approvals.cjs')

function fixture(t,{personal,reference,mode='cloud'}={}){
  const cfg={mode,model:'demo',base:mode==='cloud'?'https://example.invalid/v1':'http://localhost:9999',secret:'AAAA'}
  const cards=[],sent=[],saved=[],approvals=new Approvals()
  t.mock.method(globalThis,'fetch',async(url,opts)=>{
    sent.push(JSON.parse(opts.body))
    return Response.json({choices:[{message:{content:'完成'}}]})
  })
  const service=new ModelService(async(action,arg)=>{
    if(action==='modelGet')return cfg
    if(action==='lookup')return reference
    if(action==='chatContext')return [
      ...(personal?[{role:'system',content:'个人参考资料 '+personal}]:[]),
      {role:'user',content:arg.question}]
    if(action==='chatCommit'){saved.push(arg);return arg.id}
    throw Error(action)
  },{decryptString:()=>'mock-secret'},()=>{},(message,detail,{signal,token,cloud})=>
    approvals.request({signal,token,generation:7},key=>cards.push({key,token,cloud})))
  const send=(id,inputs=[])=>service.run('chatSend',{id,token:id+'-token',question:'请帮我分析',target:'auto',
    provider:identity(cfg),inputs,ids:inputs.map((_,i)=>id+i)})
  const decide=(card,approved)=>approvals.answer({...card,approved},7)
  return {service,cards,sent,saved,send,decide}
}
const ready=()=>new Promise(resolve=>setImmediate(resolve))
const input={text:'附件 会议记录.txt\n仅测试',images:['data:image/jpeg;base64,AAAA']}

test('cloud approval gates each send, even with parallel threads and a late decision',async t=>{
  const {service,cards,sent,saved,send,decide}=fixture(t)
  const a=send('A',[input]),b=send('B',[input])
  await ready()
  assert.equal(cards.length,2)
  assert.equal(sent.length,0)
  assert.match(cards[0].cloud.scope,/1 个附件.*1 张图片.*不含原始音频/)
  assert.doesNotMatch(JSON.stringify(cards),/mock-secret|仅测试|base64/)
  assert.throws(()=>decide({...cards[0],token:cards[1].token},true),/失效/)
  decide(cards[1],false)
  await assert.rejects(b,/已取消发送/)
  assert.equal(sent.length,0)
  decide(cards[0],true)
  assert.equal(await a,'A')
  assert.equal(sent.length,1)
  assert.match(JSON.stringify(sent),/仅测试/)
  assert.equal(saved.length,1)
  assert.throws(()=>decide(cards[0],true),/失效/)
  const retry=send('A',[input])
  await ready()
  assert.notEqual(cards[2].key,cards[0].key)
  await service.run('cancelModel',{token:'A-token'})
  await assert.rejects(retry,/已停止生成/)
  assert.throws(()=>decide(cards[2],true),/失效/)
  assert.equal(sent.length,1)
})
test('cloud reference and personal data also require approval without attachments',async t=>{
  for(const data of [{personal:'测试偏好'},{reference:{label:'历史记录',text:'测试引用'}}]){
    const {cards,sent,send,decide}=fixture(t,data)
    const run=send('A')
    await ready()
    assert.match(cards[0].cloud.excerpt,/测试/)
    assert.match(cards[0].cloud.scope,/历史记录|个人参考资料/)
    assert.doesNotMatch(cards[0].cloud.scope,/0 个附件/)
    decide(cards[0],false)
    await assert.rejects(run,/已取消发送/)
    assert.equal(sent.length,0)
  }
})
test('plain questions and local attachment analysis do not prompt unnecessarily',async t=>{
  for(const mode of ['cloud','local']){
    const {cards,sent,send}=fixture(t,{mode})
    await send('C',mode==='local'?[input]:[])
    assert.equal(cards.length,0)
    assert.equal(sent.length,1)
  }
})
