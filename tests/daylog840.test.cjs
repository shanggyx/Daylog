'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {appId,launchId}=require('../lib/branding.cjs')
const {library}=require('../lib/library.cjs')
const ask=require('../ui/library-intent.js')
test('portable, development, installed and smoke taskbar identities cannot group together',()=>{
  const portable=launchId(false,false,true)
  assert.equal(portable,appId+'.portable')
  assert.equal(new Set([portable,launchId(false,false,false),launchId(true,false,true),launchId(false,true,true)]).size,4)
})
test('an oversized explicit local search never falls through to the chat model',()=>{
  assert.equal(ask('/资料 '+'问'.repeat(509)).tooLong,true)
  assert.equal(ask('/资料 '+'问'.repeat(508)).explicit,true)
  assert.equal(ask('问'.repeat(550)),undefined)
})
test('a reused library worker revalidates the source, survives clean restarts and clears choices',async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'daylog840-'))
  const file=path.join(root,'toolkit.txt')
  fs.writeFileSync(file,'# Notes\nSample one\nSample two')
  const service=library({request:async()=>[],pick:async()=>null,defaults:()=>[root],blocked:()=>[],active:g=>g===17})
  t.after(()=>{service.clear();fs.rmSync(root,{recursive:true,force:true})})
  const dispatch=(act,arg={})=>service.handle('library'+act,arg,17)
  // Use raw bytes here so this test works even under Windows' hidden AppData test folder.
  for(const token of ['one','two','one']){
    const output=await dispatch('Read',{name:'toolkit.txt',bytes:fs.readFileSync(file),query:token})
    assert.equal(output.total,1)
    assert.equal(output.rows[0].line,token==='one'?2:3)
  }
  const search=await dispatch('Search',{name:'toolkit.txt'})
  if(search.items.length){
    const [item]=search.items
    assert.equal((await dispatch('Read',{id:item.id,query:'one'})).total,1)
    fs.writeFileSync(file,'Sample changed')
    await assert.rejects(dispatch('Read',{id:item.id,query:'one'}),/变动/)
    await dispatch('Cancel')
    await assert.rejects(dispatch('Read',{id:item.id}),/重新|最新/)
  }
  await dispatch('Cancel')
  const reloaded=await dispatch('Read',{name:'toolkit.txt',bytes:Buffer.from('Sample now'),query:'now'})
  assert.equal(reloaded.total,1)
  await assert.rejects(service.handle('libraryRead',{},18),/登录/)
})
test('quoted names with spaces route to local lookup without a question mark',()=>{
  for(const input of ['"准入 清单 20.ini" 里 Sable','「准入 清单 20.ini」中 Sable','《准入 清单 20.ini》 Sable']){
    assert.deepEqual(ask(input),{name:'准入 清单 20.ini',query:'Sable',explicit:false})
  }
  assert.equal(ask('打开「准入 清单 20.ini」'),undefined)
})
