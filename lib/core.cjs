const path=require('node:path')
const {normalized,kind,below}=require('./roots.cjs')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID, createHash } = require('node:crypto')
const day = d => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
// Fixed half-open window. Calendar units keep local wall time even across DST.
function customRange({amount,scale,end}={}){
  if(!Number.isSafeInteger(amount)||amount<1||!Number.isSafeInteger(end)||
    !['second','minute','hour','day','week','month','year'].includes(scale))throw Error('请选择时间单位并填写正整数')
  const start=new Date(end)
  const ms={second:1000,minute:60000,hour:3600000}[scale]
  if(ms)start.setTime(end-amount*ms)
  else if(scale==='day'||scale==='week')start.setDate(start.getDate()-amount*(scale==='week'?7:1))
  else{
    const target=start.getDate()
    start.setDate(1)
    start.setMonth(start.getMonth()-amount*(scale==='year'?12:1))
    const last=new Date(start)
    last.setMonth(last.getMonth()+1,0)
    start.setDate(Math.min(target,last.getDate()))
  }
  if(!(start<end&&start.getFullYear()>=1000&&new Date(end).getFullYear()<=9999))throw Error('时段超出范围，请调整时长或结束时间')
  const stamp=t=>day(t)+' '+t.toTimeString().slice(0,8)
  return {start:+start,end,first:day(start),last:day(new Date(end-1)),label:stamp(start)+' 至 '+stamp(new Date(end))}
}
function range(date,unit,offset=0,hour=0,now=Date.now(),custom){
  if(unit==='custom')return customRange(custom||{})
  if(unit==='live'){
    // Pin the same rolling minute for the report and its history drill-down.
    const snapshot={amount:1,scale:'minute',end:now}
    return {...customRange(snapshot),snapshot}
  }
  const start=new Date(date+'T00:00:00')
  if(!Number.isFinite(+start)||day(start)!==date||!['hour','day','week','month','year'].includes(unit)||!Number.isInteger(hour)||hour<0||hour>23)throw Error('日期或小时无效')
  if(unit==='year')start.setFullYear(start.getFullYear()+offset,0,1)
  else if(unit==='month'){start.setDate(1);start.setMonth(start.getMonth()+offset)}
  else if(unit==='hour')start.setHours(hour+offset)
  else start.setDate(start.getDate()+(unit==='week'?-(start.getDay()+6)%7+offset*7:offset))
  const end=new Date(start)
  if(unit==='year')end.setFullYear(end.getFullYear()+1)
  else if(unit==='month')end.setMonth(end.getMonth()+1)
  else if(unit==='hour')end.setHours(end.getHours()+1)
  else end.setDate(end.getDate()+(unit==='week'?7:1))
  return {start:+start,end:+end,first:day(start),last:day(new Date(+end-1)),hour:start.getHours()}
}
const labels = {note:'随手记',git:'Git',code:'VS Code',edge:'Edge',chrome:'Chrome',folder:'文件夹'}
const fold = s=>s.normalize('NFKC').toLowerCase().trim()
function rank(row,q,exact) {
  if (!q) return 0
  let best = Infinity
  for(const raw of [row.title,row.detail,row.name]) {
    const s=fold(raw)
    if(s===q) return 0
    if(exact) continue
    if(s.includes(q)) best=Math.min(best,1)
    else {
      let at=-1,first=-1
      for(const c of q) {
        at=s.indexOf(c,at+1)
        if(at<0) break
        if(first<0) first=at
      }
      if(at>=0) best=Math.min(best,2+(at-first)/s.length)
    }
  }
  return best
}
const offline=require('./offline.cjs')
function report(rows,period,unit,rules=offline.defaults) {
  offline.validate(rules)
  const groups = new Map(), breakdown=new Map()
  const fingerprint=createHash('sha256').update(unit)
  if(unit==='custom')fingerprint.update(JSON.stringify([period.start,period.end]))
  const samples=new Map()
  let count=0,oldest
  for(const r of rows) {
    oldest=r.ts
    count++
    const key=day(new Date(r.ts))
    fingerprint.update(JSON.stringify([r.id,r.ts,r.title,r.name,r.source==='note'?r.detail:'']))
    const sampleKey=(unit==='year'?key.slice(0,7):key)+'/'+r.source
    if(!samples.has(sampleKey))samples.set(sampleKey,[])
    const bucketExamples=samples.get(sampleKey)
    const limit=unit==='year'?2:unit==='month'?3:unit==='week'?6:20
    if(bucketExamples.length<limit&&!bucketExamples.some(v=>v.title===r.title)){
      bucketExamples.push({date:key,source:r.name,title:r.title,body:r.source==='note'?r.detail:undefined})
    }
    const bucket=breakdown.get(key)||{date:key,count:0,highlights:[],priority:0}
    bucket.count++
    const priority=offline.priority(rules,r.source)
    if(priority>bucket.priority){bucket.highlights=[];bucket.priority=priority}
    if(priority===bucket.priority&&bucket.highlights.length<rules.dailyHighlights&&!bucket.highlights.includes(r.title))bucket.highlights.push(r.title)
    breakdown.set(key,bucket)
    if(!groups.has(r.source)) groups.set(r.source,{id:r.source,name:r.name,count:0,titles:new Set()})
    const g=groups.get(r.source)
    g.count++
    if(g.titles.size<rules.titlesPerSource) g.titles.add(r.title)
  }
  const groupsList=Array.from(groups.values(),g=>({...g,titles:[...g.titles]}))
  // Keep cloud summary inputs independent of local display preferences.
  const totals=groupsList.map(({name,count})=>({name,count})).sort((a,b)=>b.count-a.count).slice(0,48)
  const sources=offline.ordered(groupsList,rules)
  const days=breakdown.size
  const daily=!rules.dailyHighlights||['hour','day','live'].includes(unit)?[]:[...breakdown.values()].sort((a,b)=>b.date.localeCompare(a.date))
  const heading='工作'+({live:'实时摘要',hour:'小时报',day:'日报',week:'周报',month:'月报',year:'年报',custom:'时段总结'})[unit]
  const clock=ts=>new Date(ts).toTimeString().slice(0,5)
  const date=unit==='custom'||unit==='live'?period.label:unit==='hour'?
    period.first+' '+clock(period.start)+' 至 '+(day(new Date(period.end))===period.first?'':day(new Date(period.end))+' ')+clock(period.end):
    period.first===period.last?period.first:period.first+' 至 '+period.last
  const summary=offline.summary(rules,{count,sources,unit,date,days})
  const clean=s=>s.replace(/[\r\n]+/g,' ').replace(/[\\\x60*_[\]<>!#|~&]/g,c=>({'<':'&lt;','>':'&gt;','&':'&amp;'}[c]||'\\'+c))
  const markdown=['# '+heading+' · '+date,clean(summary),...sources.map(g=>'## '+clean(g.name)+' · '+g.count+' 条\n'+g.titles.map(t=>'- '+clean(t)).join('\n'))]
  if(daily.length)markdown.push('## 每日回顾\n'+daily.map(b=>'- '+b.date+' · '+b.count+' 条 · '+b.highlights.map(clean).join('、')).join('\n'))
  const signature=fingerprint.digest('hex')
  const examples=[...samples.values()].flat()
  const evidence=examples.length<=60?examples:Array.from({length:60},(_,i)=>examples[Math.round(i*(examples.length-1)/59)])
  return {...(unit==='live'?{oldest}:{}),signature,evidence,totals,sources,summary,titlesPerSource:rules.titlesPerSource,daily,markdown:markdown.join('\n\n'),days,count,heading,date}
}
class Store {
  constructor(file,key,indexed=false) {
    this.db=require('./vault.cjs').connect(file,key,'worker',indexed)
    this.key=key
    this.db.function('folder_identity',(id,source,detail,title)=>{
      const root=this.folderPaths?.get(source)
      if(!root||!detail||!title||detail.length>=1500)return id
      const [base,...dirs]=detail.split(path.sep)
      if(base!==path.basename(root))return id
      return normalized(path.join(root,...dirs,title))
    })
    this.db.function('match_rank',{deterministic:true},(title,detail,name,q,exact)=>{
      const result=rank({title,detail,name},q,exact)
      return Number.isFinite(result)?result:null
    })
    if(key){
      this.visible=new Set(['note'])
      this.db.exec('CREATE TEMP TABLE linked(id TEXT PRIMARY KEY,source TEXT,name TEXT,ts INTEGER,title TEXT,detail TEXT); CREATE INDEX temp.linked_time ON linked(ts DESC); CREATE INDEX temp.by_event_source ON events(source,ts DESC)')
      this.db.exec('CREATE TEMP VIEW activity AS SELECT rowid AS seq,* FROM events WHERE id NOT IN (SELECT id FROM linked) UNION ALL SELECT rowid AS seq,* FROM linked')
      return
    }
    this.db.exec('PRAGMA busy_timeout=4000; CREATE TABLE IF NOT EXISTS omitted(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,event TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS attachment_event ON attachments(event);')
    this.db.exec('PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,source TEXT,name TEXT,ts INTEGER,title TEXT,detail TEXT); CREATE INDEX IF NOT EXISTS time_idx ON events(ts DESC); CREATE TABLE IF NOT EXISTS config(k TEXT PRIMARY KEY,v TEXT)')
  }
  // The renderer requests counts on every navigation. Reuse a single grouped
  // read until this connection writes, including deletes outside Store.put.
  eventCounts(){
    if(this.ingest)return this.ingest.counts
    const revision=this.db.prepare('SELECT total_changes() n').get().n
    if(this.counts?.revision!==revision){
      const counts=new Map(this.db.prepare("SELECT source,count(*) n FROM events WHERE source<>'code' GROUP BY source").all().map(r=>[r.source,r.n]))
      for(const page of this.db.pendingEvents?.values()||[])for(const [source,n] of page){
        if(source!=='code')counts.set(source,(counts.get(source)||0)+n)
      }
      this.counts={revision,rows:Array.from(counts,([source,n])=>({source,n}))}
    }
    return this.counts.rows
  }
  windowQuery(options={},rules){
    // Keep a small, per-account sliding window of fixed hours. Rolling live
    // windows must always be computed against the current clock.
    if(!options.date||options.unit!=='hour'||options.all||options.q||options.page>1)return this.query(options,rules)
    const revision=this.ingest?.revision??this.db.prepare('SELECT total_changes() n').get().n
    const key=JSON.stringify([options,rules,this.visible?[...this.visible]:null])
    if(key.length>4096)return this.query(options,rules)
    if(this.windowRevision!==revision){this.windows=new Map();this.windowRevision=revision}
    const cached=this.windows.get(key)
    const result=cached||this.query(options,rules)
    if(cached)this.windows.delete(key)
    // A page may contain large notes. Do not hold them in the hour cache.
    if(cached||JSON.stringify(result).length<=131072)this.windows.set(key,result)
    if(this.windows.size>8)this.windows.delete(this.windows.keys().next().value)
    return result
  }
  async putFolder(source,name,scan){
    // Start on the first actual change. Stream rows from the directory walker
    // rather than retaining one more complete copy of a large tree.
    const {slices}=require('./folder-sync.cjs')
    const deferred=[]
    let lookup,insert
    const emit=r=>{
      if(!this.ingest){
        const counts=this.eventCounts()
        const last=this.db.prepare('SELECT max(rowid) n FROM events').get().n??0
        lookup=this.db.prepare('SELECT name,title,detail,ts FROM events WHERE id=?')
        insert=this.db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?)')
        this.db.exec('BEGIN IMMEDIATE')
        this.ingest={last,counts,revision:this.counts.revision}
      }
      const title=r.title.trim().slice(0,500),detail=r.detail.slice(0,1500)
      const id=createHash('sha256').update(JSON.stringify([source,r.key])).digest('hex')
      const old=lookup.get(id)
      if(!old)insert.run(id,source,name,r.ts,title,detail)
      else if(old.name!==name||old.title!==title||old.detail!==detail||old.ts!==r.ts)deferred.push([name,r.ts,title,detail,id])
    }
    try{
      const result=await slices(pause=>scan(emit,pause))
      // Keep old events visible under their old labels until commit.
      if(deferred.length){
        const change=this.db.prepare('UPDATE events SET name=?,ts=?,title=?,detail=? WHERE id=?')
        for(const args of deferred)change.run(...args)
      }
      if(this.ingest){
        this.db.indexAppendedEvents?.(this.ingest.last)
        this.db.exec('COMMIT')
      }
      return result
    }catch(e){if(this.ingest)this.db.exec('ROLLBACK');throw e}
    finally{this.ingest=null}
  }
  get(key,def) {
    const r=this.db.prepare('SELECT v FROM config WHERE k=?').get(key)
    return r?JSON.parse(r.v):def
  }
  set(key,value){this.db.prepare('INSERT OR REPLACE INTO config VALUES (?,?)').run(key,JSON.stringify(value))}
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    try {fn();this.db.exec('COMMIT')} catch(e){this.db.exec('ROLLBACK');throw e}
  }
  clear(source) {
    if(this.key){
      this.db.prepare('DELETE FROM omitted WHERE id IN (SELECT id FROM linked WHERE source=?)').run(source)
      this.db.prepare('DELETE FROM linked WHERE source=?').run(source)
    }
    this.db.prepare('DELETE FROM omitted WHERE id IN (SELECT id FROM events WHERE source=?)').run(source)
    this.db.prepare('DELETE FROM events WHERE source=?').run(source)}
  put(source,name,rows) {
    const memory=this.key&&['chrome','edge'].includes(source)
    // Re-scanning unchanged history should not re-encrypt every row.
    const stmt=this.db.prepare('INSERT INTO '+(memory?'linked':'events')+' VALUES (?,?,?,?,?,?) '+
      'ON CONFLICT(id) DO UPDATE SET name=excluded.name,ts=excluded.ts,title=excluded.title,detail=excluded.detail '+
      'WHERE name IS NOT excluded.name OR ts IS NOT excluded.ts OR title IS NOT excluded.title OR detail IS NOT excluded.detail')
    let count=0
    this.transaction(()=>{
      if(memory)this.db.prepare('DELETE FROM linked WHERE source=?').run(source)
      const add=r=>{
        if(!r.title?.trim()||!Number.isSafeInteger(r.ts)||!Number.isFinite(+new Date(r.ts))) throw Error('记录标题或时间无效')
        const id=createHash('sha256').update(JSON.stringify([source,r.key??[r.ts,r.title,r.detail]])).digest('hex')
        stmt.run(id,source,name,r.ts,r.title.trim().slice(0,500),(r.detail||'').slice(0,['edge','chrome'].includes(source)?32768:1500))
        count++
      }
      if(typeof rows==='function')rows(add)
      else for(const row of rows)add(row)
    })
    return count
  }
  note(title,detail,attachments=[]){
    const id=randomUUID()
    this.transaction(()=>{
      this.db.prepare('INSERT INTO events VALUES (?,?,?,?,?,?)').run(id,'note',labels.note,Date.now(),title.trim(),detail)
      for(const file of attachments)this.db.prepare('INSERT INTO attachments VALUES(?,?,?,?,?)').run(file.id,id,file.name,file.mime,file.size)
      this.set('demo',false)
    })
    return id
  }
  query({date=day(new Date()),unit='day',hour=0,custom,all=false,source='',q='',exact=false,page=0,history=false,included=false,previewRows},rules) {
    const period=range(date,unit,0,hour,undefined,custom)
    const params=all?[]:[period.start,period.end]
    if(source) params.push(source)
    const needle=fold(q)
    const conf=this.get('sources',{})
    const disabled=Object.entries(conf).filter(([,v])=>!v.enabled||v.summarize===false).map(([k])=>k)
    const restrict=included||(!all&&!history)
    const omit='id IN (SELECT id FROM omitted)'
    let base=" FROM events WHERE source<>'code'"+(all?'':' AND ts>=? AND ts<?')+(source?' AND source=?':'')
    if(this.visible){
      base=base.replace('FROM events','FROM activity')+' AND (source IN ('+[...this.visible].map(()=>'?').join(',')+') OR id IN (SELECT id FROM linked))'
      params.push(...this.visible)
    }
    if(this.ingest){
      base+=this.visible?' AND (seq<=? OR id IN (SELECT id FROM linked))':' AND rowid<=?'
      params.push(this.ingest.last)
    }
    if(restrict&&disabled.length){
      base+=' AND source NOT IN ('+disabled.map(()=>'?').join(',')+')'
      params.push(...disabled)
    }
    // Older databases can contain the same file under both an ancestor and a child.
    // Collapse only identical file versions, after visibility and before paging.
    const folders=Object.entries(conf).filter(([id,r])=>kind(id)==='folder'&&r.path&&(!this.visible||this.visible.has(id)))
    const overlap=!source&&folders.some(([,a])=>folders.some(([,b])=>a!==b&&below(a.path,b.path)))
    if(overlap){
      this.folderPaths=new Map(folders.map(([id,s])=>[id,s.path]))
      const key='folder_identity(id,source,detail,title),ts'
      const seq=this.visible?'seq':'rowid'
      const prefer=!restrict&&disabled.length?'source IN ('+disabled.map(()=>'?').join(',')+'), ':''
      if(prefer)params.unshift(...disabled)
      const rank='ROW_NUMBER() OVER (PARTITION BY '+key+' ORDER BY '+prefer+omit+' DESC, '+seq+' DESC)'
      base=' FROM (SELECT *, '+seq+' AS originalSeq, '+rank+' AS priority'+base+') WHERE priority=1'
    }
    if(restrict)base+=' AND NOT ('+omit+')'
    const match='match_rank(title,detail,name,?,?)'
    const where=base+(needle?' AND '+match+' IS NOT NULL':'')
    if(needle)params.push(needle,Number(exact))
    const order=' ORDER BY '+(needle?match+', ':'')+'ts DESC, '+(overlap?'originalSeq':this.visible?'seq':'rowid')+' DESC'
    const pageArgs=needle?[...params,needle,Number(exact)]:params
    const rows=this.db.prepare('SELECT *, '+omit+' AS omitted'+where+order+' LIMIT ? OFFSET ?').all(...pageArgs,!history&&!all&&previewRows===6?6:40,page*40)
    const files=this.db.prepare('SELECT id,name,mime,size FROM attachments WHERE event=?')
    for(const row of rows){
      row.disabled=disabled.includes(row.source)
      if(row.source==='note')row.attachments=files.all(row.id)
    }
    const digest=all||history?null:report(this.db.prepare('SELECT id,source,name,title,ts,CASE WHEN source=\'note\' THEN detail END AS detail'+where+' ORDER BY ts DESC,id').iterate(...params),period,unit,rules??this.get('offlineRules',offline.defaults))
    const total=digest?.count??this.db.prepare('SELECT COUNT(*) AS n'+where).get(...params).n
    if(unit==='live'&&!all&&total){
      const oldest=digest?.oldest??this.db.prepare('SELECT MIN(ts) AS ts'+where).get(...params).ts
      period.expires=oldest+60001
    }
    return {period,report:digest,total,rows}
  }
}
module.exports={day,customRange,range,labels,rank,Store,report}
