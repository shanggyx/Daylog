'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {Desktop,desktopIntent}=require('../lib/desktop.cjs')
const {localDocument}=require('../ui/intent.js')
const {enrich,identity}=require('../lib/assistant.cjs')
const {ModelService,publicConfig,configure}=require('../lib/model.cjs')

test('icon includes the same sunrise at Windows shell sizes',async()=>{
  const file=fs.readFileSync('ui/daylog.ico')
  assert.deepEqual(file,await (await import('png-to-ico')).default('ui/icon.png'))
  const widths=require('resedit').Data.IconFile.from(file).icons.map(i=>i.width||256)
  assert.ok([16,32,48,256].every(w=>widths.includes(w)))
})
test('connected document lookup precedes broad scan, respects explicit scope and disambiguates duplicates',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-lookup-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const [a,b]=['a','b'].map(k=>{const dir=path.join(root,k);fs.mkdirSync(dir);return dir})
  const name='ai-native-handbook.pdf',opened=[]
  const d=new Desktop({connected:async()=>[a,b],roots:()=>{throw Error('unexpected broad search')},open:file=>{opened.push(file)}})
  const ask=()=>d.run(desktopIntent('帮我打开 '+name),false)
  fs.writeFileSync(path.join(a,name),'')
  assert.equal((await ask()).status,'done')
  fs.writeFileSync(path.join(b,name),'')
  assert.equal((await ask()).status,'choose')
  d.scope=b
  assert.equal((await ask()).status,'done')
  assert.deepEqual(opened,[path.join(a,name),path.join(b,name)])
})
test('chat routes standalone local documents, not requests to change or analyze them',()=>{
  for(const q of ['打开 ai-native-handbook.pdf','帮我打开 会议纪要.docx','查找清单.xlsx'])assert.equal(localDocument(q),true,q)
  for(const q of ['不要打开 abc.pdf','打开 abc.pdf 然后删除','打开并分析 abc.pdf','分析图片.png','打开 setup.exe','打开 https://example.com'])assert.ok(!localDocument(q),q)
})
test('nine attachments share a limited excerpt budget, invalid WAV and a tenth attachment fail',async()=>{
  const {intervals}=await import('../ui/sound.mjs')
  assert.deepEqual(intervals(0,240),[[0,60],[90,150],[180,240]])
  assert.deepEqual(intervals(4,15,20),[[4,15]])
  const ranges=intervals(2,202,20)
  assert.ok(Math.abs(ranges.reduce((n,[a,b])=>n+b-a,0)-20)<0.0001)
  const item={text:'reference',images:[]}
  const messages=[{content:'q'}]
  enrich(messages,null,Array(9).fill(item))
  assert.equal(messages.at(-1).content.split('reference').length,10)
  assert.throws(()=>enrich(messages,null,Array(10).fill(item)),/9 个/)
  assert.throws(()=>enrich(messages,null,[{...item,audio:'UklGRg=='}]),/音频/)
})
test('an unapproved model cannot receive sound even if queued by a previously enabled model',async t=>{
  const cfg={mode:'cloud',base:'https://example.invalid/v1',model:'audio-test',secret:'AAAA'}
  assert.equal(publicConfig(cfg).audio,false)
  assert.equal(publicConfig(configure({...cfg,audio:true},cfg,{})).audio,true)
  let posts=0
  t.mock.method(globalThis,'fetch',async()=>{posts++;throw Error('unexpected')})
  const svc=new ModelService(async a=>a==='modelGet'?cfg:a==='chatContext'?[{role:'user',content:'q'}]:null,{decryptString:()=>''})
  await assert.rejects(svc.run('chatSend',{provider:identity(cfg),question:'q',target:'off',inputs:[{text:'private',audio:'test',images:[]}],ids:['one']}),/未开启音频/)
  assert.equal(posts,0)
})

test('saved audio-only WebM and MP4 containers stay audio when dequeued',()=>{
  const {mediaType}=require('../lib/media.cjs')
  assert.equal(mediaType(Buffer.from('0000ftypisom'),'talk.m4a'),'audio/mp4')
  assert.equal(mediaType(Buffer.from('0000ftypmp42'),'talk.M4A'),'audio/mp4')
  const webm=Buffer.from('1a45dfa37765626d','hex')
  assert.equal(mediaType(webm,'talk.weba'),'audio/webm')
  assert.equal(mediaType(webm,'clip.webm'),'video/webm')
  assert.equal(mediaType(Buffer.from('0000ftypisom'),'clip.mp4'),'video/mp4')
})

test('shell repair ignores customized icons, other installations and shortcuts without the Daylog identity',t=>{
  const {brandShortcuts,appId}=require('../lib/branding.cjs')
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-icon-'))
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  const exe=path.join(tmp,'Daylog.exe'),icon=path.join(tmp,'Daylog.ico')
  const file=path.join(tmp,'拾光 Daylog.lnk')
  fs.writeFileSync(icon,'')
  fs.writeFileSync(file,'')
  let writes=0
  for(const extra of [{args:'custom'},{icon:'custom.ico'},{target:'other.exe'},{appUserModelId:'other'},{}]){
    brandShortcuts({readShortcutLink:()=>({target:exe,appUserModelId:appId,...extra}),writeShortcutLink:(f,mode,details)=>{
      writes++
      assert.equal(f,file)
      assert.equal(mode,'update')
      assert.deepEqual(details,{icon,iconIndex:0})
    }},[tmp],exe)
  }
  assert.equal(writes,1)
})
