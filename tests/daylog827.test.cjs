const test=require('node:test'),assert=require('node:assert/strict')
const {Store,customRange,range}=require('../lib/core.cjs')
const {navigation}=require('../lib/handoff.cjs')
const {changeModel,profiles}=require('../lib/assistant.cjs')
const {ModelService}=require('../lib/model.cjs')

test('duration supports seven units, clamps month ends, rejects invalid spans',()=>{
  const end=+new Date(2024,2,31,13,43,12)
  for(const [scale,seconds] of [['second',1],['minute',60],['hour',3600]]){
    assert.equal(customRange({end,amount:4,scale}).start,end-4000*seconds)
  }
  for(const [scale,first] of [['day','2024-03-30'],['week','2024-03-24'],['month','2024-02-29']]){
    const p=customRange({end,amount:1,scale})
    assert.equal(p.first,first)
    assert.equal(new Date(p.start).getHours(),13)
  }
  assert.equal(customRange({end:+new Date(2024,1,29,14),amount:1,scale:'year'}).first,'2023-02-28')
  for(const amount of [0,-2,1.5,Number.MAX_SAFE_INTEGER,NaN])assert.throws(()=>customRange({amount,end,scale:'year'}))
  assert.throws(()=>customRange({amount:1,end,scale:'toString'}))
  assert.throws(()=>range('','custom'))
})
test('separate summary and detail survive navigation and malformed windows fall back',()=>{
  const pos={unit:'custom',date:'2026-01-02',custom:{scale:'day',amount:4,end:Date.now()}}
  const detailPeriod={...pos,custom:{...pos.custom,scale:'hour'}}
  const n=navigation({...pos,detailPeriod})
  assert.deepEqual(n.custom,pos.custom)
  assert.deepEqual(n.detailPeriod.custom,detailPeriod.custom)
  assert.equal(navigation({...pos,custom:null}).unit,'day')
})
function fixture(t){
  const db=new Store(':memory:')
  t.after(()=>db.db.close())
  const safe={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()}
  const service=new ModelService(async(action,arg)=>{
    if(action==='modelGet')return db.get('model',{mode:'rules'})
    if(action==='query')return db.query(arg)
    if(action==='profileList')return profiles(db)
    return changeModel(db,action,arg)
  },safe)
  return {db,service}
}
test('exact custom bounds apply to summary, history, export, AI evidence and cache',async t=>{
  const {db,service}=fixture(t)
  const end=+new Date(2026,1,2,20,30,13)
  const query={unit:'custom',custom:{amount:4,scale:'second',end}}
  for(const offset of [-5000,-4000,-1,0]){
    db.db.prepare('INSERT INTO events VALUES(?,?,?,?,?,?)').run(String(offset),'note','随手记',end+offset,'item'+offset,'')
  }
  const r=db.query(query).report
  assert.equal(r.count,2)
  assert.equal(db.query({...query,history:true,included:true}).total,2)
  assert.match(r.markdown,/20:30:09 至 2026-02-02 20:30:13/)
  assert.notEqual(db.query({...query,custom:{...query.custom,end:end-1}}).report.signature,r.signature)
  await service.run('modelSave',{mode:'local',base:'http://localhost:8000/v1',model:'demo'})
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const prompt=JSON.parse(JSON.parse(options.body).messages[1].content)
    assert.equal(prompt.时段,r.date)
    assert.deepEqual(prompt.代表记录.map(a=>a[2]),['item-1','item-4000'])
    return Response.json({choices:[{message:{content:'完成'}}]})
  })
  assert.equal((await service.run('generate',{...query,signature:r.signature})).text,'完成')
})
test('GPT and Gemini use separate keys for discovery and completions without replacing saved models',async t=>{
  const {service}=fixture(t)
  const bases=['https://api.openai.com/v1','https://generativelanguage.googleapis.com/v1beta/openai']
  const models=['gpt-demo','gemini-demo']
  const configs=bases.map((base,i)=>({adding:true,mode:'cloud',base,model:models[i],key:'fixture-'+i}))
  await service.run('modelSave',{...configs[0],base:'https://api.deepseek.com/v1',model:'prior'})
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    const i=bases.findIndex(base=>url.startsWith(base+'/'))
    assert.notEqual(i,-1)
    assert.equal(options.headers.Authorization,'Bearer '+configs[i].key)
    assert.equal(options.redirect,'error')
    if(url===bases[i]+'/models')return Response.json({data:[{id:(i?'models/':'')+models[i]},{id:'embedding-1'},null]})
    assert.equal(url,bases[i]+'/chat/completions')
    assert.equal(JSON.parse(options.body).model,models[i])
    return Response.json({choices:[{message:{content:'OK'}}]})
  })
  for(const cfg of configs){
    assert.deepEqual(await service.run('cloudModels',{...cfg,model:''}),[cfg.model])
    await service.run('modelTest',cfg)
    assert.equal((await service.run('modelSave',cfg)).hasKey,true)
    await assert.rejects(service.run('modelSave',{...cfg,key:'other'}),/已保存/)
    await assert.rejects(service.run('cloudModels',{...cfg,key:''}),/Key/)
    await service.run('modelTest',{...cfg,adding:false,key:''})
  }
  await assert.rejects(service.run('cloudModels',{...configs[0],adding:false,key:''}),/Key/)
  const list=await service.run('profileList')
  assert.deepEqual(list.map(p=>p.model),[models[1],models[0],'prior'])
  assert.ok(list.every(p=>p.hasKey&&!p.secret&&!p.key))
})
