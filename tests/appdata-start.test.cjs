'use strict'
const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {launchFolders}=require('../lib/windows-paths.cjs')
const {startup}=require('../lib/startup.cjs')
const {initialize}=require('../lib/home.cjs')
const {publish}=require('../lib/storage.cjs')
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'Daylog-paths-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}
const missing={getPath(key){assert.equal(key,'appData');throw Error("Failed to get 'appData' path")}}
test('no roaming AppData does not replace an existing relocated account database',async t=>{
  const root=fixture(t),home=path.join(root,'profile'),store=path.join(root,'redirected')
  fs.mkdirSync(home);fs.mkdirSync(store)
  const key='fixture'
  fs.writeFileSync(path.join(store,'.daylog-id'),key)
  fs.writeFileSync(path.join(store,'daylog.sqlite'),'data')
  publish(home,{root:store,key})
  const before=fs.readFileSync(path.join(home,'daylog-storage.json'))
  const folders=launchFolders(missing,{APPDATA:path.join(root,'absent')},()=>{throw Error('no shell')})
  assert.deepEqual(folders,{programs:undefined,startup:undefined})
  assert.equal(await initialize(home),store)
  assert.deepEqual(fs.readFileSync(path.join(home,'daylog-storage.json')),before)
  assert.equal(fs.existsSync(path.join(home,'daylog.sqlite')),false)
  const auto=startup(folders.startup,{})
  for(const action of ['list','add','remove'])assert.throws(()=>auto[action](),/启动文件夹不可用/)
  fs.renameSync(store,store+'-offline')
  await assert.rejects(initialize(home),/原存储目录/)
  assert.equal(fs.existsSync(path.join(home,'daylog.sqlite')),false)
})
test('redirected shell directories do not require Electron appData',t=>{
  const root=fixture(t),programs=path.join(root,'菜单'),startup=path.join(root,'启动')
  let calls=0
  const app={getPath(){calls++;throw Error()}}
  assert.deepEqual(launchFolders(app,{},id=>id===2?programs:startup),{programs,startup})
  assert.equal(calls,0)
  assert.deepEqual(launchFolders(missing,{},id=>id===7?startup:undefined),{programs:undefined,startup})
})
test('existing absolute roaming fallback is used only for shell folders',t=>{
  const root=fixture(t)
  assert.equal(launchFolders(missing,{APPDATA:root},()=>{}).startup,path.join(root,'Microsoft/Windows/Start Menu/Programs/Startup'))
  assert.equal(launchFolders(missing,{APPDATA:'relative'},()=>{}).startup,undefined)
  assert.equal(launchFolders({getPath:()=>root},{},()=>{}).programs,path.join(root,'Microsoft/Windows/Start Menu/Programs'))
})
