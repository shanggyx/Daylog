'use strict'
const chatFiles=new Map()
const attached=(id=threadId)=>chatFiles.get(id)||[]
const soundChoices=new WeakMap()
const videoAttachment=f=>!(/\.(weba|m4a)$/i.test(f.name))&&(/\.(mp4|mov|webm|mkv|avi)$/i.test(f.name)||f.type?.startsWith('video/'))
const audioAttachment=f=>/\.(wav|mp3|flac|ogg|m4a|aac|opus|weba)$/i.test(f.name)||f.type?.startsWith('audio/')
function soundChoice(file){
  return soundChoices.get(file)??(audioAttachment(file)&&!videoAttachment(file)?'text':'')
}
function soundPicker(file,index){
  if(!audioAttachment(file)&&!videoAttachment(file))return ''
  const choice=soundChoice(file)
  const option=(id,label)=>'<option value="'+id+'" '+(choice===id?'selected':'')+'>'+label+'</option>'
  return '<select class="sound-picker" aria-label="'+esc(file.name)+' 的声音处理" title="本机转写需 T3 语音模型，发送音轨需模型支持 input_audio">'+
    (videoAttachment(file)?option('','仅画面'):'')+option('text','本机转写')+option('audio','发送音轨')+'</select>'
}
document.addEventListener('change',e=>{
  if(!e.target.matches('.sound-picker'))return
  const file=attached()[Number(e.target.closest('.pending-file').dataset.index)]
  if(!file)return
  soundChoices.set(file,e.target.value)
  if(e.target.value==='audio'&&!engine.audio)notify('请先在「管理模型」中为支持声音的模型开启音频输入')
})
const maxChatFiles=9
const validChatFile=file=>file.size>0&&file.size<=(videoAttachment(file)?maxVideo:maxFile)
const binaryAttachment=file=>/\.(bin|exe|dll|sys|so|wasm|class|msi|iso|apk|db|sqlite3?|parquet|npy|npz|safetensors|onnx|rar|7z|tar|gz|bz2|xz)$/i.test(file.name)
function binarySummary(file){
  return {images:[],toolFile:false,text:'二进制附件 '+file.name.slice(0,220)+'，'+file.size+' 字节。没有可解析的文本，仅提供文件名和大小，不能推断文件内容。'}
}
function attach(files){
  if(composerBusy()||modal.open||view!=='chat')return
  const list=[...attached()]
  for(const file of files){
    if(list.length>=maxChatFiles){notify('每条消息最多 '+maxChatFiles+' 个附件');break}
    if(!validChatFile(file)){notify('请检查附件大小，文件、图片与音频最多 500 MB，视频最多 1 GB');continue}
    list.push(file)
  }
  setAttachments(list)
}
function showChatFiles(){
  const box=$('#chatFiles')
  if(!box)return
  revokePictures()
  paintLinks()
  paintLocalAction()
  box.innerHTML=attached().map((f,i)=>fileChip(f,i)).join('')
  if(box.childElementCount)draw()
}
document.addEventListener('change',e=>{
  if(e.target.id==='chatPicker'){attach(e.target.files);e.target.value=''}
})
function waitEvent(el,event,trigger){
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(bad,18000)
    function clear(){clearTimeout(timer);el.removeEventListener(event,ok);el.removeEventListener('error',bad)}
    function ok(){clear();resolve()}
    function bad(){clear();reject(Error('无法解码此视频，请改用浏览器支持的 MP4 或 WebM'))}
    el.addEventListener(event,ok);el.addEventListener('error',bad)
    try{trigger()}catch{bad()}
  })
}
function picture(image,w,h,max){
  if(!w||!h)throw Error('无法读取图像尺寸')
  const scale=Math.min(1,max/Math.max(w,h))
  const c=document.createElement('canvas')
  c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale))
  const ctx=c.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(0,0,c.width,c.height)
  ctx.drawImage(image,0,0,c.width,c.height)
  return c.toDataURL('image/jpeg',0.84)
}
function checkJob(job){
  if(job.cancelled)throw Error('已停止生成')
}
async function sampleVideo(file,n,job){
  const v=document.createElement('video'),url=URL.createObjectURL(file)
  v.muted=true;v.preload='auto'
  const images=[],times=[]
  try{
    await waitEvent(v,'loadeddata',()=>{v.src=url})
    if(v.duration===Infinity){
      await waitEvent(v,'seeked',()=>{v.currentTime=1e10})
    }
    const duration=Number.isFinite(v.duration)?v.duration:v.seekable.length?v.seekable.end(0):0
    if(!duration)throw Error('无法取得视频时长')
    n=Math.max(1,Math.min(n,Math.ceil(duration*2)))
    for(let i=0;i<n;i++){
      checkJob(job)
      const t=duration*(i+0.5)/n
      await waitEvent(v,'seeked',()=>{v.currentTime=t})
      images.push(picture(v,v.videoWidth,v.videoHeight,896))
      times.push(t.toFixed(2))
    }
    return {images,text:'视频时长 '+duration.toFixed(2)+' 秒，以下为 '+times.join('、')+' 秒处的画面，不含音频。'}
  }finally{v.removeAttribute('src');v.load();URL.revokeObjectURL(url)}
}
async function pdfContent(file,job){
  if(file.size>64*1024**2)throw Error('PDF 本地解析上限为 64 MB，请拆分后发送')
  const pdf=await import('../node_modules/pdfjs-dist/build/pdf.min.mjs')
  pdf.GlobalWorkerOptions.workerSrc=new URL('../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',location.href).href
  const task=pdf.getDocument({data:new Uint8Array(await file.arrayBuffer()),isEvalSupported:false,useWorkerFetch:false})
  const timer=setTimeout(()=>task.destroy(),25000)
  try{
    const doc=await task.promise
    let text=''
    for(let i=1;i<=Math.min(30,doc.numPages)&&text.length<16000;i++){
      checkJob(job)
      const page=await doc.getPage(i),content=await page.getTextContent()
      text+=content.items.map(item=>item.str).join(' ')+'\n'
      page.cleanup()
    }
    if(!text.trim())throw Error('未提取到文字，请将扫描页作为图片发送')
    return 'PDF 共 '+doc.numPages+' 页，最多读取前 30 页\n'+text
  }finally{clearTimeout(timer);await task.destroy()}
}
async function officeContent(file,job){
  if(file.size>48*1024**2)throw Error('Office 本地解析上限为 48 MB，请拆分后发送')
  const xml=[],decoder=new TextDecoder()
  let size=0
  const reader=new fflate.Unzip(entry=>{
    if(!/^(word\/document|ppt\/slides\/slide\d+|xl\/(sharedStrings|worksheets\/sheet\d+))\.xml$/i.test(entry.name))return
    if(xml.length>=80)throw Error('Office 文件包含过多页面，请拆分后发送')
    const parts=[]
    entry.ondata=(err,bytes,last)=>{
      if(err)throw err
      if((size+=bytes.length)>12*1024**2)throw Error('解压后内容过大，请拆分后发送')
      parts.push(bytes)
      if(last)xml.push([entry.name,parts])
    }
    entry.start()
  })
  reader.register(fflate.UnzipInflate)
  const step=4096
  const data=new Uint8Array(await file.arrayBuffer())
  for(let i=0;i<data.length;i+=step){
    if(i%1048576===0){checkJob(job);await new Promise(r=>setTimeout(r,0))}
    reader.push(data.subarray(i,i+step),i+step>=data.length)
  }
  let text='',strings=[]
  const tags=(el,name)=>Array.from(el.getElementsByTagNameNS('*',name))
  for(const [name,parts] of xml.sort(([a],[b])=>a.localeCompare(b,'en',{numeric:true}))){
    const raw=decoder.decode(await new Blob(parts).arrayBuffer())
    if(/<!DOCTYPE/i.test(raw))throw Error('不支持此 XML 格式')
    const doc=new DOMParser().parseFromString(raw,'application/xml')
    if(name.endsWith('sharedStrings.xml')){strings=tags(doc,'si').map(n=>n.textContent);continue}
    text+=name+'\n'
    if(name.startsWith('xl/')){
      for(const row of tags(doc,'row')){
        text+=tags(row,'c').map(c=>{
          const val=tags(c,'v')[0]?.textContent??c.textContent
          return c.getAttribute('r')+'='+(c.getAttribute('t')==='s'?strings[Number(val)]:val)
        }).join(' ')+'\n'
        if(text.length>=16000)break
      }
    }else text+=tags(doc,'p').map(n=>n.textContent).join('\n')+'\n'
    if(text.length>=16000)break
  }
  return text
}
async function extract(file,job,sound=''){
  checkJob(job)
  let text='',images=[],audio,toolFile=false
  if(sound){
    const {analyzeSound}=await import('./sound.mjs')
    const limit=Math.floor(180/job.sounds.filter(Boolean).length)
    const track=await analyzeSound(file,sound,limit,()=>checkJob(job),pcm=>call('transcribe',pcm))
    checkJob(job)
    audio=track.audio;text=track.text
  }
  if(sound&&!videoAttachment(file)){
    if(!text)throw Error('未读取到声音')
  }else if(/\.zip$/i.test(file.name)||['application/zip','application/x-zip-compressed'].includes(file.type)){
    const result=await archives.analyze(file,job,t=>{const status=activeChat()===job&&$('#processing');if(status)status.textContent=t},extract)
    text=result.text;images=result.images
  }else if(/\.(pdf)$/i.test(file.name))text=await pdfContent(file,job)
  else if(/\.(docx|pptx|xlsx)$/i.test(file.name))text=await officeContent(file,job)
  else if(file.type.startsWith('video/')||/\.(mov|mp4|webm|mkv|avi)$/i.test(file.name)){
    const result=await sampleVideo(file,Math.min(8,Math.floor(18/job.files.length)),job)
    images=result.images;text=sound?result.text.replace('，不含音频。','。')+'\n'+text:result.text
  }else if(file.type.startsWith('image/')||/\.(jpg|png|webp|jpeg|gif|bmp)$/i.test(file.name)){
    const img=await createImageBitmap(file)
    try{images.push(picture(img,img.width,img.height,1536))}finally{img.close()}
    text='图片（首帧）'
  }else{
    if(binaryAttachment(file))return binarySummary(file)
    const raw=new Uint8Array(await file.slice(0,65536).arrayBuffer())
    const utf16=raw[0]===255&&raw[1]===254?'utf-16le':raw[0]===254&&raw[1]===255?'utf-16be':''
    const decode=encoding=>new TextDecoder(encoding,{fatal:true}).decode(raw,{stream:file.size>raw.length})
    try{text=decode(utf16||'utf-8')}
    catch{
      if(utf16)return binarySummary(file)
      try{text=decode('gb18030')}catch{return binarySummary(file)}
    }
    if(/[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(text))return binarySummary(file)
    toolFile=!utf16
  }
  if(!text.trim()&&!(toolFile&&file.size>65536))throw Error(file.name+' 没有可读取的内容')
  const cap=Math.min(16000,Math.floor(32000/job.files.length))
  return {images,audio,toolFile,toolFormat:toolFile?file.name.match(/\.(csv|json)$/i)?.[1].toLowerCase():undefined,text:'附件 '+file.name.slice(0,220)+'\n'+text.slice(0,cap)+(text.length>cap?'\n[已截取前 '+cap+' 字]':'')}
}
async function prepareInputs(job){
  const inputs=[]
  if(job.sounds?.includes('audio')&&!profilesCache.some(p=>modelKey(p)===job.provider&&p.audio))throw Error('此模型未开启音频输入，请选择本机转写或在管理模型中开启')
  for(const [index,file] of (job.stored||job.files).entries()){
    const sound=job.sounds?.[index]||''
    checkJob(job)
    const progress=message=>{const status=activeChat()===job&&$('#processing');if(status)status.textContent=message}
    progress('正在读取 '+file.name)
    if(job.stored){
      inputs.push(await extract(await readSavedFile(file,job),job,sound))
      continue
    }
    const head=new Uint8Array(await file.slice(0,512).arrayBuffer())
    const id=await call('mediaBegin',{name:file.name,head,size:file.size})
    job.ids.push(id)
    inputs.push(await extract(file,job,sound))
    const step=2*1024*1024
    for(let i=0;i<file.size;i+=step){
      checkJob(job)
      const chunk=new Uint8Array(await file.slice(i,i+step).arrayBuffer())
      await call('mediaChunk',{id,chunk})
      progress('保存附件 '+Math.round(100*(i+chunk.length)/file.size)+'%')
    }
  }
  checkJob(job)
  const status=activeChat()===job&&$('#processing');if(status)status.textContent='正在请求模型'
  return inputs
}
