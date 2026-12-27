'use strict'
const path=require('node:path'),fs=require('node:fs')
const crypt=require('./crypto.cjs')
const {location}=require('./media.cjs')
const limit=5*1024*1024
const validID=id=>typeof id==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)
const absolute=p=>typeof p==='string'&&!p.includes('\0')&&path.isAbsolute(p)

function save(store,paths){
  if(!Array.isArray(paths)||!paths.every(absolute))throw Error('资料位置必须是绝对路径')
  const values=[...new Set(paths)]
  store.set('libraryLocations',values)
  return values
}
function locations(store){
  const paths=store.get('libraryLocations',[])
  return Array.isArray(paths)?paths.filter(absolute):[]
}

// A fork can share its attachment event with the source thread. Group it once.
// A queued message already has an attachment row, but has no committed turn.
const recent=`
  SELECT a.id,a.name,a.size,s.mtimeMs,s.source FROM attachments a
  JOIN (
    SELECT id AS event,ts AS mtimeMs,'note' AS source FROM events WHERE source='note'
    UNION ALL
    SELECT m.event,max(t.created),'chat' FROM turn_meta m
      JOIN turns t ON t.rowid=m.num JOIN threads h ON h.id=t.thread
      WHERE m.event LIKE 'chat:%' GROUP BY m.event
  ) s ON s.event=a.event
  WHERE a.size BETWEEN 1 AND ?
  ORDER BY s.mtimeMs DESC,a.rowid DESC`
// The encrypted account tables are private to this worker. A new attachment,
// a deletion, or a queue transition increments this connection's change count.
const cache=new WeakMap()
function list(store,media){
  if(!media.key)return []
  const stamp=store.db.prepare('SELECT total_changes() AS n').get().n
  const hit=cache.get(store)
  if(hit?.stamp===stamp)return hit.rows
  const {readable}=require('./library-index.cjs')
  const rows=[]
  for(const row of store.db.prepare(recent).iterate(limit)){
    if(!validID(row.id)||!Number.isSafeInteger(row.size)||typeof row.name!=='string'||!readable(row.name))continue
    rows.push(row)
    if(rows.length===500)break
  }
  cache.set(store,{stamp,rows})
  return rows
}

function bytes(store,media,id){
  // Recheck scope after removals, reordering or an account switch.
  const row=validID(id)&&list(store,media).find(item=>item.id===id)
  if(!row)throw Error('资料附件不可用，请刷新后重试')
  const file=location(media.file,id)
  try{
    const stat=fs.lstatSync(file)
    if(!stat.isFile()||stat.size!==crypt.diskSize(row.size))throw Error()
    const data=new Uint8Array(row.size)
    let offset=0
    for(const chunk of crypt.chunks(file,media.key,id,row.size)){
      data.set(chunk,offset)
      offset+=chunk.length
    }
    if(offset!==data.length)throw Error()
    return data
  }catch{throw Error('无法读取资料附件，请检查文件是否完整')}
}
module.exports={locations,save,list,bytes}
