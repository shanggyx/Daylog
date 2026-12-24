const crypt=require('./crypto.cjs')
const fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {Readable}=require('node:stream')
const {usage,checkSize,limits}=require('./storage.cjs')
const MAX=limits.files
const valid=id=>typeof id==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id)
function mediaType(bytes,name=''){
  const b=Buffer.from(bytes),s=b.toString('latin1',0,32)
  if(s.startsWith('\x89PNG\r\n\x1a\n'))return 'image/png'
  if(s.startsWith('\xff\xd8\xff'))return 'image/jpeg'
  if(/^GIF8[79]a/.test(s))return 'image/gif'
  if(s.startsWith('RIFF')&&s.slice(8,12)==='WEBP')return 'image/webp'
  if(s.startsWith('RIFF')&&s.slice(8,12)==='WAVE')return 'audio/wav'
  if(s.startsWith('fLaC'))return 'audio/flac'
  if(s.startsWith('\x1a\x45\xdf\xa3')&&/\.weba$/i.test(name))return 'audio/webm'
  if(s.slice(4,8)==='ftyp'&&/\.m4a$/i.test(name))return 'audio/mp4'
  if(b[0]===255&&(b[1]&246)===240)return 'audio/aac'
  if(s.startsWith('ID3')||b[0]===255&&(b[1]&254)===250)return 'audio/mpeg'
  if(s.slice(4,12)==='ftypM4A ')return 'audio/mp4'
  if(s.startsWith('OggS')&&!b.subarray(0,512).includes('theora'))return 'audio/ogg'
  if(s.startsWith('\x1a\x45\xdf\xa3')&&b.subarray(0,512).includes('webm'))return 'video/webm'
  if(s.slice(4,8)==='ftyp'&&/^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash|qt  )/.test(s.slice(8,12)))return s.slice(8,12)==='qt  '?'video/quicktime':'video/mp4'
  if(s.startsWith('\x1a\x45\xdf\xa3'))return 'video/x-matroska'
  if(s.startsWith('RIFF')&&s.slice(8,12)==='AVI ')return 'video/x-msvideo'
  if(s.slice(4,8)==='ftyp'&&!/^(avif|heic|heif|mif1|M4A )/.test(s.slice(8,12)))return 'video/mp4'
  if(/\.(mov|webm|mp4|mkv|avi)$/i.test(name))throw Error('视频内容与扩展名不符')
  if(s.startsWith('FLV')||s.startsWith('\x30\x26\xb2\x75')||s.startsWith('\0\0\x01\xba')||(s.startsWith('OggS')&&b.subarray(0,512).includes('theora'))||(b[0]===71&&b[188]===71&&b[376]===71))return 'video/unknown'
  return 'application/octet-stream'
}
const location=(file,id)=>path.join(file+'.media',id)
class Media {
  constructor(store,file){
    this.store=store
    this.file=file
    this.key=store.key&&crypt.subkey(store.key,'media')
    this.pending=new Map()
    const dir=file+'.media'
    if(fs.existsSync(dir)){
      const used=new Set(store.db.prepare('SELECT id FROM attachments').all().map(a=>a.id))
      for(const name of fs.readdirSync(dir))if(valid(name)&&!used.has(name))this.remove(name)
    }
  }
  remove(id){
    if(!valid(id))return
    this.pending.delete(id)
    try{fs.unlinkSync(location(this.file,id))}catch(e){if(e.code!=='ENOENT')console.warn('附件暂时无法清理，将于下次启动重试')}
  }
  usage(){return usage(this.file,this.store.db,this.pending)}
  begin({size,name,head}){
    name=path.basename(String(name)).slice(0,220)
    const video=head?mediaType(head,name).startsWith('video/'): /\.(mp4|mov|webm|mkv|avi)$/i.test(name)
    const group=video?'videos':'files'
    checkSize(group,size,this.usage().used)
    const id=randomUUID()
    fs.mkdirSync(this.file+'.media',{recursive:true})
    fs.writeFileSync(location(this.file,id),'',{flag:'wx'})
    this.pending.set(id,{id,name,size,group,written:0})
    return id
  }
  append(data){
    try{this.writeChunk(data)}
    catch(e){this.abort([data.id]);throw e}
  }
  writeChunk({id,chunk}){
    const item=this.pending.get(id)
    if(!item||!(chunk instanceof Uint8Array)||!chunk.length||chunk.length>2*1024*1024||chunk.length+item.written>item.size)throw Error('附件大小不符')
    if(!item.written){
      if(chunk.length<Math.min(item.size,12))throw Error('首块数据过短')
      item.mime=mediaType(chunk,item.name)
      if(item.mime.startsWith('video/')!==(item.group==='videos'))throw Error('附件类别发生变化，请重新选择文件')
    }
    if(this.key)crypt.append(location(this.file,id),this.key,item,chunk)
    else fs.appendFileSync(location(this.file,id),chunk)
    item.written+=chunk.length
  }
  abort(ids){
    for(const id of ids)if(this.pending.has(id))this.remove(id)
  }
  save(title,detail,ids=[]){
    if(!Array.isArray(ids)||new Set(ids).size!==ids.length)throw Error('附件列表无效')
    const attachments=ids.map(id=>{
      const file=this.pending.get(id)
      if(!file||file.written!==file.size||fs.statSync(location(this.file,id)).size!==(this.key?crypt.diskSize(file.size):file.size))throw Error('附件尚未传完')
      return file
    })
    const note=this.store.note(title,detail,attachments)
    for(const id of ids)this.pending.delete(id)
    return note
  }
  erase(id){
    const db=this.store.db
    const files=db.prepare('SELECT id FROM attachments WHERE event=?').all(id)
    this.store.transaction(()=>{
      if(!db.prepare("DELETE FROM events WHERE source='note' AND id=?").run(id).changes)throw Error('随手记不存在')
      db.prepare('DELETE FROM omitted WHERE id=?').run(id)
      db.prepare('DELETE FROM attachments WHERE event=?').run(id)
    })
    for(const item of files)this.remove(item.id)
  }
}
async function serveMedia(req,accounts,lookup){
  const match=/^daylog-media:\/\/local\/(\d+)\/([0-9a-f-]+)$/.exec(req.url)
  if(!match||!valid(match[2]))return new Response(null,{status:404})
  const [,version,id]=match
  try{
    return await accounts.dispatch('mediaInfo',{id},Number(version),async(a,b)=>{
      const info=await lookup(a,b)
      if(!info||info.mime==='application/octet-stream'||info.mime==='video/unknown')return new Response(null,{status:404})
      const file=location(accounts.file(),id),size=info.size
      const st=await fs.promises.lstat(file)
      if(!st.isFile()||st.size!==(accounts.master?crypt.diskSize(size):size))throw Error()
      let start=0,end=size-1
      const range=req.headers.get('range')
      const headers={'Content-Type':info.mime,'Accept-Ranges':'bytes','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}
      if(range){
        const m=/^bytes=(\d*)-(\d*)$/.exec(range)
        if(m){
          start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]))
          if(m[1]&&m[2])end=Math.min(end,Number(m[2]))
        }
        if(!m||start>end)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+size}})
        headers['Content-Range']='bytes '+start+'-'+end+'/'+size
      }
      headers['Content-Length']=String(end-start+1)
      const body=req.method==='HEAD'?null:Readable.toWeb(accounts.master?Readable.from(crypt.chunks(file,crypt.subkey(accounts.master,'media'),id,size,start,end),{objectMode:false,signal:req.signal}):fs.createReadStream(file,{start,end,signal:req.signal}),{strategy:{highWaterMark:2}})
      return new Response(body,{status:range?206:200,headers})
    })
  }catch{return new Response(null,{status:403})}
}
module.exports={Media,serveMedia,MAX,mediaType,location}
