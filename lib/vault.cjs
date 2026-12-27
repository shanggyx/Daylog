'use strict'
const {DatabaseSync}=require('node:sqlite')
const {seal,open,subkey,append,chunks,diskSize}=require('./crypto.cjs')
const {createHash,randomUUID}=require('node:crypto')
const path=require('node:path'),fs=require('node:fs')
const schema={
  config:'k TEXT PRIMARY KEY,v TEXT',
  omitted:'id TEXT PRIMARY KEY',
  events:'id TEXT PRIMARY KEY,source TEXT,name TEXT,ts INTEGER,title TEXT,detail TEXT',
  attachments:'id TEXT PRIMARY KEY,event TEXT,name TEXT,mime TEXT,size INTEGER',
  outbox:'id TEXT PRIMARY KEY,thread TEXT,entry TEXT',
  chat_unread:'id TEXT PRIMARY KEY,num INTEGER',
  chat_state:'id TEXT PRIMARY KEY,draft TEXT,pinned INTEGER',
  turn_sent:'num INTEGER PRIMARY KEY,sentAt INTEGER',
  turn_state:'num INTEGER PRIMARY KEY,family TEXT,excluded INTEGER,elapsed INTEGER,first INTEGER',
  threads:'id TEXT PRIMARY KEY,title TEXT,updated INTEGER,provider TEXT',
  turns:'thread TEXT,question TEXT,answer TEXT,created INTEGER',
  turn_meta:'num INTEGER PRIMARY KEY,provider TEXT,event TEXT,label TEXT',
  delegation:'id TEXT PRIMARY KEY,status TEXT,payload TEXT',
  task_pref:'k TEXT PRIMARY KEY,v TEXT',
  app_mentions:'app TEXT,ts INTEGER'
}
const tasks=['delegation','task_pref','app_mentions']
const workspace=Object.keys(schema).filter(t=>!tasks.includes(t))
const columns=t=>schema[t].split(',').map(s=>s.split(' ')[0])
const tables=db=>db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name)
const legacy=(root,id)=>path.join(root,id==='owner'?'daylog.sqlite':'workspace-'+id+'.sqlite')
function vaultPath(root,name){
  if(!/^vault-[a-f0-9-]{36}\.sqlite$/.test(name))throw Error('无效的账户库')
  return path.join(root,name)
}
// Persistent SQLite stores ciphertext only. TEMP tables and their indices never leave RAM.
// The main process owns task tables. The worker owns the rest, including model config.
function connect(file,master,role='worker',indexed=false){
  if(!master)return new DatabaseSync(file)
  const key=subkey(master,'rows')
  const db=new DatabaseSync(file,{readOnly:false})
  try{
    db.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY; PRAGMA recursive_triggers=ON; PRAGMA synchronous=FULL;')
    if(role==='create'){
      db.exec(`BEGIN IMMEDIATE;
        CREATE TABLE blocks(bucket TEXT,rid INTEGER,body BLOB NOT NULL,PRIMARY KEY(bucket,rid));
        CREATE TABLE inventory(id TEXT PRIMARY KEY,size INTEGER,video INTEGER);
        CREATE TABLE marker(value BLOB NOT NULL)`)
      db.prepare('INSERT INTO marker VALUES(?)').run(seal(key,'Daylog','check'))
      db.exec('COMMIT')
    }
    if(open(key,db.prepare('SELECT value FROM marker').get().value,'check').toString()!=='Daylog')throw Error('账户库校验失败')
    db.function('pack_row',(table,num,value)=>seal(key,value,table+'/'+num))
    const load=db.prepare('SELECT rid,body FROM blocks WHERE bucket=? ORDER BY rid')
    const unpack=(t,r)=>JSON.parse(open(key,r.body,t+'/'+r.rid))
    db.readSetting=(k,fallback)=>{
      for(const row of load.all('config')){
        const [name,value]=unpack('config',row)
        if(name===k)return JSON.parse(value)
      }
      return fallback
    }
    for(const t of role==='tasks'?tasks:role==='worker'?workspace:Object.keys(schema)){
      db.exec(`CREATE TEMP TABLE ${t}(${schema[t]})`)
      const names=columns(t)
      const insert=db.prepare(`INSERT INTO ${t}(rowid,${names}) VALUES(?,${names.map(()=>'?')})`)
      const lazy=indexed&&role==='worker'&&t==='events'
      if(lazy)require('./event-index.cjs').eventIndex(db,key,insert,unpack)
      else for(const row of load.iterate(t))insert.run(row.rid,...unpack(t,row))
      for(const op of ['INSERT','UPDATE','DELETE']){
        const remove=op!=='INSERT',put=op!=='DELETE',files=t==='attachments'
        // Outer ON CONFLICT policies can override INSERT OR REPLACE inside a trigger.
        const erase=`DELETE FROM blocks WHERE bucket='${t}' AND rid=old.rowid;`+(files?'DELETE FROM inventory WHERE id=old.id;':'')
        const write=`INSERT INTO blocks VALUES('${t}',new.rowid,pack_row('${t}',new.rowid,json_array(${names.map(n=>'new.'+n)})));`+
          (files?"INSERT INTO inventory VALUES(new.id,new.size,new.mime LIKE 'video/%');":'')
        const trigger=`CREATE TEMP TRIGGER seal_${t}_${op} AFTER ${op} ON temp.${t} BEGIN ${remove?erase:''} ${put?write:''} END`
        db.exec(trigger)
        if(lazy&&op==='INSERT')db.sealEventInsert=trigger
      }
    }
    if(role!=='tasks')db.exec('CREATE INDEX temp.time_idx ON events(ts DESC);CREATE INDEX temp.attachment_event ON attachments(event);CREATE INDEX temp.by_thread ON turns(thread)')
    else db.exec('CREATE INDEX temp.app_mentions_ts ON app_mentions(ts)')
    return db
  }catch(e){db.close();throw e}
}
function convertFile(source,dest,key,{id,size}){
  if(!/^[a-f0-9-]{36}$/.test(id)||!Number.isSafeInteger(size)||size<1)throw Error('附件元数据异常')
  const src=path.join(source+'.media',id),file=path.join(dest+'.media',id)
  if(!fs.lstatSync(source+'.media').isDirectory()||!fs.lstatSync(src).isFile()||fs.statSync(src).size!==size)throw Error('原附件缺失或大小不符，已保留旧库')
  fs.mkdirSync(dest+'.media',{recursive:true})
  fs.writeFileSync(file,'',{flag:'wx'})
  const fd=fs.openSync(src,'r'),item={id,size,written:0},hash=createHash('sha256')
  try{
    while(item.written<size){
      const b=Buffer.alloc(Math.min(2**20,size-item.written))
      if(fs.readSync(fd,b)!==b.length)throw Error('附件读取失败')
      hash.update(b);append(file,key,item,b);item.written+=b.length
    }
  }finally{fs.closeSync(fd)}
  const out=fs.openSync(file,'r+')
  try{fs.fsyncSync(out)}finally{fs.closeSync(out)}
  const verify=createHash('sha256')
  for(const b of chunks(file,key,id,size))verify.update(b)
  if(!hash.digest().equals(verify.digest()))throw Error('加密附件回读失败')
}
const {Worker,workerData,parentPort}=require('node:worker_threads')
function migrate(root,id,master){
  return new Promise((resolve,reject)=>{
    const job=new Worker(__filename,{workerData:{migrateVault:true,root,id,master}})
    job.once('message',result=>result.error?reject(Error(result.error)):resolve(result.name))
    job.once('error',reject)
    job.once('exit',()=>reject(Error('迁移中止，请重新登录')))
  })
}
function stage(root,id,master){
  const name='vault-'+randomUUID()+'.sqlite',file=vaultPath(root,name),src=legacy(root,id)
  const old=fs.existsSync(src)?new DatabaseSync(src,{readOnly:true}):null
  const db=connect(file,master,'create')
  try{
    db.exec('BEGIN IMMEDIATE')
    const rowKey=subkey(master,'rows')
    for(const t of old?tables(old):[]){
      if(['accounts','vaults','fingerprints','reopen','manual_login','update_handoff'].includes(t)||t.startsWith('sqlite_'))continue
      if(!Object.hasOwn(schema,t))throw Error('旧库含未识别的表，已停止迁移')
      const names=columns(t),insert=db.prepare(`INSERT INTO ${t}(rowid,${names}) VALUES(?,${names.map(()=>'?')})`)
      const read=old.prepare(`SELECT rowid AS rid,${names} FROM ${t} ORDER BY rowid`)
      for(const row of read.iterate()){
        if(t==='attachments')convertFile(src,file,subkey(master,'media'),row)
        insert.run(row.rid,...names.map(n=>row[n]))
      }
      const check=db.prepare('SELECT rid,body FROM blocks WHERE bucket=? ORDER BY rid').iterate(t)
      for(const row of read.iterate()){
        const data=check.next().value
        if(data?.rid!==row.rid||!require('node:util').isDeepStrictEqual(JSON.parse(open(rowKey,data.body,t+'/'+row.rid)),names.map(n=>row[n])))throw Error('旧数据校验失败')
      }
    }
    db.exec('COMMIT')
    if(db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('账户库损坏')
    return name
  }catch(e){
    db.close()
    fs.rmSync(file,{force:true})
    fs.rmSync(file+'.media',{recursive:true,force:true})
    throw e
  }finally{old?.close();if(db.isOpen)db.close()}
}
// Only after the key envelope and new file are durable. Idempotent on restart.
function retire(root,id,index){
  const file=legacy(root,id)
  if(!fs.existsSync(file))return
  const old=id==='owner'?index:new DatabaseSync(file)
  try{
    const list=tables(old).filter(t=>Object.hasOwn(schema,t))
    if(!list.length&&!old.prepare('PRAGMA freelist_count').get().freelist_count)return
    old.exec('PRAGMA secure_delete=ON; BEGIN IMMEDIATE')
    try{
      if(list.includes('attachments')){
        for(const {id:uid} of old.prepare('SELECT id FROM attachments').all()){
          if(/^[a-f0-9-]{36}$/.test(uid))fs.rmSync(path.join(file+'.media',uid),{force:true})
        }
      }
      for(const name of list)old.exec('DROP TABLE '+name)
      old.exec('COMMIT')
    }catch(e){old.exec('ROLLBACK');throw e}
    old.exec('VACUUM;PRAGMA wal_checkpoint(TRUNCATE)')
  }finally{if(old!==index)old.close()}
}
if(workerData?.migrateVault&&require.main===module){
  try{parentPort.postMessage({name:stage(workerData.root,workerData.id,workerData.master)})}
  catch(e){parentPort.postMessage({error:e.message})}
}
module.exports={connect,vaultPath,migrate,retire}
