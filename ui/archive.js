'use strict'
// Parse only the bounded central directory. Entry paths are labels, never filesystem paths.
const archives=(()=>{
  const MiB=1024**2
  const table=Uint32Array.from({length:256},(_,n)=>{
    for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1
    return n
  })
  function check(job){if(job.cancelled)throw Error('已停止解压')}
  async function directory(file){
    const start=Math.max(0,file.size-65557)
    const tail=new DataView(await file.slice(start).arrayBuffer())
    let i=tail.byteLength-22
    for(;i>=0;i--)if(tail.getUint32(i,true)===0x06054b50&&i+22+tail.getUint16(i+20,true)===tail.byteLength)break
    if(i<0)throw Error('ZIP 目录缺失或损坏')
    const n=tail.getUint16(i+10,true),size=tail.getUint32(i+12,true),offset=tail.getUint32(i+16,true)
    if(tail.getUint32(i+4,true)||n!==tail.getUint16(i+8,true)||n===65535||offset===0xffffffff)throw Error('不支持分卷或 ZIP64 压缩包')
    if(n>2000||size>4*MiB||offset+size>start+i)throw Error('ZIP 目录过大或无效，最多 2000 项')
    const view=new DataView(await file.slice(offset,offset+size).arrayBuffer())
    const rows=[]
    for(let j=0,p=0;j<n;j++){
      const word=k=>view.getUint16(p+k,true),num=k=>view.getUint32(p+k,true)
      if(p+46>size||num(0)!==0x02014b50)throw Error('ZIP 目录损坏')
      const len=word(28),end=p+46+len+word(30)+word(32)
      if(end>size||len>4096||word(34))throw Error('ZIP 文件名或分卷无效')
      const bytes=new Uint8Array(view.buffer,p+46,len)
      let name
      try{name=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{name=new TextDecoder('gb18030').decode(bytes)}
      name=name.replace(/\\/g,'/')
      if(!name||/^(\/|[a-z]:)|(^|\/)\.\.(\/|$)|[\x00-\x1f]/i.test(name))throw Error('ZIP 包含不安全的路径')
      if(!name.endsWith('/'))rows.push({name,flags:word(8),method:word(10),crc:num(16),size:num(24),packed:num(20),pos:num(42),limit:offset})
      p=end
    }
    return rows
  }
  async function inflate(file,row,job,progress){
    const {pos,packed,size,limit,method}=row
    if(size>8*MiB||packed>10*MiB||size>Math.max(128*1024,packed*250))throw Error('解压大小或压缩比超过限制')
    if(pos+30>limit)throw Error('ZIP 文件偏移无效')
    const head=new DataView(await file.slice(pos,pos+30).arrayBuffer())
    if(head.getUint32(0,true)!==0x04034b50||head.getUint16(8,true)!==method||head.getUint16(6,true)&1)throw Error('ZIP 文件头无效')
    const start=pos+30+head.getUint16(26,true)+head.getUint16(28,true)
    if(start+packed>limit)throw Error('ZIP 文件数据不完整')
    let stream=file.slice(start,start+packed).stream()
    if(method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'))
    const chunks=[]
    let crc=0xffffffff,total=0
    for await(const block of stream){
      check(job)
      total+=block.byteLength
      if(total>size||total>8*MiB)throw Error('ZIP 实际内容超出声明大小')
      for(const b of block)crc=table[(crc^b)&255]^(crc>>>8)
      chunks.push(block)
      progress(total)
    }
    if(total!==size||((crc^0xffffffff)>>>0)!==row.crc)throw Error('ZIP 文件校验失败')
    return new Blob(chunks)
  }
  async function analyze(file,job,progress,read){
    const rows=await directory(file)
    if(!rows.length)throw Error('压缩包中没有文件')
    const supported=/\.(txt|md|rst|csv|tsv|log|jsonl?|xml|ya?ml|ini|toml|html?|css|js|mjs|cjs|ts|jsx|tsx|py|java|rb|php|sql|sh|ps1|c|cpp|go|rs|h|cs|vue|swift|kt|pdf|docx|pptx|xlsx|jpe?g|png|webp)$/i
    const parts=[],images=[],skip=[]
    let bytes=0,chars=0,attempts=0
    for(const row of rows){
      check(job)
      const name=row.name.slice(0,200)
      const visual=/\.(jpe?g|png|webp)$/i.test(row.name)
      if(row.flags&1||![0,8].includes(row.method)||!supported.test(row.name)||!row.size||row.size>8*MiB||row.packed>10*MiB||
        bytes+row.size>24*MiB||attempts>=32||chars>=14500||visual&&images.length>=Math.floor(18/job.files.length)){
        skip.push(name);continue
      }
      attempts++
      bytes+=row.size
      try{
      progress('正在解压 '+name)
      const blob=await inflate(file,row,job,n=>progress('解压 '+name+' · '+Math.round(n*100/row.size)+'%'))
      const value=await read(new File([blob],row.name.split('/').pop()),job)
      const text=value.text.slice(0,14500-chars)
      parts.push('['+name+']\n'+text+(text.length<value.text.length?'…':''))
      chars+=text.length+name.length+5
      images.push(...value.images)
      }catch(err){check(job);skip.push(name)}
    }
    if(!parts.length)throw Error('无可读取条目。请检查加密、嵌套压缩、文件格式与解压上限')
    return {images,text:'ZIP 共 '+rows.length+' 项，已读取 '+parts.length+' 项，跳过 '+skip.length+' 项。'+(skip.length?'未读取项可能是加密、格式或大小不受支持。':'')+'\n'+parts.join('\n\n')}
  }
  return {analyze,directory,inflate}
})()
if(typeof module!=='undefined')module.exports=archives
