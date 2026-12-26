'use strict'
const fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const native=require('./file-recipe.cjs')
const stream=require('./tool-stream.cjs')
const {location}=require('./media.cjs')
const crypt=require('./crypto.cjs')
class ToolSession{
  constructor(accounts,request,reserved){
    this.accounts=accounts
    this.request=request
    this.reserved=reserved
  }
  guard(generation,signal){
    return ()=>{
      signal?.throwIfAborted()
      if(generation!==this.accounts.generation||this.accounts.expired()||this.accounts.changing)throw Error('请重新登录')
    }
  }
  async select(file,generation){
    const check=this.guard(generation)
    check()
    const source={file,generation,key:randomUUID()}
    let text='',partial=false
    for await(const part of stream.decode(native.chunks(file,this.reserved(),source),check)){
      if(text.length+part.length>65536){partial=true;break}
      text+=part
    }
    check()
    this.source=source
    return {key:source.key,name:path.basename(file),text,partial}
  }
  async run(key,ids,generation,dest){
    const src=this.source
    const check=this.guard(generation)
    check()
    if(!src||src.generation!==generation||src.key!==key)throw Error('请重新选择文件')
    const result=await stream.convert(native.chunks(src.file,this.reserved(),src),ids,{check,dest})
    return {...result,key,ids}
  }
  async paste(text,ids,generation,dest){
    if(typeof text!=='string')throw Error('请粘贴文本')
    function* bytes(){
      for(let i=0;i<text.length;){
        let end=Math.min(i+65536,text.length)
        if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--
        yield Buffer.from(text.slice(i,end))
        i=end
      }
    }
    const result=await stream.convert(bytes(),ids,{check:this.guard(generation),dest})
    return {...result,key:'paste',ids}
  }
  async workflow(file,ids,generation){
    const key=randomUUID()
    this.source={file,generation,key}
    return this.run(key,ids,generation)
  }
  async attachment(where,ids,generation,signal,dest){
    const check=this.guard(generation,signal)
    check()
    const item=await this.request('toolInput',where)
    check()
    if(!item||!this.accounts.master||!/^[a-f0-9-]{36}$/.test(item.id))throw Error('未找到本次文本附件')
    const file=location(this.accounts.file(),item.id)
    const stat=await fs.promises.lstat(file)
    check()
    if(!stat.isFile()||stat.size!==crypt.diskSize(item.size))throw Error('附件已变化')
    const bytes=crypt.chunks(file,crypt.subkey(this.accounts.master,'media'),item.id,item.size)
    return stream.convert(bytes,ids,{check,limit:320,dest})
  }
}
module.exports={ToolSession}
