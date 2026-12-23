const fs=require('node:fs'),path=require('node:path')
const {spawn}=require('node:child_process')
const {home}=require('./t3.cjs')
function voiceModel(){
  const file=path.join(home(),'userdata','speech','models','Qwen3-ASR-0.6B-Q8_0.gguf')
  if(!fs.existsSync(file))throw Error('未找到本机语音模型，请在 T3 的语音设置下载 Qwen3-ASR 0.6B Q8_0')
  return file
}
let processing=false
async function transcribe(pcm){
  if(processing)throw Error('语音识别进行中')
  if(!(pcm instanceof Float32Array)||pcm.length<4000||pcm.length>16000*65)throw Error('录音时长需为 0.25 至 60 秒')
  voiceModel()
  processing=true
  try{
    return await new Promise((resolve,reject)=>{
      const child=spawn(process.execPath,[__filename,'--local-asr'],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},windowsHide:true,stdio:['pipe','pipe','ignore']})
      const timer=setTimeout(()=>{child.kill();reject(Error('语音识别超时'))},120000)
      let output=''
      child.stdout.setEncoding('utf8').on('data',s=>{output+=s})
      child.stdin.on('error',()=>{})
      child.once('error',()=>{clearTimeout(timer);reject(Error('无法启动本机语音识别'))})
      child.once('close',code=>{
        clearTimeout(timer)
        if(code!==0)return reject(Error('本机语音识别失败，请检查模型和运行库'))
        const text=output.trim().slice(0,6000)
        if(text)resolve(text)
        else reject(Error('没有识别到语音，请重试'))
      })
      child.stdin.end(Buffer.from(pcm.buffer,pcm.byteOffset,pcm.byteLength))
    })
  }finally{processing=false}
}
async function local(){
  const chunks=[]
  for await(const chunk of process.stdin)chunks.push(chunk)
  const audio=Buffer.concat(chunks)
  if(audio.byteLength%4||audio.byteOffset%4)throw Error('PCM 格式无效')
  const {TranscribeModel}=await import('transcribe-cpp')
  const model=await TranscribeModel.load(voiceModel())
  try{
    const result=await model.transcribe(new Float32Array(audio.buffer,audio.byteOffset,audio.length/4),{nThreads:4})
    process.stdout.write(result.text)
  }finally{model.dispose()}
}
if(require.main===module&&process.argv[2]==='--local-asr')local().catch(e=>{console.error(e);process.exitCode=1})
module.exports={transcribe,voiceModel}
