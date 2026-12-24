'use strict'
const fs=require('node:fs'),path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const sql='SELECT v.id, v.visit_time/1000-11644473600000 AS ts,u.title,u.url FROM visits v JOIN urls u ON v.url=u.id ORDER BY v.visit_time DESC'
const settings='PRAGMA temp_store=MEMORY; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF;'
const busy='浏览器正在写入历史，未更新记录。请稍后重新同步。'
const unavailable='无法读取被占用的历史库。请完全退出浏览器后重试同步。'
const maximum=256*1024*1024 // Fallback only. Normal read-only queries have no file size cap.
function retry(){throw Object.assign(Error(busy),{code:'HISTORY_BUSY'})}
function checkSidecars(file){
  // A WAL must be read through SQLite, never from the main file alone.
  for(const suffix of ['-wal','-shm']){
    try{fs.lstatSync(file+suffix);retry()}catch(e){if(e.code!=='ENOENT')throw e}
  }
  let fd
  try{
    fd=fs.openSync(file+'-journal','r')
    const st=fs.fstatSync(fd)
    if(!st.isFile())retry()
    if(st.size===0)return
    // A pending transaction can already have a journal body. Its magic and
    // page count remain zero until SQLite is ready to write database pages.
    const header=Buffer.alloc(12)
    if(fs.readSync(fd,header)!==header.length||header.some(b=>b!==0))retry()
  }catch(e){if(e.code!=='ENOENT')throw e}
  finally{if(fd!==undefined)fs.closeSync(fd)}
}
function stableImage(file,read){
  checkSidecars(file)
  const fd=fs.openSync(file,'r')
  let image,block
  try{
    const st=fs.fstatSync(fd)
    if(!st.isFile()||st.size<512)retry()
    if(st.size>maximum)throw Error('历史库超过 256 MB，请完全退出浏览器后重试同步。')
    // SQLite recommends 20 padding bytes for an untrusted serialized database.
    image=Buffer.alloc(st.size+20)
    if(fs.readSync(fd,image,0,st.size,0)!==st.size)retry()
    if(image.toString('latin1',0,16)!=='SQLite format 3\0'||image[18]!==1||image[19]!==1)retry()
    checkSidecars(file)
    block=Buffer.alloc(Math.min(st.size,1024*1024))
    for(let pos=0;pos<st.size;pos+=block.length){
      const n=Math.min(st.size-pos,block.length)
      if(fs.readSync(fd,block,0,n,pos)!==n||!block.subarray(0,n).equals(image.subarray(pos,pos+n)))retry()
    }
    const after=fs.statSync(file)
    if(after.ino!==st.ino||after.dev!==st.dev||after.size!==st.size||after.mtimeMs!==st.mtimeMs)retry()
    checkSidecars(file)
    return read(image,st.size)
  }finally{
    block?.fill(0)
    image?.fill(0)
    fs.closeSync(fd)
  }
}
function windowsReader(){
  const dll=require('koffi').load(path.join(process.env.SystemRoot,'System32','winsqlite3.dll'))
  const open=dll.func('int sqlite3_open_v2(const char *, _Out_ void **, int, void *)')
  const close=dll.func('int sqlite3_close(void *)')
  const deserialize=dll.func('int sqlite3_deserialize(void *, const char *, void *, int64, int64, uint32)')
  const exec=dll.func('int sqlite3_exec(void *, const char *, void *, void *, void *)')
  const limit=dll.func('int sqlite3_limit(void *, int, int)')
  const prepare=dll.func('int sqlite3_prepare_v2(void *, const char *, int, _Out_ void **, void *)')
  const step=dll.func('int sqlite3_step(void *)')
  const finish=dll.func('int sqlite3_finalize(void *)')
  const text=dll.func('const char *sqlite3_column_text(void *, int)')
  const number=dll.func('int64 sqlite3_column_int64(void *, int)')
  function query(db,statement,row){
    const out=[null]
    if(prepare(db,statement,-1,out,null)!==0)throw Error(unavailable)
    try{
      let rc
      while((rc=step(out[0]))===100)row(out[0])
      if(rc!==101)retry()
    }finally{finish(out[0])}
  }
  return (buffer,size,emit)=>{
    const out=[null]
    try{
      // The caller owns the buffer through close. No disk file or writable page.
      if(open(':memory:',out,6,null)!==0)throw Error(unavailable)
      const db=out[0]
      if(deserialize(db,'main',buffer,size,size,4)!==0)throw Error(unavailable)
      limit(db,0,1024*1024)
      if(exec(db,settings,null,null,null)!==0)throw Error(unavailable)
      let ok=false
      query(db,'PRAGMA quick_check(1)',stmt=>{
        if(text(stmt,0)!=='ok')retry()
        ok=true
      })
      if(!ok)retry()
      query(db,sql,stmt=>emit({id:Number(number(stmt,0)),ts:Number(number(stmt,1)),title:text(stmt,2),url:text(stmt,3)}))
    }finally{if(out[0])close(out[0])}
  }
}
let reader
function lockedHistory(file,emit){
  if(process.platform!=='win32')throw Error(unavailable)
  try{reader??=windowsReader()}catch{throw Error(unavailable)}
  for(let attempt=0;attempt<3;attempt++){
    let emitted=false
    try{return stableImage(file,(buffer,size)=>reader(buffer,size,row=>{emitted=true;emit(row)}))}
    catch(e){
      if(emitted||!['HISTORY_BUSY','EBUSY'].includes(e.code)||attempt===2)throw e
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,100*(attempt+1))
    }
  }
}
function readHistory(file,emit){
  let db,emitted=false
  try{
    db=new DatabaseSync(file,{readOnly:true})
    db.exec(settings+' PRAGMA busy_timeout=300')
    for(const row of db.prepare(sql).iterate()){emitted=true;emit(row)}
    return
  }catch(e){
    if(emitted)throw e
    const code=e.errcode&255
    if(code===14){
      if(!fs.existsSync(file))throw Error('找不到浏览器历史文件，请检查默认配置路径。')
      throw Error('无法打开浏览器历史文件，请检查读取权限。')
    }
    if(code!==5&&code!==6)throw e
  }finally{db?.close()}
  try{return lockedHistory(file,emit)}
  catch(e){
    if(e.code==='ENOENT')throw Error('找不到浏览器历史文件，请检查默认配置路径。')
    if(e.code==='EPERM'||e.code==='EACCES')throw Error('没有权限读取浏览器历史，请检查文件权限。')
    if(e.code==='EBUSY')throw Error(unavailable)
    throw e
  }
}
function history(file,emit){
  if(emit)return readHistory(file,emit)
  const rows=[]
  readHistory(file,row=>rows.push(row))
  return rows
}
module.exports={history}
