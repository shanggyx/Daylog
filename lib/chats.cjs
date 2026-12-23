const {randomUUID}=require('node:crypto')
class Chats{
  constructor(store,media){
    this.media=media
    this.store=store
    this.db=store.db
    if(store.key)return
    this.db.exec('CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,title TEXT,updated INTEGER,provider TEXT); CREATE TABLE IF NOT EXISTS turns(thread TEXT,question TEXT,answer TEXT,created INTEGER);CREATE INDEX IF NOT EXISTS by_thread ON turns(thread)')
    this.db.exec("CREATE TABLE IF NOT EXISTS turn_meta(num INTEGER PRIMARY KEY,provider TEXT,event TEXT,label TEXT)")
  }
  list(){
    return this.db.prepare('SELECT id,title,updated,provider FROM threads ORDER BY updated DESC').all()
  }
  read(id){
    const find=this.db.prepare('SELECT id,name,size,mime FROM attachments WHERE event=?')
    return this.db.prepare('SELECT t.rowid AS num,t.question,t.answer,t.created,m.label,m.event,m.provider FROM turns t LEFT JOIN turn_meta m ON m.num=t.rowid WHERE thread=? ORDER BY t.rowid').all(id).map(row=>({...row,files:row.event?find.all(row.event):[]}))
  }
  rename({id,title}){
    if(typeof title!=='string'||!title.trim()||title.length>80)throw Error('请输入 1 至 80 字的对话标题')
    this.db.prepare('UPDATE threads SET title=? WHERE id=?').run(title.trim(),id)
  }
  remove(id){
    const ids=[]
    this.store.transaction(()=>{
      const entries=this.db.prepare('SELECT m.num,m.event FROM turns t JOIN turn_meta m ON m.num=t.rowid WHERE t.thread=?').all(id)
      for(const m of entries){
        for(const a of this.db.prepare('SELECT id FROM attachments WHERE event=?').all(m.event))ids.push(a.id)
        this.db.prepare('DELETE FROM attachments WHERE event=?').run(m.event)
        this.db.prepare('DELETE FROM turn_meta WHERE num=?').run(m.num)
      }
      this.db.prepare('DELETE FROM turns WHERE thread=?').run(id)
      this.db.prepare('DELETE FROM threads WHERE id=?').run(id)
    })
    for(const uid of ids)this.media.remove(uid)
  }
  context({id,question,provider,switchable=false,fresh=false}){
    if(typeof question!=='string'||!question.trim()||question.length>12000)throw Error('每次发送 1 至 12000 字')
    const messages=[]
    let left=24000-question.length
    if(id){
      const thread=this.db.prepare('SELECT provider FROM threads WHERE id=?').get(id)
      if(!thread||!switchable&&thread.provider!==provider)throw Error('模型或服务地址已改变，请新建对话或切回原来的模型')
      const turns=fresh?[]:this.db.prepare('SELECT t.question,t.answer,m.provider FROM turns t LEFT JOIN turn_meta m ON m.num=t.rowid WHERE thread=? ORDER BY t.rowid DESC LIMIT 10').all(id)
      for(const t of turns){
        const prev=t.provider||thread.provider
        if(prev!==provider){
          if(!switchable)break
          const [mode,base]=JSON.parse(prev),[next,host]=JSON.parse(provider)
          if(mode!==next||base!==host)break
        }
        const length=t.question.length+t.answer.length
        if(length>left){
          if(!messages.length)messages.unshift({role:'user',content:t.question.slice(0,Math.floor(left/3))},{role:'assistant',content:t.answer.slice(-Math.floor(2*left/3))})
          break
        }
        left-=length
        messages.unshift({role:'user',content:t.question},{role:'assistant',content:t.answer})
      }
    }
    messages.push({role:'user',content:question.trim()})
    return messages
  }
  commit({id,question,answer,provider,ids=[],label='',switchable=false},onCommit){
    if(new Set(ids).size!==ids.length||ids.length>6)throw Error('附件列表无效')
    const files=ids.map(id=>{
      const item=this.media.pending.get(id)
      if(!item||item.written!==item.size)throw Error('附件尚未保存')
      return item
    })
    const now=Date.now(),thread=id||randomUUID()
    this.store.transaction(()=>{
      onCommit?.()
      if(!id)this.db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(thread,question.trim().replace(/\s+/g,' ').slice(0,42),now,provider)
      else if(!this.db.prepare('UPDATE threads SET updated=? WHERE id=? AND (provider=? OR ?)').run(now,id,provider,Number(switchable)).changes)throw Error('对话已变更')
      const {lastInsertRowid:num}=this.db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(thread,question,answer,now)
      const event='chat:'+randomUUID()
      this.db.prepare('INSERT INTO turn_meta VALUES(?,?,?,?)').run(num,provider,event,label)
      for(const f of files)this.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run(f.id,event,f.name,f.mime,f.size)
    })
    for(const file of files)this.media.pending.delete(file.id)
    return thread
  }
}
module.exports={Chats}
