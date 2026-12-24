import { Input, ALL_FORMATS, BlobSource, AudioBufferSink } from './mediabunny.min.mjs'

const RATE=16000
export function intervals(start,end,limit=180){
  if(end-start<=limit)return [[start,end]]
  const middle=(start+end)/2,span=limit/3
  return [[start,start+span],[middle-span/2,middle+span/2],[end-span,end]]
}

function wav(samples){
  const out=new Uint8Array(44+samples.length*2),v=new DataView(out.buffer)
  const tag=(p,s)=>out.set(new TextEncoder().encode(s),p)
  tag(0,'RIFF');v.setUint32(4,out.length-8,true);tag(8,'WAVEfmt ')
  v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true)
  v.setUint32(24,RATE,true);v.setUint32(28,RATE*2,true)
  v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data')
  v.setUint32(40,out.length-44,true)
  for(let i=0;i<samples.length;i++)v.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,samples[i]))*32767),true)
  return out.toBase64()
}

async function extract(track,limit,check){
  if(!await track.canDecode())throw Error('当前系统不支持此音频编码')
  const start=await track.getFirstTimestamp()
  if(!Number.isFinite(start))throw Error("无法定位音轨")
  const end=await track.getDurationFromMetadata()??await track.computeDuration()
  if(!Number.isFinite(end)||end<=start)throw Error('无法读取音频时长')
  const sink=new AudioBufferSink(track),ranges=intervals(start,end,limit)
  const pcm=new Float32Array(Math.ceil(limit*RATE)+3)
  let offset=0
  for(const [from,to] of ranges){
    const size=Math.ceil((to-from)*RATE)
    let copied=0
    for await(const {buffer,timestamp} of sink.buffers(from,to)){
      check()
      const channels=Array.from({length:buffer.numberOfChannels},(_,i)=>buffer.getChannelData(i))
      const begin=Math.max(0,Math.round((timestamp-from)*RATE))
      const stop=Math.min(size,Math.round((timestamp+buffer.duration-from)*RATE))
      for(let i=begin;i<stop;i++){
        const x=((from-timestamp)+i/RATE)*buffer.sampleRate
        const lo=Math.max(0,Math.floor(x)),hi=Math.min(buffer.length,Math.max(lo+1,Math.floor(x+buffer.sampleRate/RATE)))
        if(lo>=hi)continue
        let value=0
        for(const channel of channels)for(let j=lo;j<hi;j++)value+=channel[j]
        pcm[offset+i]=value/(channels.length*(hi-lo))
        copied++
      }
    }
    if(!copied)throw Error('音轨没有可解码的数据')
    offset+=size
  }
  return {samples:pcm.subarray(0,offset),ranges:ranges.map(r=>r.map(x=>+(x-start).toFixed(3))),partial:ranges.length>1}
}

// Each request has a fixed excerpt budget shared across all audible attachments.
export async function analyzeSound(file,mode,limit,check,transcribe){
  const input=new Input({source:new BlobSource(file),formats:ALL_FORMATS})
  try{
    check()
    const track=await input.getPrimaryAudioTrack()
    if(!track)throw Error('没有音轨，可切回仅画面')
    const {samples,ranges,partial}=await extract(track,limit,check)
    check()
    const evidence=(partial?'音轨节选':'完整音轨')+'（'+ranges.map(([a,b])=>a+'–'+b+' 秒').join('、')+'）'
    if(mode==='audio')return {audio:wav(samples),text:evidence}
    const parts=[]
    let pos=0
    for(const [a,b] of ranges){
      const stop=Math.min(samples.length,pos+Math.round((b-a)*RATE))
      for(let i=pos;i<stop;i+=60*RATE){
        check()
        const segment=samples.slice(i,Math.min(i+60*RATE,stop))
        if(segment.length<4000)continue
        const result=await transcribe(segment)
        parts.push('['+(a+(i-pos)/RATE).toFixed(1)+' 秒] '+result)
      }
      pos=stop
    }
    if(!parts.length)throw Error('音频太短，无法转写')
    return {text:evidence+' · 本机转写\n'+parts.join('\n')}
  }catch(e){throw Error(file.name+' · '+e.message)}
  finally{input.dispose()}
}
