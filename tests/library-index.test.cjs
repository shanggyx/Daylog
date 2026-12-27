'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {readable,list,read}=require('../lib/library-index.cjs')

function fixture(t){
  // Windows normally puts TEMP inside hidden AppData, outside Daylog's allowed roots.
  const temp=fs.realpathSync.native(os.tmpdir())
  const base=process.platform==='win32'&&/\\appdata\\/i.test(temp)?__dirname:temp
  const root=fs.mkdtempSync(path.join(base,'daylog-index-'))
  t.after(()=>fs.rmSync(root,{force:true,recursive:true}))
  const file=(name,text='文档')=>{
    const p=path.join(root,name)
    fs.mkdirSync(path.dirname(p),{recursive:true})
    fs.writeFileSync(p,text)
    return p
  }
  return {root,file,find:args=>list({roots:[root],...args})}
}

test('accept only text names, skip hidden, sensitive, device and path names',()=>{
  for(const ext of 'TXT md markdown csv tsv json jsonl ini log yaml yml rst'.split(' '))assert.equal(readable('工具资料.'+ext),true,ext)
  for(const name of [null,{},'toolkit.bin','../toolkit.txt','x\\a.txt','x:a.txt','a.txt.','nul.txt','.env.txt','passwords.txt','备份密码.txt','private-key.json','token.log','id_rsa.txt','Credentials.json','desktop.ini','cookies.json'])
    assert.equal(readable(name),false,String(name))
})

test('filename wins over query, supports stems, exact then partial, bounded direct names',t=>{
  const {find,file,root}=fixture(t)
  const a=file('Toolkit.TXT'),b=file('my-toolkit.txt'),c=file('data/toolkit.txt')
  file('data/other.txt')
  const plain=find({name:'TOOLkit',query:'无关内容'})
  assert.deepEqual(plain.items.map(x=>x.path),[a,b])
  assert.equal(plain.scanned,2)
  assert.equal(find({name:'.txt'}).items.length,2)
  assert.equal(find({name:'Toolkit.TXT'}).items[0].path,a)
  assert.equal(find({deep:true,name:'toolkit'}).items.length,3)
  assert.deepEqual(find({roots:[a,root,a],name:'toolkit'}).items.map(x=>x.path),[a,b])
  assert.deepEqual(find({roots:[c]}).items.map(x=>x.path),[c])
  assert.deepEqual(find({name:'../data/toolkit.txt'}).items,[])
  assert.deepEqual(find({name:'.env'}).items,[])
})

test('explicit basename lookup remains available if directory enumeration fails',t=>{
  const {find,file}=fixture(t)
  const p=file('toolkit.txt')
  t.mock.method(fs,'opendirSync',()=>{throw Error('directory cannot be enumerated')})
  assert.equal(find({name:'toolkit'}).items[0].path,p)
  assert.equal(find({name:'toolkit.txt'}).items[0].path,p)
  assert.equal(find({name:'toolkit'}).limited,true)
})

test('Windows hidden files stay excluded even with an exact name',{skip:process.platform!=='win32'},t=>{
  const {find,file}=fixture(t)
  const p=file('hidden.txt')
  const attr=require('koffi').load('kernel32.dll').func('int __stdcall SetFileAttributesW(str16,uint32_t)')
  assert.ok(attr(p,2))
  assert.deepEqual(find({name:'hidden.txt'}).items,[])
  assert.deepEqual(find({roots:[p]}).items,[])
  assert.deepEqual(find({query:'文档'}).items,[])
})

test('content lookup ranks relevant files and returns only metadata, including for GB18030',t=>{
  const {find,file}=fixture(t)
  const target=file('工具.md','视频转码用 FFmpeg\nFFmpeg 能合并视频')
  file('笔记.txt','FFmpeg')
  file('无关.ini','浏览器书签')
  file('损坏.txt',Buffer.from('FFmpeg\0'))
  const gb=file('工具箱.txt',Buffer.from([0xd6,0xd0,0xce,0xc4]))
  const results=find({query:'请问怎么用 FFmpeg 视频转码？'})
  assert.equal(results.scanned,5)
  assert.deepEqual(results.items.map(x=>x.name),['工具.md','笔记.txt'])
  const first=results.items[0]
  assert.equal(first.path,target)
  assert.equal(first.hits,2)
  assert.ok(first.score>results.items[1].score)
  assert.ok(!JSON.stringify(results).includes('合并视频'))
  assert.equal(read(JSON.parse(JSON.stringify(first))),'视频转码用 FFmpeg\nFFmpeg 能合并视频')
  const hit=find({query:'中文'}).items[0]
  assert.equal(hit.path,gb)
  assert.equal(read(hit),'中文')
  assert.deepEqual(find({query:'全文'}).items,[])
  assert.throws(()=>read(find({name:'损坏.txt'}).items[0]),/二进制/)
})

test('scope excludes links, system folders, sensitive folders, hidden paths and blocked prefixes',t=>{
  const {find,file,root}=fixture(t)
  const safe=file('docs2/test.txt'),blocked=path.join(root,'docs')
  file('docs/test.txt');file('.hidden/toolkit.txt');file('Windows/system.ini')
  file('secrets/notes.txt');file('node_modules/package.json')
  const hard=file('hard.txt')
  fs.linkSync(hard,path.join(root,'alias.txt'))
  const junction=path.join(root,'redirect')
  fs.symlinkSync(blocked,junction,process.platform==='win32'?'junction':'dir')
  const results=find({deep:true,blocked:[blocked]})
  assert.deepEqual(results.items.map(x=>x.path),[safe])
  assert.deepEqual(find({roots:[path.join(junction,'test.txt')]}).items,[])
  assert.deepEqual(find({roots:[junction],name:'test.txt'}).items,[])
  assert.deepEqual(find({roots:[blocked],blocked:[blocked],name:'test.txt'}).items,[])
  assert.deepEqual(find({roots:[path.join(root,'docs2')+path.sep+'..'+path.sep+'docs']}).items,[])
  assert.throws(()=>read(results.items[0],[safe]),/已变动/)
  assert.throws(()=>read(results.items[0],[root]),/已变动/)
})

test('recheck mtime, size and file ID when opening a result, limit 5 MiB',t=>{
  const {find,file}=fixture(t)
  const p=file('工具.txt','first')
  fs.truncateSync(file('huge.txt'),5*1024*1024+1)
  const {items}=find()
  assert.equal(items.length,1)
  const [item]=items
  for(const key of ['mtimeMs','size','ino'])assert.throws(()=>read({...item,[key]:item[key]+1}),/已变动/)
  fs.writeFileSync(p,'second')
  assert.throws(()=>read(item),/已变动/)
  fs.unlinkSync(p)
  assert.throws(()=>read(item),/已变动/)
})

test('caps on result count, content count, bytes and recursion are reported',t=>{
  const {find,file,root}=fixture(t)
  for(let i=0;i<151;i++)file('doc-'+i+'.txt','转码')
  const all=find()
  assert.equal(all.items.length,150)
  assert.equal(all.limited,true)
  const searched=find({query:'转码'})
  assert.equal(searched.scanned,80)
  assert.equal(searched.items.length,80)
  assert.equal(searched.limited,true)
  const files=[]
  for(let i=0;i<5;i++){
    const p=file('wide/n'+i+'.txt')
    fs.truncateSync(p,4*1024*1024)
    files.push(p)
  }
  const bytes=find({roots:files,query:'转码'})
  assert.equal(bytes.scanned,4)
  assert.equal(bytes.limited,true)
  file('depth/1/2/3/4/5/6/7/doc.txt')
  const deep=find({roots:[path.join(root,'depth')],deep:true})
  assert.equal(deep.limited,true)
  assert.deepEqual(deep.items,[])
})
