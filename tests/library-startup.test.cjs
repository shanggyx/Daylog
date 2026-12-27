'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs'),os=require('node:os')
const Module=require('node:module')

test('a slow Windows attribute binding cannot consume the first toolkit lookup', {skip:process.platform!=='win32'},t=>{
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'daylog-first-tool-'))
  t.after(()=>fs.rmSync(folder,{recursive:true,force:true}))
  fs.writeFileSync(path.join(folder,'toolkit.txt'),'工具箱检索')
  let waited=false
  const load=Module._load
  // Delay the first load only. Query real Windows attributes and read the real file.
  t.mock.method(Module,'_load',function(id,...args){
    if(id==='koffi'&&!waited){
      waited=true
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,2350)
    }
    return load.call(this,id,...args)
  })
  const index=require('../lib/library-index.cjs')
  const options={roots:[folder],name:'toolkit.txt'}
  const {items}=index.list(options)
  assert(waited)
  assert.equal(items.length,1)
  assert.equal(index.read(items[0]),'工具箱检索')
  assert.equal(index.list({...options,blocked:[folder]}).items.length,0)
  assert.equal(index.list({...options,name:'../toolkit.txt'}).items.length,0)
})