'use strict'
const {createCipheriv,createDecipheriv,hkdfSync,randomBytes}=require('node:crypto')
const fs=require('node:fs')
function subkey(key,label){
  return Buffer.from(hkdfSync('sha256',key,'','Daylog/v1/'+label,32))
}
function seal(key,data,aad){
  const nonce=randomBytes(12)
  const c=createCipheriv('aes-256-gcm',key,nonce)
  c.setAAD(Buffer.from(aad))
  return Buffer.concat([nonce,c.update(data),c.final(),c.getAuthTag()])
}
function open(key,input,aad){
  const b=Buffer.from(input)
  if(b.length<28)throw Error('加密数据不完整')
  const d=createDecipheriv('aes-256-gcm',key,b.subarray(0,12))
  d.setAAD(Buffer.from(aad))
  d.setAuthTag(b.subarray(-16))
  return Buffer.concat([d.update(b.subarray(12,-16)),d.final()])
}
const block=256*1024
const diskSize=size=>size+28*Math.ceil(size/block)
function append(file,key,item,data){
  const start=item.written-(item.tail?.length||0)
  const bytes=item.tail?.length?Buffer.concat([item.tail,data]):Buffer.from(data)
  let i=0
  for(;i<bytes.length;i+=block){
    const chunk=bytes.subarray(i,i+block)
    if(chunk.length<block&&start+bytes.length!==item.size)break
    const aad=[item.id,item.size,(start+i)/block].join('/')
    fs.appendFileSync(file,seal(key,chunk,aad))
  }
  item.tail=Buffer.from(bytes.subarray(i))
}
function* chunks(file,key,id,size,start=0,end=size-1){
  const fd=fs.openSync(file,'r')
  try{
    if(fs.fstatSync(fd).size!==diskSize(size))throw Error('附件大小异常')
    for(let n=Math.floor(start/block);n*block<=end;n++){
      const b=Buffer.alloc(Math.min(block,size-n*block)+28)
      if(fs.readSync(fd,b,0,b.length,n*(block+28))!==b.length)throw Error('附件不完整')
      const data=open(key,b,[id,size,n].join('/'))
      yield data.subarray(Math.max(0,start-n*block),end-n*block+1)
    }
  }finally{fs.closeSync(fd)}
}
module.exports={subkey,seal,open,block,diskSize,append,chunks}
