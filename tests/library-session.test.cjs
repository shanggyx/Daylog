'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const {library}=require('../lib/library.cjs')
test('a new search, cancel and account change revoke file handles even with a warm worker', async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-warm-library-'))
  let session=1
  const reader=library({
    active:s=>s===session,defaults:()=>[dir],blocked:()=>[],
    request:async op=>{assert.ok(['libraryLocations','libraryMedia'].includes(op));return []}
  })
  t.after(()=>{reader.clear();fs.rmSync(dir,{recursive:true,force:true})})
  const name='toolkit.txt',file=path.join(dir,name)
  const search=async()=>{const {items}=await reader.handle('librarySearch',{name},session);assert.equal(items.length,1);return items[0].id}
  const open=(id,s=session)=>reader.handle('libraryRead',{id,query:'toolkit'},s)
  fs.writeFileSync(file,'toolkit 第一版')
  const first=await search()
  assert.match(JSON.stringify(await open(first)),/第一版/)
  const second=await search()
  assert.notEqual(first,second)
  await assert.rejects(open(first),/最新/)
  await reader.handle('libraryCancel',{},session)
  await assert.rejects(open(second),/最新/)
  fs.writeFileSync(file,'toolkit 第二版内容')
  const third=await search()
  assert.match(JSON.stringify(await open(third)),/第二版内容/)
  session++
  await assert.rejects(open(third,session-1),/登录/)
  await assert.rejects(open(third),/最新/)
  const fourth=await search()
  assert.match(JSON.stringify(await open(fourth)),/第二版内容/)
  reader.clear()
  await assert.rejects(open(fourth),/最新/)
})
