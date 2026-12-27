'use strict'
const {seal,open}=require('./crypto.cjs')

// A page directory holds encrypted source counts only. Invalidate in the same
// transaction as the ciphertext, including writes by older versions of Daylog.
function eventIndex(db,key,insert,unpack){
  db.exec('CREATE TABLE IF NOT EXISTS event_directory(page INTEGER PRIMARY KEY,body BLOB NOT NULL)')
  for(const op of ['INSERT','DELETE','UPDATE']){
    const rows=op==='INSERT'?['new']:op==='DELETE'?['old']:['old','new']
    db.exec('CREATE TRIGGER IF NOT EXISTS event_directory_'+op+' AFTER '+op+' ON blocks BEGIN '+
      rows.map(row=>"DELETE FROM event_directory WHERE "+row+".bucket='events' AND page=("+row+".rid >> 10);").join('')+' END')
  }
  const pages=db.prepare("SELECT rid >> 10 AS page,count(*) AS n FROM blocks WHERE bucket='events' GROUP BY page ORDER BY page").all()
  const read=db.prepare("SELECT rid,body FROM blocks WHERE bucket='events' AND rid BETWEEN ? AND ? ORDER BY rid")
  const saved=db.prepare('SELECT body FROM event_directory WHERE page=?')
  const remember=db.prepare('INSERT OR REPLACE INTO event_directory VALUES (?,?)')
  const pending=new Map(),missing=[]
  const aad=page=>'events/directory/v1/'+page
  const save=(page,counts)=>remember.run(page,seal(key,JSON.stringify([...counts]),aad(page)))
  function restore(page){
    const counts=new Map()
    for(const row of read.iterate(page*1024,page*1024+1023)){
      const entry=unpack('events',row)
      insert.run(row.rid,...entry)
      counts.set(entry[1],(counts.get(entry[1])||0)+1)
    }
    return counts
  }
  for(const {page,n} of pages){
    const row=saved.get(page)
    let counts
    if(row)try{
      const map=new Map(JSON.parse(open(key,row.body,aad(page))))
      if([...map.values()].reduce((a,b)=>a+b,0)===n)counts=map
    }catch{/* A corrupt hint can always be rebuilt from authenticated rows. */}
    // Load notes and the high-water page so implicit rowids cannot collide.
    if(!counts)missing.push([page,restore(page)])
    else if(counts.has('note')||page===pages.at(-1).page)restore(page)
    else pending.set(page,counts)
  }
  if(missing.length){
    db.exec('BEGIN IMMEDIATE')
    try{
      for(const [page,counts] of missing)save(page,counts)
      db.exec('COMMIT')
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  db.pendingEvents=pending
  // A large first import already has all newly appended rows in memory.
  // Build its hints before committing, avoiding a second decryption next login.
  db.indexAppendedEvents=last=>{
    const end=db.prepare('SELECT max(rowid) AS last FROM events').get().last
    if(end-last<1024)return
    const group=db.prepare('SELECT source,count(*) AS n FROM events WHERE rowid BETWEEN ? AND ? GROUP BY source')
    for(let page=Math.floor((last+1)/1024);page<=Math.floor(end/1024);page++){
      save(page,group.all(page*1024,page*1024+1023).map(r=>[r.source,r.n]))
    }
  }
  // Restore only matching pages. Yield between commits so read-only viewport
  // requests can run while a large source is still hidden.
  function loadPage(page){
    db.exec('BEGIN')
    try{
      // Do not re-seal rows that already exist on disk. Restore the TEMP
      // trigger before yielding. Rollback also restores it on any failure.
      db.exec('DROP TRIGGER temp.seal_events_INSERT')
      restore(page)
      db.exec(db.sealEventInsert)
      db.exec('COMMIT')
      pending.delete(page)
    }catch(e){db.exec('ROLLBACK');throw e}
  }
  db.loadEvents=async source=>{
    let until=performance.now()+12
    for(const [page,counts] of pending){
      if(source&&!counts.has(source))continue
      loadPage(page)
      if(performance.now()>=until){
        await new Promise(resolve=>setImmediate(resolve))
        until=performance.now()+12
      }
    }
  }
}
module.exports={eventIndex}
