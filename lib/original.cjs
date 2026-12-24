'use strict'
const path=require('node:path'),crypto=require('node:crypto')
const fs=process.versions.electron?require('original-fs'):require('node:fs')
const {kind,normalized,ignored}=require('./roots.cjs')
const io=fs.promises,block=128*1024
const media={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',bmp:'image/bmp',
  mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime',mkv:'video/x-matroska',mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',ogg:'audio/ogg',flac:'audio/flac'}
const external=/^(txt|md|log|pdf|docx?|xlsx?|pptx?|odt|ods|odp|tiff?|heic|avi|wmv|zip|7z|rar|csv|rtf)$/i
const changed='原件已变动，请刷新预览'
const unavailable='找不到原件。文件可能已移动或删除，请检查位置后重新同步。'
function record(db,id,conf){
  const row=typeof id==='string'&&db.db.prepare('SELECT source,title,detail,ts FROM events WHERE id=?').get(id)
  if(!row||kind(row.source)!=='folder'||(db.visible&&!db.visible.has(row.source)))throw Error('请先加载对应文件夹的历史记录')
  const src=conf[row.source]
  if(!src?.enabled)throw Error('此来源已暂停，请先恢复连接')
  const root=src.path,parts=row.detail.split(path.sep)
  if(parts.shift()!==path.basename(root)||(!src.recursive&&parts.length))throw Error('文件不在当前同步范围内')
  const rel=path.join(...parts,row.title)
  // The event id binds the untruncated relative path to this source and timestamp.
  const expected=crypto.createHash('sha256').update(JSON.stringify([row.source,[rel,row.ts]])).digest('hex')
  if(expected!==id)throw Error('此记录的路径不完整，请重新同步或在文件夹中查看')
  return {root,rel,source:row.source,ts:row.ts}
}
const inside=(root,p)=>{const r=path.relative(root,p);return !path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep)}
const stamp=s=>[s.dev,s.ino,s.size,s.mtimeNs,s.ctimeNs,s.birthtimeNs].join(':')
let attributes
async function inspect({root,rel},blocked){
  const parts=rel.split(/[\\/]/)
  if(!path.isAbsolute(root)||(process.platform==='win32'&&!/^[a-z]:\\/i.test(root))||
    parts.some((v,i)=>!v||v.startsWith('.')||/[:\x00-\x1f]|[. ]$/.test(v)||i<parts.length-1&&ignored.has(v.toLowerCase())))throw Error('无效的原件路径')
  const file=path.resolve(root,rel)
  const protectedRoots=await Promise.all(blocked.map(b=>io.realpath(b).catch(()=>path.resolve(b))))
  if(!inside(root,file)||protectedRoots.some(b=>inside(b,file)))throw Error('不能预览受保护的目录')
  let current=root
  for(const part of ['',...parts]){
    if(part)current=path.join(current,part)
    if(process.platform==='win32'){
      attributes??=require('koffi').load('kernel32.dll').func('uint32_t __stdcall GetFileAttributesW(str16)')
      const flags=attributes(path.toNamespacedPath(current))
      if(flags===0xffffffff)throw Error(unavailable)
      if(flags&0x400||part&&flags&6)throw Error('不预览链接、隐藏项或系统文件')
    }else if((await io.lstat(current)).isSymbolicLink())throw Error('不预览链接')
  }
  const s=await io.lstat(file,{bigint:true})
  if(!s.isFile()||s.nlink!==1n||normalized(await io.realpath(file))!==normalized(file))throw Error('只预览来源目录中的普通文件')
  return {file,key:stamp(s),size:Number(s.size),mtime:Number(s.mtimeMs),cacheable:s.ino!==0n}
}
class Blocks{
  constructor(limit=8*1024**2){this.limit=limit;this.clear()}
  clear(){this.items=new Map();this.bytes=0}
  get(k){
    const b=this.items.get(k)
    if(b){this.items.delete(k);this.items.set(k,b)}
    return b
  }
  put(k,b){
    if(this.items.has(k)||b.length>this.limit)return
    while(this.bytes+b.length>this.limit||this.items.size>=96){
      const oldest=this.items.keys().next().value
      this.bytes-=this.items.get(oldest).length
      this.items.delete(oldest)
    }
    this.items.set(k,b);this.bytes+=b.length
  }
}
class Originals{
  constructor(lookup,blocked,alive){
    this.lookup=lookup;this.blocked=blocked;this.alive=alive
    this.cache=new Blocks();this.serial=0
  }
  close(token){
    if(token!==undefined&&token!==this.active?.token)return
    this.serial++
    const prev=this.active
    this.active=null
    if(prev)void prev.fd.close().catch(()=>{})
  }
  clear(){this.close();this.cache.clear()}
  async open(id,generation){
    this.close()
    const serial=this.serial,record=await this.lookup(id)
    let fd
    try{
      const info=await inspect(record,this.blocked())
      if(serial!==this.serial)throw Error('已取消预览')
      fd=await io.open(info.file,'r')
      if(stamp(await fd.stat({bigint:true}))!==info.key||(await inspect(record,this.blocked())).key!==info.key)throw Error(changed)
      if(serial!==this.serial||!this.alive(generation))throw Error('已取消预览')
      const ext=path.extname(info.file).slice(1).toLowerCase(),mime=Object.hasOwn(media,ext)?media[ext]:''
      const token=crypto.randomUUID(),canOpen=!!mime||external.test(ext)
      this.active={...info,record,token,fd,mime,generation,canOpen}
      fd=null
      return {token,mime,canOpen,size:info.size,mtime:info.mtime,file:info.file}
    }catch(e){
      if(e.code)throw Error(['ENOENT','ENOTDIR'].includes(e.code)?unavailable:'无法读取原件，请检查权限和文件占用情况')
      throw e
    }finally{if(fd)await fd.close()}
  }
  check(token){
    const a=this.active
    if(!a||token!==a.token||!this.alive(a.generation))throw Error('预览已关闭，请重新打开')
    return a
  }
  async target({token,launch}){
    const a=this.check(token)
    if(launch&&!a.canOpen)throw Error('此文件仅支持在文件夹中定位')
    if((await inspect(a.record,this.blocked())).key!==a.key)throw Error(changed)
    return this.check(token).file
  }
  async read({token,start,end}){
    const a=this.check(token)
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<=start||end>a.size||end-start>4*block)throw Error('无效的预览范围')
    const verify=async()=>{
      if(stamp(await a.fd.stat({bigint:true}))!==a.key)throw Error(changed)
      this.check(token)
    }
    await verify()
    const out=Buffer.alloc(end-start)
    for(let pos=start;pos<end;){
      const offset=pos-pos%block,k=JSON.stringify([a.file,a.key,offset])
      let b=a.cacheable&&this.cache.get(k)
      if(!b){
        b=Buffer.alloc(Math.min(block,a.size-offset))
        for(let n=0;n<b.length;){
          const {bytesRead}=await a.fd.read(b,n,b.length-n,offset+n)
          if(!bytesRead)throw Error(changed)
          n+=bytesRead
        }
        await verify()
        if(a.cacheable)this.cache.put(k,b)
      }
      pos+=b.copy(out,pos-start,pos-offset,Math.min(end-offset,b.length))
    }
    await verify()
    return out
  }
  serve(req){
    try{
      const token=/^daylog-media:\/\/original\/([a-f0-9-]+)$/.exec(req.url)?.[1]
      const {size,mime}=this.check(token)
      if(!mime||!['GET','HEAD'].includes(req.method))throw Error()
      let start=0,end=size
      const range=req.headers.get('range')
      const headers={'Content-Type':mime,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes'}
      if(range){
        const m=/^bytes=(\d*)-(\d*)$/.exec(range)
        if(m){
          start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
          if(m[1]&&m[2])end=Math.min(end,Number(m[2])+1)
        }
        if(!m||start>=end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}})
        headers['Content-Range']='bytes '+start+'-'+(end-1)+'/'+size
      }
      headers['Content-Length']=String(end-start)
      const body=req.method==='HEAD'?null:new ReadableStream({pull:async c=>{
        if(req.signal.aborted||start>=end)return c.close()
        const stop=Math.min(end,start+block)
        const bytes=await this.read({token,start,end:stop})
        start=stop
        c.enqueue(bytes)
      }})
      return new Response(body,{headers,status:range?206:200})
    }catch{return new Response(null,{status:403})}
  }
}
module.exports={Originals,Blocks,record,inspect}
