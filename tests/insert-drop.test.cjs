'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')
const {File}=require('node:buffer')

const id='fdfedcba-0246-4680-aaab-cdef01234567'
const link='daylog://chat/'+id
const uri=text=>({getData:type=>type==='text/uri-list'?text:''})
const leaf=file=>({name:file.name,isFile:true,file:resolve=>resolve(file)})
function directory(name,...batches){
  return {name,isDirectory:true,createReader(){return {readEntries(ok){ok(batches.shift()||[])}}}}
}
function environment(){
  const input=Object.assign(new EventTarget(),{
    value:'前待替换后',selectionStart:1,selectionEnd:4,dataset:{thread:id},maxLength:12000,focus(){},
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end},
    setRangeText(s,a,b){this.value=this.value.slice(0,a)+s+this.value.slice(b);this.setSelectionRange(a+s.length,a+s.length)},
    key(key){this.dispatchEvent(Object.assign(new Event('keydown'),{key,ctrlKey:true}))}
  })
  const notices=[],document=new EventTarget()
  const ctx=vm.createContext({
    setTimeout,clearTimeout,setInterval(){},Event,InputEvent:Event,performance,URL,TextDecoder,document,
    threadId:id,view:'chat',sessionInfo:{generation:1},state:{},workspace:{threads:[{id}]},
    moving:false,switching:false,composerBusy:()=>false,modal:{open:false},
    notify:s=>notices.push(s),$:selector=>selector==='#chatInput'?input:null
  })
  for(const name of ['extras','analysis','chat-undo','companion','insert-drop']){
    const src=fs.readFileSync(path.join(__dirname,'../ui',name+'.js'),'utf8')
    vm.runInContext(src,ctx,{filename:name+'.js'})
  }
  ctx.installChatUndo(input,id)
  return {ctx,input,notices,...vm.runInContext('({chatDrop,attached,validChatFile})',ctx)}
}

test('URL and active-account thread references replace the selection as one undoable edit',async()=>{
  const {chatDrop,input}=environment()
  const text='# bookmark\r\nhttps://example.invalid/测试?q=1\r\n'+link+'\r\n'+link+'\n'
  await chatDrop.consume(uri(text))
  assert.equal(input.value,'前 https://example.invalid/测试?q=1\n'+link+' 后')
  input.key('z')
  assert.equal(input.value,'前待替换后')
  assert.equal(input.selectionStart,1)
  assert.equal(input.selectionEnd,4)
  input.key('y')
  assert.ok(input.value.includes(link))
  const saved=input.value
  for(const data of ['file:///C:/x','javascript:alert(1)','https://a:b@example.invalid','data:text/html,hi','https://ex.invalid\nnext line',link.replace('fdf','aaa')]){
    await assert.rejects(chatDrop.consume(uri(data)))
    assert.equal(input.value,saved)
  }
  input.maxLength=3
  await assert.rejects(chatDrop.consume(uri('https://example.invalid')),/上限/)
  assert.equal(input.value,saved)
})

test('dragging a thread exports a local reference without its title or messages',()=>{
  const {ctx}=environment()
  const data=new Map()
  const transfer={setData:(type,value)=>data.set(type,value)}
  ctx.document.closest=()=>({dataset:{val:id}})
  ctx.document.dispatchEvent(Object.assign(new Event('dragstart'),{dataTransfer:transfer}))
  assert.equal(transfer.effectAllowed,'copyMove')
  assert.equal(data.get('text/uri-list'),link)
  assert.equal(data.get('text/plain'),link)
})

test('direct drops preserve native files, independent deletion, undo, media choices and limits',async()=>{
  const {ctx,input,chatDrop,attached,validChatFile,notices}=environment()
  const files=['toolkit.txt','a.jpg','b.bin','c.zip','d.wav','e.mp4'].map(name=>new File(['sample'],name))
  await chatDrop.consume({files})
  assert.deepEqual(Array.from(attached()),files)
  assert.equal(ctx.soundChoice(files[4]),'text')
  assert.equal(ctx.soundChoice(files[5]),'')
  ctx.setAttachments(attached().slice(1))
  assert.equal(attached().length,5)
  input.key('z')
  assert.equal(attached()[0],files[0])
  input.key('z')
  assert.equal(attached().length,0)
  input.key('y')
  assert.equal(attached()[2],files[2])
  assert.equal(validChatFile({size:0,name:'empty'}),false)
  assert.equal(validChatFile({size:500*1024**2,name:'a.dat'}),true)
  assert.equal(validChatFile({size:500*1024**2+1,name:'a.dat'}),false)
  assert.equal(validChatFile({size:1024**3,name:'v.mp4'}),true)
  assert.equal(validChatFile({size:1024**3+1,name:'v.mov'}),false)
  await chatDrop.consume({files:files.slice(0,3)})
  await chatDrop.consume({files:[files[0]]})
  assert.equal(attached().length,9)
  assert.match(notices.at(-1),/9/)
})

test('directory reader drains multiple batches, retains duplicate basenames and skips hidden, empty or unreadable entries',async()=>{
  const {chatDrop}=environment()
  const a=new File(['1'],'one.txt'),b=new File(['2'],'one.txt')
  const root=directory('docs',[leaf(a),leaf(new File(['x'],'.env')),leaf(new File([],'empty'))],
    [directory('sub',[leaf(b)]),directory('node_modules',[leaf(a)]),{name:'locked',isFile:true,file(ok,bad){bad(Error('denied'))}}])
  const item={kind:'file',webkitGetAsEntry:()=>root}
  const handles=chatDrop.capture({items:[item]})
  item.webkitGetAsEntry=()=>null
  const result=await chatDrop.scan(handles,()=>true)
  assert.deepEqual(Array.from(result.rows,x=>x.path),['docs/one.txt','docs/sub/one.txt'])
  assert.equal(result.rows[1].file,b)
  assert.match(result.summary(),/跳过 4 项/)
})

test('both scan depth and total entry limits are explicit',async()=>{
  const {chatDrop}=environment()
  const file=new File(['test'],'small.txt')
  let root=leaf(file)
  for(let i=0;i<9;i++)root=directory(String(i),[root])
  const deep=await chatDrop.scan([{entry:root}],()=>true)
  assert.equal(deep.rows.length,0)
  assert.match(deep.summary(),/8 层/)
  const many=await chatDrop.scan(Array(520).fill({file}),()=>true)
  assert.equal(many.rows.length,512)
  assert.match(many.summary(),/512/)
})

test('switching accounts, opening a modal or moving to a different thread cancels pending reads',async()=>{
  for(const change of [ctx=>ctx.sessionInfo.generation++,ctx=>ctx.modal.open=true,ctx=>ctx.threadId='other',ctx=>ctx.sessionInfo.locked=true]){
    const {ctx,chatDrop,attached,notices}=environment()
    let finish
    const dir={name:'folder',isDirectory:true,createReader:()=>({readEntries:ok=>{finish=ok}})}
    const pending=chatDrop.consume({items:[{kind:'file',webkitGetAsEntry:()=>dir}]})
    change(ctx)
    finish([leaf(new File(['secret'],'private.txt'))])
    await pending
    assert.equal(attached(id).length,0)
    assert.equal(notices.length,0)
    if(ctx.sessionInfo.generation!==1)continue // A fresh drop into the new account is valid.
    await chatDrop.consume({files:[new File(['secret'],'private.txt')]})
    assert.equal(attached().length,0)
  }
})

test('opaque attachments only provide metadata, while UTF-16 and normal text remain readable',async()=>{
  const {ctx}=environment()
  for(const file of [new File(['secret'],'program.bin'),new File(['secret\0'],'unknown'),new File(['secret\u0002'],'program.dat')]){
    const result=await ctx.extract(file,{files:[file]})
    assert.equal(result.toolFile,false)
    assert.ok(result.text.includes(file.name))
    assert.ok(result.text.includes(file.size+' 字节'))
    assert.ok(!result.text.includes('secret'))
    assert.equal(result.images.length,0)
  }
  for(const text of ['中文',Buffer.from('\ufeff中文','utf16le'),Buffer.from('\ufeff中文','utf16le').swap16()]){
    const file=new File([text],'toolkit.txt')
    assert.match((await ctx.extract(file,{files:[file]})).text,/中文/)
  }
})
