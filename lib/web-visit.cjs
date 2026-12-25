'use strict'
const dns=require('node:dns').promises
const net=require('node:net')
const maxBytes=384*1024

function sanitize(raw){
  if(typeof raw!=='string'||!/^https?:\/\//i.test(raw)||/[\x00-\x1f\x7f]/.test(raw))throw Error('网址无效')
  const url=new URL(raw)
  url.username=url.password=''
  const sensitive=key=>/(?:token|secret|password|passwd|session(?:id)?|signature|apikey|credential|authorization|ticket|jwt|sso|auth)$/i.test(key.replace(/[-_]/g,''))||/(?:^|[_-])(?:sid|pwd|code|key|sig)$/i.test(key)
  for(const key of new Set(url.searchParams.keys()))if(sensitive(key))url.searchParams.set(key,'REDACTED')
  url.hash=url.hash.replace(/([#?&])([^?#&=]+)=([^&]*)/g,(all,sep,key)=>{
    try{return sensitive(decodeURIComponent(key))?sep+key+'=REDACTED':all}catch{return all}
  })
  return url
}
function visit(store,id){
  if(!store.visible||store.get('demo',true)||typeof id!=='string')throw Error('请先加载浏览记录')
  const row=store.db.prepare("SELECT source,detail FROM activity WHERE id=? AND source IN ('chrome','edge')").get(id)
  if(!row||(!store.visible.has(row.source)&&!store.db.prepare('SELECT 1 FROM linked WHERE id=?').get(id)))throw Error('请重新加载浏览记录')
  if(!/^https?:\/\//i.test(row.detail))return ''
  if(row.detail.length>=32768)throw Error('网址超长，无法安全打开')
  return sanitize(row.detail).href
}
function publicIP(ip){
  if(!net.isIPv4(ip))return false
  const [a,b,c]=ip.split('.').map(Number)
  return a>0&&a<224&&a!==10&&a!==127&&!(a===169&&b===254)&&!(a===172&&b>=16&&b<=31)&&
    !(a===100&&b>=64&&b<=127)&&!(a===192&&(b===168||b===0||b===88&&c===99))&&
    !(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)
}
function text(value){
  const names={amp:'&',nbsp:' ',quot:'"',apos:"'",lt:'<',gt:'>'}
  return value.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|nbsp|quot|apos|lt|gt);/gi,(_,code)=>{
    if(code[0]!=='#')return names[code.toLowerCase()]
    const n=Number(code.slice(1).replace(/^x/i,'0x'))
    return n>0&&n<=0x10ffff?String.fromCodePoint(n):' '
  }).replace(/\s+/g,' ').trim()
}
// A limited text extract. Remote markup never enters the renderer.
function extract(html){
  let title='',description='',body='',inside='',skip=''
  for(const part of html.match(/<[^<]*|[^<]+/g)||[]){
    const end=part.indexOf('>'),tag=part.startsWith('<')&&end>=0?part.slice(0,end+1):''
    const name=/^<\s*(\/?[\w-]+)/.exec(tag)?.[1].toLowerCase()
    if(skip){if(name!=='/'+skip)continue;skip=''}
    if(['script','style','svg','noscript','template'].includes(name)){skip=name;continue}
    if(name==='meta'&&tag.length<8192){
      const attrs=Object.fromEntries([...tag.matchAll(/\s([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(m=>[m[1].toLowerCase(),m[2]??m[3]]))
      if(/^(description|og:description)$/i.test(attrs.name||attrs.property)&&!description)description=attrs.content||''
    }
    if(name==='title'||name==='p')inside=name
    if(name==='/title'||name==='/p')inside=''
    const content=part.slice(tag.length)
    if(inside==='title')title+=content
    if(inside==='p')body+=' '+content
  }
  const result={title:text(title).slice(0,180),summary:text(description||body).slice(0,520)}
  if(!result.title&&!result.summary)throw Error('无可用摘要')
  return result
}
function decode(buffer,contentType){
  const charset=/charset\s*=\s*["']?([\w.-]+)/i
  const label=charset.exec(contentType)?.[1]||charset.exec(buffer.subarray(0,2048).toString('latin1'))?.[1]||'utf-8'
  try{return new TextDecoder(label).decode(buffer)}catch{return buffer.toString()}
}
function fetchPage(url,address,signal){
  const client=url.protocol==='https:'?require('node:https'):require('node:http')
  return new Promise((resolve,reject)=>{
    // Use the already checked address on the socket. Keep the original HTTP host and TLS identity.
    const req=client.get({hostname:address,servername:net.isIP(url.hostname)?undefined:url.hostname,
      path:url.pathname+url.search,agent:false,rejectUnauthorized:true,signal,maxHeaderSize:32768,
      headers:{Host:url.host,Accept:'text/html','Accept-Encoding':'identity','User-Agent':'Daylog-Preview/1.0'}},res=>{
      res.on('error',reject)
      const status=res.statusCode
      if([301,302,303,307,308].includes(status)&&res.headers.location){
        resolve({redirect:res.headers.location});res.destroy();return
      }
      if(status!==200||!/^text\/html(?:;|$)/i.test(res.headers['content-type']||'')||!['identity',undefined].includes(res.headers['content-encoding'])){
        reject(Error('无可用页面'));res.destroy();return
      }
      const chunks=[]
      let n=0
      res.on('data',chunk=>{
        chunks.push(chunk.subarray(0,maxBytes-n))
        n+=chunk.length
        if(n>=maxBytes){resolve({html:decode(Buffer.concat(chunks),res.headers['content-type'])});res.destroy()}
      })
      res.on('end',()=>resolve({html:decode(Buffer.concat(chunks),res.headers['content-type'])}))
    })
    req.on('error',reject)
  })
}
async function preview(raw,lookup=dns.lookup,get=fetchPage){
  const controller=new AbortController(),{signal}=controller
  const timer=setTimeout(()=>controller.abort(),6500)
  async function load(){
    let url=new URL(raw)
    for(let n=0;n<4;n++){
      if(url.username||url.password||url.port||url.href.length>8192||sanitize(url.href).href!==url.href||
        /REDACTED|(?:logout|signout|unsubscribe|delete|reset-password)/i.test(url.href)||
        !url.hostname.includes('.')||/\.(?:local|internal|localhost)\.?$/i.test(url.hostname))throw Error()
      const [{address}]=await lookup(url.hostname,{family:4,all:true})
      // DNS proxies can map public names into the RFC 2544 test network.
      // Require a DNS name and validated TLS for that route, never an IP literal.
      const synthetic=url.protocol==='https:'&&!net.isIP(url.hostname)&&
        /\.[a-z]{2,63}$/i.test(url.hostname)&&net.isIPv4(address)&&/^198\.(?:18|19)\./.test(address)
      if((!publicIP(address)&&!synthetic)||signal.aborted)throw Error()
      const result=await get(url,address,signal)
      if(!result.redirect)return extract(result.html)
      const next=new URL(result.redirect,url)
      if(next.origin!==url.origin)throw Error()
      url=next
    }
    throw Error()
  }
  try{
    return await Promise.race([load(),new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error()),{once:true}))])
  }catch{throw Error('无法获取公开网页摘要。请检查网络或在浏览器打开。')}
  finally{clearTimeout(timer)}
}
module.exports={decode,sanitize,visit,publicIP,extract,preview}
