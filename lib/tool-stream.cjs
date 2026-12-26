'use strict'
const fs=require('node:fs')
const {createHash}=require('node:crypto')
const {setImmediate:pause}=require('node:timers/promises')
const {tools,runBuiltin}=require('./tools.cjs')
const formats=require('./tool-formats.cjs')
const known=new Set(tools.map(t=>t[0]).filter(id=>id!=='uuid'))

// Keep a single decoder across blocks, including the last incomplete code point.
async function* decode(bytes,check){
  const utf8=new TextDecoder('utf-8',{fatal:true})
  for await(const chunk of bytes){
    check()
    if(chunk.includes(0))throw Error('请选择 UTF-8 文本文件')
    const text=utf8.decode(chunk,{stream:true})
    if(text)yield text
    await pause()
  }
  const tail=utf8.decode()
  if(tail)yield tail
}
function transform(id){
  if(id==='csv'||id==='json')return formats[id]()
  if(id==='hash'){
    const hash=createHash('sha256')
    return (s,end)=>{hash.update(s);return end?hash.digest('hex'):''}
  }
  if(id==='count'){
    let chars=0,han=0,words=0,english=false,lines=1
    return (s,end)=>{
      for(const c of s){
        chars++;if(c==='\n')lines++
        if(/\p{Script=Han}/u.test(c))han++
        const letter=/[a-z]/i.test(c)
        if(letter&&!english)words++
        english=letter
      }
      return end?'字符 '+chars+' · 汉字 '+han+' · 英文单词 '+words+' · 行数 '+(chars?lines:0):''
    }
  }
  if(id==='base64'){
    let tail=Buffer.alloc(0)
    return (s,end)=>{
      const bytes=Buffer.concat([tail,Buffer.from(s)])
      const n=end?bytes.length:bytes.length-bytes.length%3
      tail=Buffer.from(bytes.subarray(n))
      return bytes.toString('base64',0,n)
    }
  }
  let tail=''
  if(id==='unbase64'){
    const utf8=new TextDecoder('utf-8',{fatal:true})
    return (s,end)=>{
      const all=tail+s.replace(/\s/g,'')
      const n=end?all.length:Math.max(0,Math.floor((all.length-1)/4)*4)
      const part=all.slice(0,n),bytes=Buffer.from(part,'base64')
      if(!end&&part.includes('=')||bytes.toString('base64')!==part)throw Error('无效的 Base64')
      tail=all.slice(n)
      return utf8.decode(bytes,{stream:!end})
    }
  }
  if(id==='url')return s=>encodeURIComponent(s)
  if(id==='unurl'){
    const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true})
    return (s,end)=>{
      let all=tail+s
      tail=end?'':all.match(/%[\da-f]?$/i)?.[0]||''
      if(tail)all=all.slice(0,-tail.length)
      if(/%(?![\da-f]{2})/i.test(all))throw Error('无效的 URL 编码')
      const bytes=Buffer.from(all),data=Buffer.allocUnsafe(bytes.length)
      let n=0
      for(let i=0;i<bytes.length;i++){
        if(bytes[i]===37){data[n++]=parseInt(bytes.toString('ascii',i+1,i+3),16);i+=2}
        else data[n++]=bytes[i]
      }
      return utf8.decode(data.subarray(0,n),{stream:!end})
    }
  }
  if(id==='time')return (s,end)=>{
    tail+=s
    if(tail.length>1024)throw Error('请输入单个日期或时间戳')
    return end?runBuiltin('time',tail):''
  }
  const seen=new Set(),rows=[]
  let emitted=false,blank=false
  return (s,end)=>{
    const lines=(tail+s).split(/\r?\n/)
    tail=end?'':lines.pop()
    let out=''
    for(let line of lines){
      if(id==='sort'){rows.push(line);continue}
      line=line.trim()
      if(!line){blank=true;continue}
      if(id==='dedupe'){
        if(seen.has(line))continue
        seen.add(line)
      }else line=line.replace(/[ \t]+/g,' ')
      if(emitted)out+=id==='whitespace'&&blank?'\n\n':'\n'
      out+=line;blank=false;emitted=true
    }
    return end&&id==='sort'?rows.sort(new Intl.Collator('zh',{numeric:true}).compare).join('\n'):out
  }
}
async function* stage(input,id,n){
  const write=transform(id)
  function process(text,end){
    try{return write(text,end)}
    catch(e){throw Error('第 '+n+' 步 · '+tools.find(t=>t[0]===id)[1]+' · '+e.message)}
  }
  for await(const text of input){
    const out=process(text,false)
    if(out)yield out
  }
  const tail=process('',true)
  if(tail)yield tail
}
function chain(flow){
  if(flow.inputs.length!==1||flow.inputs[0].type!=='file'||flow.steps[0]?.op!=='readText')return
  let ref=flow.inputs[0].id
  const ids=[]
  for(const [i,s] of flow.steps.entries()){
    if(s.in.length!==1||s.in[0]!==ref)return
    if(i){
      if(!s.op.startsWith('text.')||!known.has(s.op.slice(5)))return
      ids.push(s.op.slice(5))
    }
    ref=s.id
  }
  if(ref===flow.output&&ids.length)return ids
}
async function convert(bytes,ids,{check=()=>{},limit=65536,dest}={}){
  if(!Array.isArray(ids)||!ids.length||ids.length>32||ids.some(id=>!known.has(id)))throw Error('请选择有效的文本步骤')
  let preview='',length=0,output
  let input=decode(bytes,check)
  for(const [i,id] of ids.entries())input=stage(input,id,i+1)
  try{
    check()
    if(dest)output=await fs.promises.open(dest,'wx')
    for await(const text of input){
      check()
      if(preview.length<limit)preview+=text.slice(0,limit-preview.length)
      length+=text.length
      if(output)await output.writeFile(text)
    }
    check()
    return {preview,length,truncated:length>preview.length}
  }catch(e){
    if(output){
      await output.close()
      await fs.promises.unlink(dest)
    }
    if(e.code==='EEXIST')throw Error('文件已存在，请换一个名称')
    if(e.code==='ERR_ENCODING_INVALID_ENCODED_DATA')throw Error('文件不是有效的 UTF-8 文本')
    throw e
  }finally{await output?.close()}
}
module.exports={convert,chain,decode}
