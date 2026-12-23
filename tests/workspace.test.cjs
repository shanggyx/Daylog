const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {randomUUID}=require('node:crypto')
const {Store}=require('../lib/core.cjs')
const {Accounts}=require('../lib/accounts.cjs')
const {Media,location}=require('../lib/media.cjs')
const {quotas,limits,copyWorkspace,rootFor,publish}=require('../lib/storage.cjs')
const {Chats}=require('../lib/chats.cjs')
const {streamReply}=require('../lib/stream.cjs')
function tmp(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-workspace-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}
const video=Buffer.from('000000206674797069736f6d','hex')
test('global quota includes other accounts, mixed files, incomplete transfers and release on failure',t=>{
  const dir=tmp(t),file=path.join(dir,'daylog.sqlite')
  const a=new Store(file),b=new Store(path.join(dir,'workspace-'+randomUUID()+'.sqlite'))
  try{
    const media=new Media(a,file)
    const add=(mime,size)=>b.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run(randomUUID(),'event','fixture',mime,size)
    add('application/octet-stream',quotas.files-26)
    add('image/png',14)
    add('video/webm',quotas.videos-12)
    const f=media.begin({name:'plan.txt',size:12}),v=media.begin({name:'clip.mp4',size:12,head:video})
    assert.deepEqual(media.usage().used,{files:32*1024**3,videos:64*1024**3})
    assert.throws(()=>media.begin({name:'doc',size:1}),/32 GB/)
    assert.throws(()=>media.begin({name:'movie',size:12,head:video}),/64 GB/)
    assert.throws(()=>media.append({id:f,chunk:video}),/类别/)
    assert.ok(!fs.existsSync(location(file,f)))
    assert.equal(media.usage().used.files,quotas.files-12)
    media.abort([v])
    assert.equal(media.usage().used.videos,quotas.videos-12)
  }finally{a.db.close();b.db.close()}
})
test('1 GiB video is persisted in chunks, limits inclusive with one byte over rejected',t=>{
  const file=path.join(tmp(t),'daylog.sqlite'),s=new Store(file),media=new Media(s,file)
  try{
    assert.throws(()=>media.begin({name:'x.bin',size:500*1024**2+1}),/500 MB/)
    assert.throws(()=>media.begin({name:'x.mp4',size:1024**3+1,head:video}),/1 GB/)
    const id=media.begin({size:1024**3,name:'video.mp4',head:video})
    const chunk=Buffer.alloc(2*1024**2)
    video.copy(chunk)
    for(let i=0;i<512;i++)media.append({id,chunk})
    const note=media.save('video','',[id])
    assert.equal(fs.statSync(location(file,id)).size,limits.videos)
    assert.equal(media.usage().used.videos,1024**3)
    media.erase(note)
    assert.equal(media.usage().used.videos,0)
  }finally{s.db.close()}
})
test('migration includes WAL, ordinary files, secondary workspace, validates pointer and keeps backup',async t=>{
  const dir=tmp(t),file=path.join(dir,'daylog.sqlite'),s=new Store(file),media=new Media(s,file)
  const other='workspace-'+randomUUID()+'.sqlite',second=new Store(path.join(dir,other))
  try{
    const chunk=Buffer.from('text content'),id=media.begin({name:'计划.md',size:chunk.length,head:chunk})
    media.append({id,chunk})
    media.save('document','',[id])
    second.note('secondary workspace','')
    await assert.rejects(copyWorkspace(dir,file+'.media'),/附件目录/)
    await assert.rejects(copyWorkspace(dir,dir,undefined,()=>{throw Error('publish failed')}),/publish failed/)
    assert.ok(!fs.readdirSync(dir).some(name=>name.startsWith('Daylog-')))
    const target=await copyWorkspace(dir,dir)
    assert.equal(rootFor(dir),dir)
    publish(dir,target)
    assert.equal(rootFor(dir),target.root)
    assert.deepEqual(fs.readFileSync(location(path.join(target.root,'daylog.sqlite'),id)),chunk)
    assert.deepEqual(fs.readFileSync(location(file,id)),chunk)
    const migrated=new Store(path.join(target.root,other))
    try{assert.equal(migrated.query({all:true}).rows[0].title,'secondary workspace')}finally{migrated.db.close()}
    fs.truncateSync(location(file,id),0)
    await assert.rejects(copyWorkspace(dir,dir),/大小异常/)
    assert.equal(rootFor(dir),target.root)
    fs.writeFileSync(path.join(target.root,'.daylog-id'),'bad')
    assert.throws(()=>rootFor(dir),/不可用/)
  }finally{s.db.close();second.db.close()}
})
test('rename and password update require current password, preserve workspace, invalidate stale requests',async t=>{
  const a=new Accounts(tmp(t))
  const act=(action,arg)=>a.dispatch(action,arg,a.generation,null,async()=>{})
  try{
    const original={name:'demo',password:'Test%Sailor46'}
    await act('register',original)
    const file=a.file(),generation=a.generation
    const args={name:'renamed',password:original.password,newPassword:'New Sample!829'}
    await assert.rejects(act('updateProfile',{...args,password:'invalid pass'}),/不正确/)
    assert.equal(a.status().name,original.name)
    await act('updateProfile',args)
    await assert.rejects(a.dispatch('query',{},generation),/变化/)
    assert.equal(a.file(),file)
    await act('logout')
    await assert.rejects(act('login',{...original,name:args.name}),/不正确/)
    assert.ok((await act('login',{name:args.name,password:args.newPassword})).owner)
    await act('register',{name:'another',password:'Nectar Pass#83'})
    assert.ok(!a.status().owner)
    await assert.rejects(act('updateProfile',{...args,password:'Nectar Pass#83'}),/已使用/)
  }finally{a.db.close()}
})
test('chat context isolates accounts and providers, keeps recent 10 turns, deletes messages',()=>{
  const a=new Store(':memory:'),b=new Store(':memory:')
  try{
    const chats=new Chats(a),other=new Chats(b)
    let id=''
    for(let n=0;n<12;n++)id=chats.commit({id,question:'question '+n,answer:'reply '+n,provider:'A'})
    assert.equal(other.list().length,0)
    const args={id,question:'next',provider:'A'}
    assert.throws(()=>chats.context({...args,provider:'B'}),/新建对话/)
    const messages=chats.context(args)
    assert.equal(messages.length,21)
    assert.equal(messages[0].content,'question 2')
    chats.rename({id,title:'updated'})
    assert.equal(chats.list()[0].title,'updated')
    chats.remove(id)
    assert.deepEqual(chats.read(id),[])
    assert.throws(()=>chats.context(args))
  }finally{a.db.close();b.db.close()}
})
test('stream ignores partial trailing events after finish, strips thinking and rejects broken replies',async t=>{
  const data=(content,finish_reason=null)=>'data: '+JSON.stringify({choices:[{delta:{content},finish_reason}]})+'\n'
  let body=data('<thi')+data('nk>hidden</think>中文')+data('完成','stop')+'data: [DO'
  const out=[]
  t.mock.method(globalThis,'fetch',async()=>new Response(body,{headers:{'content-type':'text/event-stream'}}))
  const run=()=>streamReply('test',{},'model',[],undefined,part=>out.push(part))
  assert.equal(await run(),'中文完成')
  assert.equal(out.join(''),'中文完成')
  body=data('ok','stop')+'data: {"usage":'
  assert.equal(await run(),'ok')
  body=data('broken')
  await assert.rejects(run(),/中断/)
})


test('cancel while loading configuration prevents any outbound message',async()=>{
  const {ModelService}=require('../lib/model.cjs')
  const actions=[]
  const svc=new ModelService(async action=>{actions.push(action);return {mode:'local'}})
  const pending=svc.run('chatSend',{question:'cancel me'})
  await svc.run('cancelModel')
  await assert.rejects(pending,/已停止生成/)
  assert.deepEqual(actions,['modelGet'])
})
