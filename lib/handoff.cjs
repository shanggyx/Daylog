'use strict'
const {createHash,randomUUID}=require('node:crypto')
const {DatabaseSync}=require('node:sqlite')
const fs=require('node:fs')
const {vaultPath}=require('./vault.cjs')
const {open,subkey}=require('./crypto.cjs')
const digest=data=>createHash('sha256').update(data).digest('hex')
const ttl=120000
function navigation(raw){
  const pos=raw||{},filters=pos.filters||{}
  const pick=(x,list)=>list.includes(x)?x:list[0]
  const integer=(x,max)=>Number.isInteger(x)&&x>=0&&x<=max?x:0
  const date=typeof pos.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(pos.date)&&Number.isFinite(Date.parse(pos.date))?pos.date:null
  function period(p){
    let unit=pick(p.unit,['day','week','month','year','live','hour','custom']),custom=null
    if(unit==='custom'){
      try{
        const {amount,scale,end}=p.custom
        require('./core.cjs').customRange({amount,scale,end})
        custom={amount,scale,end}
      }catch{unit='day'}
    }
    return {unit,hour:integer(p.hour,23),custom}
  }
  const detail=pos.detailPeriod||pos
  return {
    view:pick(pos.view,['home','history','plugins','settings','chat','center','tools','releases']),
    tab:pick(pos.tab,['general','profile','disk']),
    ...period(pos),date,
    detailPeriod:{...period(detail),date:typeof detail.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(detail.date)&&Number.isFinite(Date.parse(detail.date))?detail.date:date},
    scroll:integer(Math.round(Number(pos.scroll)),10000000),
    thread:typeof pos.thread==='string'&&/^[a-f0-9-]{36}$/.test(pos.thread)?pos.thread:'',
    filters:{all:filters.all!==false,exact:filters.exact===true,included:filters.included===true,
      page:integer(filters.page,100000),q:typeof filters.q==='string'?filters.q.slice(0,150):'',
      source:typeof filters.source==='string'&&/^[a-z][a-z0-9-]{1,40}$/.test(filters.source)?filters.source:''}
  }
}
// Only a digest goes into SQLite. The encrypted envelope is passed to the
// immediate successor in the process environment, never argv, preferences or IPC.
function issue(a,target,position){
  const u=a.user
  if(!u||a.expired()||!a.master||!a.safe.isEncryptionAvailable())return ''
  const v=a.vault(u.id)
  const data={purpose:'daylog-update-v1',nonce:randomUUID(),target,at:a.now(),id:u.id,root:a.root,
    file:v.file,binding:digest(v.wrapped),key:a.master.toString('base64'),
    issued:u.issued,expires:u.expires,days:u.days,position:navigation(position)}
  const token=a.safe.encryptString(JSON.stringify(data)).toString('base64')
  if(token.length>12000)return ''
  a.db.exec('CREATE TABLE IF NOT EXISTS update_handoff(slot INTEGER PRIMARY KEY, digest TEXT NOT NULL)')
  a.db.prepare('INSERT OR REPLACE INTO update_handoff VALUES(1,?)').run(digest(token))
  return token
}
function consume(a,current,token){
  let master
  try{
    if(!a.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='update_handoff'").get())return
    const ticket=a.db.prepare('DELETE FROM update_handoff WHERE slot=1 RETURNING digest').get()
    if(!ticket||a.user||!token||token.length>12000||ticket.digest!==digest(token))return
    const data=JSON.parse(a.safe.decryptString(Buffer.from(token,'base64')))
    const {target,id,at,issued,expires,days}=data
    const now=a.now()
    if(data.purpose!=='daylog-update-v1'||current!==target||data.root!==a.root||
       !Number.isSafeInteger(at)||now<at||now-at>=ttl)return
    if(expires!==undefined&&(!Number.isSafeInteger(expires)||!Number.isSafeInteger(issued)||now<issued||now>=expires))return
    const v=a.vault(id),row=a.db.prepare('SELECT display,verifier FROM accounts WHERE id=?').get(id)
    if(!row||!v||data.file!==v.file||data.binding!==digest(v.wrapped))return
    master=Buffer.from(data.key,'base64')
    const file=vaultPath(a.root,v.file)
    if(master.length!==32||!fs.lstatSync(file).isFile())return
    const db=new DatabaseSync(file,{readOnly:true})
    try{
      if(open(subkey(master,'rows'),db.prepare('SELECT value FROM marker').get().value,'check').toString()!=='Daylog')return
    }finally{db.close()}
    if(a.now()<at||a.now()-at>=ttl||(expires!==undefined&&a.now()>=expires))return
    const position=navigation(data.position)
    const user={id,file:v.file,display:row.display,issued,days,expires}
    // Renew only an existing, still-valid automatic login after verifying the workspace.
    if(v.saved&&expires!==undefined&&a.automatic(id)){
      const info=a.readSaved({...v,verifier:row.verifier})
      if(!info)return
      try{
        const start=a.now()
        if(info.expires!==expires||info.issued!==issued||info.days!==days||start<at||start-at>=ttl||start>=expires)return
        const {saved,...times}=a.issue(id,info.k,days,start)
        if(!a.db.prepare('UPDATE vaults SET saved=? WHERE id=? AND saved=?').run(saved,id,v.saved).changes)return
        Object.assign(user,times)
      }finally{info.k.fill(0)}
    }
    a.master=master
    a.user=user
    a.generation++
    return position
  }catch{return}
  finally{if(master&&master!==a.master)master.fill(0)}
}
module.exports={issue,consume,navigation}
