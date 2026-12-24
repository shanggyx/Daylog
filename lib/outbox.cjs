'use strict'
const {chunks}=require('./crypto.cjs')
const {location}=require('./media.cjs')
const valid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value)
class Outbox {
  constructor(store,media){
    this.store=store
    this.db=store.db
    this.media=media
    if(!store.key)this.db.exec('CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY,thread TEXT,entry TEXT)')
  }
  list(){
    return this.db.prepare('SELECT entry FROM outbox ORDER BY rowid').all().map(row=>JSON.parse(row.entry)).sort((a,b)=>a.rank-b.rank)
  }
  get(key){
    const r=this.db.prepare('SELECT entry FROM outbox WHERE id=?').get(key)
    return r&&JSON.parse(r.entry)
  }
  put({key,id,provider,question,target,when,originalTime,rank,ids=[],sounds=[]}){
    if(!valid(key)||!valid(id)||!this.db.prepare('SELECT 1 FROM threads WHERE id=?').get(id)||
       typeof question!=='string'||!question.trim()||question.length>12000||typeof target!=='string'||
       !Number.isSafeInteger(when)||(originalTime!=null&&!Number.isSafeInteger(originalTime))||!Number.isSafeInteger(rank)||!Array.isArray(ids)||ids.length>9||new Set(ids).size!==ids.length||
       !Array.isArray(JSON.parse(provider)))throw Error('待发消息格式无效')
    const existing=this.get(key)
    if(existing&&(existing.id!==id||existing.provider!==provider||ids.length))throw Error('待发消息已变化')
    const files=existing?.files||ids.map(uid=>{
      const file=this.media.pending.get(uid)
      if(!file||file.written!==file.size)throw Error('附件尚未保存')
      return {id:uid,size:file.size,name:file.name,type:file.mime}
    })
    if(!Array.isArray(sounds)||(sounds.length&&sounds.length!==files.length)||sounds.some(m=>!['','text','audio'].includes(m)))throw Error('附件声音选项无效')
    const entry={key,id,provider,question,target,when,originalTime,rank,files,sounds:existing?.sounds||sounds}
    this.store.transaction(()=>{
      if(!existing)for(const f of files)this.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run(f.id,'queue:'+key,f.name,f.type,f.size)
      this.db.prepare('INSERT INTO outbox VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET entry=excluded.entry').run(key,id,JSON.stringify(entry))
    })
    for(const uid of ids)this.media.pending.delete(uid)
    return files
  }
  remove(key){
    const row=this.get(key)
    if(!row)return
    this.store.transaction(()=>{
      this.db.prepare('DELETE FROM attachments WHERE event=?').run('queue:'+key)
      this.db.prepare('DELETE FROM outbox WHERE id=?').run(key)
    })
    for(const file of row.files)this.media.remove(file.id)
  }
  // Invoked inside Chats.commit, together with the completed turn.
  consume(key,thread,event,question,provider){
    const row=this.get(key)
    if(!row||row.id!==thread||row.question!==question||row.provider!==provider)throw Error('排队消息已改变，请重试')
    this.db.prepare('UPDATE attachments SET event=? WHERE event=?').run(event,'queue:'+key)
    this.db.prepare('DELETE FROM outbox WHERE id=?').run(key)
  }
  chunk({id,offset}){
    const row=this.db.prepare('SELECT size FROM attachments WHERE id=?').get(id)
    if(!row||!valid(id)||!Number.isSafeInteger(offset)||offset<0||offset>=row.size)throw Error('附件读取范围无效')
    const end=Math.min(row.size,offset+2097152)-1
    const file=location(this.media.file,id)
    if(!this.media.key)throw Error('请先登录加密工作区')
    return Buffer.concat([...chunks(file,this.media.key,id,row.size,offset,end)])
  }
}
module.exports={Outbox}
