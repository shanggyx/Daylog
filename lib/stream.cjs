const MAX=2*1024*1024
async function streamReply(url,headers,model,messages,signal,onDelta){
  const post=stream=>fetch(url,{method:'POST',headers,body:JSON.stringify({model,messages,stream}),redirect:'error',signal})
  let response=await post(true)
  if([400,422].includes(response.status)){
    await response.body?.cancel()
    response=await post(false)
  }
  if(!response.ok){await response.body?.cancel();throw Error('模型接口返回 HTTP '+response.status)}
  const decoder=new TextDecoder()
  const isJSON=response.headers.get('content-type')?.includes('application/json')
  let pending='',raw='',bytes=0,finished=false,emitted=0
  function emit(end=false){
    const clean=raw.replace(/<think>[\s\S]*?<\/think>/gi,'').replace(/<think>[\s\S]*$/i,'')
    const visible=end?clean:clean.replace(/<[^>]{0,6}$/,'')
    if(visible.length>emitted){onDelta(visible.slice(emitted));emitted=visible.length}
    return visible.trim()
  }
  function read(line){
    const payload=line.trim()
    if(!payload.startsWith('data:'))return
    const json=payload.slice(5).trim()
    if(json==='[DONE]'){finished=true;return}
    if(!json)return
    const data=JSON.parse(json)
    if(data.error)throw Error('模型中断了对话')
    const choice=data.choices?.[0]
    if(typeof choice?.delta?.content==='string')raw+=choice.delta.content
    if(choice?.finish_reason)finished=true
  }
  for await(const part of response.body){
    bytes+=part.length
    if(bytes>MAX)throw Error('模型响应过大')
    pending+=decoder.decode(part,{stream:true})
    if(!isJSON&&pending.includes('\n')&&!pending.trimStart().startsWith('{')){
      const lines=pending.split('\n')
      pending=lines.pop()
      for(const line of lines){read(line);if(finished)break}
      emit()
      if(finished)break
    }
  }
  pending+=decoder.decode()
  if(!finished&&(isJSON||pending.trimStart().startsWith('{'))){
    const text=JSON.parse(pending)?.choices?.[0]?.message?.content
    if(typeof text==='string')raw=text
    finished=true
  }else if(!finished&&pending)read(pending)
  if(!finished)throw Error('回复中断，请重新发送')
  const output=emit(true)
  if(!output)throw Error('模型没有返回正文')
  return output
}
module.exports={streamReply}
