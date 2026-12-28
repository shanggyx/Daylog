const {randomUUID}=require('node:crypto')
const {topic,candidate}=require('./chat-title.cjs')
const titleKey=id=>'autoTitle/'+id
const MAX_CONTEXT=24000,MAX_TURNS=10
const turnSelect=`SELECT t.rowid AS num,t.question,t.answer,t.created,d.sentAt,m.label,m.event,m.provider,
  s.family,s.excluded,s.elapsed,s.first FROM turns t LEFT JOIN turn_meta m ON m.num=t.rowid
  LEFT JOIN turn_sent d ON d.num=t.rowid
  LEFT JOIN turn_state s ON s.num=t.rowid WHERE t.thread=?`
class Chats{
  constructor(store,media){
    this.naming=new Map()
    this.media=media
    this.store=store
    this.outbox=new (require('./outbox.cjs').Outbox)(store,media)
    this.db=store.db
    if(store.key)return
    this.db.exec(`CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,title TEXT,updated INTEGER,provider TEXT);
      CREATE TABLE IF NOT EXISTS turns(thread TEXT,question TEXT,answer TEXT,created INTEGER);
      CREATE INDEX IF NOT EXISTS by_thread ON turns(thread);
      CREATE TABLE IF NOT EXISTS turn_meta(num INTEGER PRIMARY KEY,provider TEXT,event TEXT,label TEXT);
      CREATE TABLE IF NOT EXISTS chat_unread(id TEXT PRIMARY KEY,num INTEGER);
      CREATE TABLE IF NOT EXISTS chat_state(id TEXT PRIMARY KEY,draft TEXT,pinned INTEGER);
      CREATE TABLE IF NOT EXISTS turn_sent(num INTEGER PRIMARY KEY,sentAt INTEGER);
      CREATE TABLE IF NOT EXISTS turn_state(num INTEGER PRIMARY KEY,family TEXT,excluded INTEGER,elapsed INTEGER,first INTEGER)`)
  }
  start({id,title,provider}){
    if(!/^[0-9a-f-]{36}$/.test(id)||typeof title!=='string'||!Array.isArray(JSON.parse(provider)))throw Error('对话参数无效')
    this.store.transaction(()=>{
      this.db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(id,this.title(topic(title)?.local||'新对话'),Date.now(),provider)
      this.store.set(titleKey(id),true)
    })
    return id
  }
  unread(){return this.db.prepare('SELECT id,num FROM chat_unread').all()}
  seen({id,num}){
    // A delayed focus event may only acknowledge the reply that was actually rendered.
    return !!this.db.prepare('DELETE FROM chat_unread WHERE id=? AND num=?').run(id,num).changes
  }
  list(){
    const threads=this.db.prepare(`SELECT t.*,coalesce(s.pinned,0) pinned,length(s.draft)>0 hasDraft FROM threads t
      LEFT JOIN chat_state s ON s.id=t.id ORDER BY pinned DESC,t.updated DESC,t.rowid DESC`).all()
    const order=this.store.get('threadOrder',[])
    if(!order.length)return threads
    const ranks=new Map(order.map((id,i)=>[id,i]))
    return threads.sort((a,b)=>b.pinned-a.pinned||(ranks.get(a.id)??-1)-(ranks.get(b.id)??-1))
  }
  move({id,target,after}){
    const threads=this.list()
    const row=threads.find(t=>t.id===id),dest=threads.find(t=>t.id===target)
    if(!row||!dest||typeof after!=='boolean')throw Error('会话已变更，请重试')
    if(row.pinned!==dest.pinned)throw Error('请在同一置顶分组中排序')
    if(row===dest)return
    const order=threads.filter(t=>t!==row).map(t=>t.id)
    order.splice(order.indexOf(target)+Number(after),0,id)
    this.store.set('threadOrder',order)
  }
  requireThread(id){
    const thread=this.db.prepare('SELECT * FROM threads WHERE id=?').get(id)
    if(!thread)throw Error('对话已变更，请重新打开')
    return thread
  }
  turn(id,num){
    if(!Number.isSafeInteger(num)||num<1||!this.db.prepare('SELECT 1 FROM turns WHERE thread=? AND rowid=?').get(id,num))throw Error('消息已变更')
    return num
  }
  draft(id){return this.db.prepare('SELECT draft FROM chat_state WHERE id=?').get(id)?.draft||''}
  saveDraft({id,text}){
    if(id!=='')this.requireThread(id)
    if(typeof text!=='string'||text.length>12000)throw Error('草稿最多 12000 字')
    this.db.prepare('INSERT INTO chat_state VALUES(?,?,0) ON CONFLICT(id) DO UPDATE SET draft=excluded.draft').run(id,text)
  }
  pin(id){
    this.requireThread(id)
    this.db.prepare("INSERT INTO chat_state VALUES(?,'',1) ON CONFLICT(id) DO UPDATE SET pinned=1-pinned").run(id)
  }
  exclude({id,num}){
    this.turn(id,num)
    this.db.prepare('INSERT INTO turn_state VALUES(?,NULL,1,NULL,NULL) ON CONFLICT(num) DO UPDATE SET excluded=1-turn_state.excluded').run(num)
  }
  read(id){
    const find=this.db.prepare('SELECT id,name,size,mime FROM attachments WHERE event=?')
    const versions=this.db.prepare('SELECT t.thread AS id,t.rowid AS num FROM turn_state s JOIN turns t ON t.rowid=s.num WHERE s.family=? ORDER BY t.rowid')
    return this.db.prepare(turnSelect+' ORDER BY t.rowid').all(id).map(row=>({...row,files:row.event?find.all(row.event):[],versions:row.family?versions.all(row.family):[]}))
  }
  title(text,except=''){
    const titles=new Set(this.list().filter(t=>t.id!==except).map(t=>t.title.normalize('NFKC').toLowerCase()))
    let candidate=text
    for(let n=2;titles.has(candidate.normalize('NFKC').toLowerCase());n++){
      const suffix=' ('+n+')'
      candidate=text.slice(0,80-suffix.length)+suffix
    }
    return candidate
  }
  rename({id,title}){
    this.requireThread(id)
    if(typeof title!=='string'||!title.trim()||title.length>80)throw Error('请输入 1 至 80 字的对话标题')
    if(this.title(title.trim(),id)!==title.trim())throw Error('已有同名对话，请换个标题')
    this.store.transaction(()=>{
      this.forgetTitle(id)
      this.db.prepare('UPDATE threads SET title=? WHERE id=?').run(title.trim(),id)
    })
  }
  forgetTitle(id){
    this.naming.delete(id)
    this.db.prepare('DELETE FROM config WHERE k=?').run(titleKey(id))
  }
  // Only new, unrenamed chats have the encrypted opt-in marker. An old name
  // may be manual even when it happens to equal the original first question.
  planTitle(id,question,tool){
    if(!this.store.get(titleKey(id),false))return
    const plan=tool?{local:'创建工具 · '+tool.name}:topic(question)
    if(!plan)return
    const expected=this.title(plan.local.slice(0,72).toWellFormed(),id)
    this.store.transaction(()=>{
      this.forgetTitle(id)
      this.db.prepare('UPDATE threads SET title=? WHERE id=?').run(expected,id)
    })
    if(!plan.input)return
    const ticket=randomUUID()
    this.naming.set(id,{ticket,expected})
    return {id,ticket,input:plan.input}
  }
  finishTitle({id,ticket,text}){
    const job=this.naming.get(id)
    if(!job||job.ticket!==ticket)return
    this.naming.delete(id)
    const value=candidate(text)
    if(!value)return
    const title=this.title(value,id)
    if(this.db.prepare('UPDATE threads SET title=? WHERE id=? AND title=?').run(title,id,job.expected).changes)return title
  }
  // Prefix turns are immutable copies. The event ID is the shared attachment reference.
  branch(id,num,inclusive){
    const source=this.requireThread(id)
    this.turn(id,num)
    const child=randomUUID(),title=this.title(source.title.slice(0,68)+(inclusive?' · 分支':' · 新版本'))
    this.db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(child,title,Date.now(),source.provider)
    const rows=this.db.prepare(turnSelect+' AND t.rowid'+(inclusive?'<=':'<')+'? ORDER BY t.rowid').all(id,num)
    for(const row of rows)this.insert(child,{...row,provider:row.provider||source.provider,family:null})
    return child
  }
  fork({id,num}){
    let child
    this.store.transaction(()=>{child=this.branch(id,num,true)})
    return child
  }
  fileCount(id){
    return this.db.prepare(`SELECT count(*) n FROM attachments a WHERE a.event IN
      (SELECT m.event FROM turn_meta m JOIN turns t ON t.rowid=m.num WHERE t.thread=?)
      AND a.event NOT IN (SELECT m.event FROM turn_meta m JOIN turns t ON t.rowid=m.num WHERE t.thread<>? AND m.event IS NOT NULL)`).get(id,id).n
  }
  remove(id){
    if(this.db.prepare('SELECT 1 FROM outbox WHERE thread=?').get(id))throw Error('请先处理排队消息')
    if(this.db.prepare('SELECT 1 FROM outbox WHERE thread=?').get(id))throw Error('请先移除待发消息')
    const ids=[]
    this.store.transaction(()=>{
      const entries=this.db.prepare('SELECT rowid num FROM turns WHERE thread=?').all(id)
      for(const {num} of entries){
        const m=this.db.prepare('DELETE FROM turn_meta WHERE num=? RETURNING event').get(num)
        this.db.prepare('DELETE FROM turn_sent WHERE num=?').run(num)
        this.db.prepare('DELETE FROM turn_state WHERE num=?').run(num)
        if(m?.event&&!this.db.prepare('SELECT 1 FROM turn_meta WHERE event=?').get(m.event)){
          for(const a of this.db.prepare('DELETE FROM attachments WHERE event=? RETURNING id').all(m.event))ids.push(a.id)
        }
      }
      this.db.prepare('DELETE FROM turns WHERE thread=?').run(id)
      this.db.prepare('DELETE FROM chat_unread WHERE id=?').run(id)
      this.db.prepare('DELETE FROM chat_state WHERE id=?').run(id)
      this.forgetTitle(id)
      this.db.prepare('DELETE FROM threads WHERE id=?').run(id)
    })
    for(const uid of ids)this.media.remove(uid)
  }
  context({id,question,provider,switchable=false,fresh=false,before},preview=false){
    if(typeof question!=='string'||!preview&&!question.trim()||question.length>12000)throw Error('每次发送 1 至 12000 字')
    if(before!=null)this.turn(id,before)
    const messages=[],included=[]
    let left=MAX_CONTEXT-question.length,truncated=false
    if(id){
      const thread=this.requireThread(id)
      if(!switchable&&thread.provider!==provider)throw Error('模型或服务地址已改变，请新建对话或切回原来的模型')
      // Check provider boundaries even when the boundary turn is excluded.
      const turns=fresh?[]:this.db.prepare(turnSelect+' AND t.rowid<? ORDER BY t.rowid DESC')
      if(!fresh)for(const t of turns.iterate(id,before??Number.MAX_SAFE_INTEGER)){
        const prev=t.provider||thread.provider
        if(prev!==provider){
          if(!switchable)break
          const [mode,base]=JSON.parse(prev),[next,host]=JSON.parse(provider)
          if(mode!==next||base!==host)break
        }
        if(t.excluded)continue
        const length=t.question.length+t.answer.length
        if(length>left){
          if(!messages.length){
            // Slice by UTF-16 budget without keeping half of a supplementary character.
            const q=t.question.slice(0,Math.floor(left/3)).replace(/[\uD800-\uDBFF]$/,'')
            const a=t.answer.slice(-Math.floor(2*left/3)).replace(/^[\uDC00-\uDFFF]/,'')
            messages.unshift({role:'user',content:q},{role:'assistant',content:a})
            included.push(t.num);left-=q.length+a.length;truncated=true
          }
          break
        }
        left-=length
        included.push(t.num)
        messages.unshift({role:'user',content:t.question},{role:'assistant',content:t.answer})
        if(included.length===MAX_TURNS)break
      }
    }
    if(preview)return {included,used:MAX_CONTEXT-left,budget:MAX_CONTEXT,limit:MAX_TURNS,truncated}
    messages.push({role:'user',content:question.trim()})
    return messages
  }
  insert(thread,{question,answer,provider,sentAt,created=Date.now(),event='chat:'+randomUUID(),label='',family=null,excluded=0,elapsed=null,first=null}){
    const {lastInsertRowid:num}=this.db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(thread,question,answer,created)
    if(Number.isSafeInteger(sentAt)&&sentAt>0&&Number.isFinite(new Date(sentAt).getTime()))this.db.prepare('INSERT INTO turn_sent VALUES(?,?)').run(num,sentAt)
    this.db.prepare('INSERT INTO turn_meta VALUES(?,?,?,?)').run(num,provider,event,label)
    this.db.prepare('INSERT INTO turn_state VALUES(?,?,?,?,?)').run(num,family,Number(!!excluded),elapsed,first)
    return event
  }
  commit({id,queueKey,question,answer,provider,ids=[],label='',switchable=false,before,elapsed,first,sentAt,keepDraft=false},onCommit){
    if(new Set(ids).size!==ids.length||ids.length>9)throw Error('附件列表无效')
    const files=ids.map(id=>{
      const item=this.media.pending.get(id)
      if(!item||item.written!==item.size)throw Error('附件尚未保存')
      return item
    })
    const now=Date.now()
    let thread=id||randomUUID()
    this.store.transaction(()=>{
      onCommit?.()
      let family
      if(before!=null){
        thread=this.branch(id,before,false)
        family=this.db.prepare('SELECT family FROM turn_state WHERE num=?').get(before)?.family||randomUUID()
        this.db.prepare('INSERT INTO turn_state VALUES(?,?,0,NULL,NULL) ON CONFLICT(num) DO UPDATE SET family=excluded.family').run(before,family)
      }else{
        if(!id){
          this.db.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(thread,this.title(topic(question)?.local||'新对话'),now,provider)
          this.store.set(titleKey(thread),true)
        }
        else if(!this.db.prepare('UPDATE threads SET updated=? WHERE id=? AND (provider=? OR ?)').run(now,id,provider,Number(switchable)).changes)throw Error('对话已变更')
        if(!keepDraft)this.db.prepare("UPDATE chat_state SET draft='' WHERE id=?").run(id||'')
      }
      const event=this.insert(thread,{question,answer,provider,label,family,elapsed,first,sentAt,excluded:/^(用户|内置)工具#/.test(label)})
      if(queueKey)this.outbox.consume(queueKey,id,event,question,provider)
      this.db.prepare('INSERT INTO chat_unread VALUES(?,(SELECT max(rowid) FROM turns WHERE thread=?)) ON CONFLICT(id) DO UPDATE SET num=excluded.num').run(thread,thread)
      for(const f of files)this.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run(f.id,event,f.name,f.mime,f.size)
    })
    for(const file of files)this.media.pending.delete(file.id)
    return thread
  }
}
module.exports={Chats}
