const {test}=require('node:test'),assert=require('node:assert/strict')
const {AppLauncher,tools}=require('../lib/app-launcher.cjs')
const {Desktop}=require('../lib/desktop.cjs')
const {desktopIntent,simpleIntent,systemApps}=require('../ui/intent.js')
const {decode}=require('../lib/intent-router.cjs')
const route=require('../ui/route-task.js')
const rows=[
  {name:'Studio',target:'F:\\工具\\Studio.exe',id:'vendor.studio'},
  {name:'Studio',target:'G:\\编辑\\Studio.exe',id:'other.studio'},
  {name:'Store',target:'',id:'Vendor.Reader_abcdefghijklm!App'},
  {name:'Uninstall Foo',target:'G:\\unins.exe',id:'uninst'},
  {name:'Not executable',target:'G:\\file.cmd',id:'fake'},
  {name:'Share',target:'\\\\share\\test.exe',id:'remote'},
  {name:'Command line',target:'F:\\test.exe -x',id:'arg'}
]
test('app catalogue uses registered targets, caches results and never launches while filtering',async()=>{
  let scans=0,now=0
  const starts=[]
  const apps=new AppLauncher({},{runner:async()=>{scans++;return {stdout:JSON.stringify(rows)}},now:()=>now,start:async(...args)=>starts.push(args)})
  const desktop=new Desktop({apps}),plan=desktopIntent('打开应用 Studio')
  assert.equal((await desktop.run(plan,true)).status,'preview')
  assert.equal(scans,0)
  const choices=await desktop.run(plan,false)
  assert.deepEqual(choices.items.map(i=>i.path).sort(),rows.slice(0,2).map(x=>x.target))
  await assert.rejects(desktop.select(choices,[0,1],false),/一个应用/)
  assert.equal((await apps.find({name:''})).length,3)
  assert.equal(scans,1)
  assert.equal(starts.length,0)
  const store=await desktop.run(desktopIntent('打开应用 Store'),false)
  await assert.rejects(desktop.select(choices,[0],false),/过期/)
  await desktop.select(store,[0],false)
  assert.deepEqual(starts[0][1],['shell:AppsFolder\\Vendor.Reader_abcdefghijklm!App'])
  await assert.rejects(desktop.select(store,[0],false),/过期/)
  now+=65000
  await apps.find({name:'other'})
  assert.equal(scans,2)
})
test('system shortcuts are named and fixed. Legacy chat requests cannot start apps',async()=>{
  const launched=[]
  const apps=new AppLauncher({openPath:async p=>{launched.push(p);return ''},openExternal:async p=>launched.push(p)})
  assert.deepEqual(Object.keys(tools).sort(),Object.keys(systemApps).sort())
  for(const [id,[label]] of Object.entries(systemApps)){
    assert.deepEqual(simpleIntent('打开'+label),{kind:'apps',ids:[id]})
  }
  assert.equal((await apps.find(desktopIntent('打开系统工具'))).length,Object.keys(tools).length)
  await apps.open('devices')
  await apps.open('sound')
  assert.match(launched[0],/devmgmt\.msc$/)
  assert.equal(launched[1],'ms-settings:sound')
  for(const input of ['打开应用 OBS','打开剪映','打开设备管理器','打开系统工具']){
    for(const model of [true,false])assert.equal(route.plan(input,model).route,'desktop')
  }
  for(const text of ['打开微信群聊 读书会','打开 QQ 群聊 课程群','定位微信群 产品群']){
    for(const model of [true,false])assert.equal(route.plan(text,model).route,'clarify')
    assert.equal(decode('{"kind":"apps","names":["微信"]}',text).route,'clarify')
  }
  await assert.rejects(apps.open('C:\\foo.exe'))
  assert.equal(desktopIntent('打开应用 C:\\bad.exe').kind,'clarify')
})