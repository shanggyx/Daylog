'use strict'
let currentOriginal
function stopOriginal(){
  currentOriginal?.dispose()
  currentOriginal=null
}
function originalDialog(row){
  dialog(row.title,
    '<div class="orig-meta"><span>'+esc(row.name)+' · 记录于 '+new Date(row.ts).toLocaleString('zh-CN')+'</span><span id="origSize"></span></div>'+
    '<section class="orig-stage"><div class="orig-tools"></div><div class="orig-content" aria-live="polite"></div></section>'+
    '<div class="orig-path"><span class="clip">'+esc(row.detail)+'</span></div>',
    (!row.disabled?btn('omit',row.omitted?'恢复总结':'排除总结','outline',row.id):'<span class="sub">不参与总结</span>')+
    grow+'<button id="origRefresh" title="重新读取原件" aria-label="重新读取原件">'+icon('refresh-cw')+'</button>'+
    '<button id="origReveal" class="outline" disabled>'+icon('folder-open')+'定位文件</button>'+
    '<button id="origOpen" class="primary" disabled>'+icon('external-link')+'打开原件</button>')
  const box=$('.orig-content'),tools=$('.orig-tools'),urls=[]
  let info,job,revision=0,back
  const current=()=>currentOriginal===session&&modal.open&&box.isConnected
  function reset(){
    if(job){job.cancelled=true;job.cancel?.()}
    for(const el of box.querySelectorAll('audio,video')){el.pause();el.removeAttribute('src');el.load()}
    for(const u of urls.splice(0))URL.revokeObjectURL(u)
    box.replaceChildren();tools.replaceChildren()
    box.scrollTo(0,0)
  }
  const session=currentOriginal={dispose(){
    reset()
    if(info)call('originalClose',info.token).catch(()=>{})
    modal.removeEventListener('close',closed)
  }}
  function closed(){if(!modal.open&&session===currentOriginal)stopOriginal()}
  modal.addEventListener('close',closed)
  function button(text,fn,tip){
    const b=document.createElement('button')
    b.type='button';b.textContent=text;b.title=tip||text
    b.onclick=async()=>{
      if(b.dataset.busy)return
      b.dataset.busy=1
      try{await fn()}catch(e){if(current()&&b.isConnected)fail(e)}
      finally{delete b.dataset.busy}
    }
    return b
  }
  const label=text=>{const title=document.createElement('span');title.className='clip';title.textContent=text;tools.append(title);return title}
  function message(text){
    const p=document.createElement('p');p.className='orig-empty';p.textContent=text;box.replaceChildren(p)
  }
  function localFile(meta,task){
    async function read(start,end){
      if(task.cancelled)throw Error('已关闭')
      return call('originalRead',{token:meta.token,start,end})
    }
    // Archive readers and PDF.js ask for exact intervals, never a renderer-provided path.
    return {size:meta.size,name:row.title,slice(start,end=meta.size){
      start=Math.max(0,Math.min(meta.size,start));end=Math.min(meta.size,end)
      const stream=()=>{let pos=start;return new ReadableStream({async pull(c){
        if(pos>=end)return c.close()
        const next=Math.min(pos+262144,end)
        const b=await read(pos,next)
        pos=next;c.enqueue(b)
      }})}
      return {stream,arrayBuffer:()=>new Response(stream()).arrayBuffer()}
    }}
  }
  function mediaView(type,url,t){
    const tag=type.startsWith('image/')?'img':type.split('/')[0]
    const el=document.createElement(tag)
    el.onerror=()=>{
      if(t.cancelled)return
      t.cancel?.()
      message('无法解码此文件。请刷新预览或使用默认应用打开。')
    }
    if(tag==='img'){
      el.alt=row.title
      el.onload=()=>{if(!t.cancelled)label(el.naturalWidth+' × '+el.naturalHeight)}
    }else{el.controls=true;el.preload='metadata'}
    el.src=url
    box.replaceChildren(el)
    if(tag==='img'){
      const file=info
      t.cancel=mountPhoto(el,url.startsWith('daylog-media:')?{
        file,
        read:async()=>new Blob([await localFile(file,t).slice(0).arrayBuffer()],{type}),
        more:[['copy','复制路径',()=>$('.orig-path button').click()],
          ['folder-open','定位文件',()=>$('#origReveal').click()]]
      }:{})
    }
  }
  async function show(file,t,src){
    const ext=file.name.split('.').pop().toLowerCase()
    if(!file.size)return message('这是一个空文件')
    if(src&&info.mime)return mediaView(info.mime,src,t)
    if(!src&&/^(png|jpe?g|gif|webp|bmp|avif|webm|mp4|wav|mp3)$/.test(ext)){
      const type=/^(mp4|webm)$/.test(ext)?'video/':/^(mp3|wav)$/.test(ext)?'audio/':'image/'
      const mime=type+(ext==='jpg'?'jpeg':ext==='mp3'?'mpeg':ext)
      const url=URL.createObjectURL(file.slice(0,file.size,mime))
      urls.push(url);return mediaView(mime,url,t)
    }
    if(ext==='pdf')return originalPDF(file,t,box,tools,button,label,message)
    if(ext==='zip'&&src){
      const entries=await archives.directory(file)
      if(t.cancelled)return
      if(!entries.length)return message('压缩包内没有文件')
      back=()=>{reset();job={};list()}
      function list(){
        label(entries.length+' 个文件')
        const search=document.createElement('input')
        search.type='search';search.placeholder='筛选压缩包内文件';tools.append(search)
        const drawList=()=>{
          const query=search.value.toLowerCase()
          const rows=entries.filter(r=>r.name.toLowerCase().includes(query))
          if(!rows.length)return message('没有匹配的文件')
          box.replaceChildren(...rows.map(r=>{
            const b=button('',()=>openEntry(r),r.name)
            b.className='orig-entry'
            b.innerHTML='<span class="clip">'+esc(r.name)+'</span><small>'+sizeText(r.size)+'</small>'
            return b
          }))
        }
        search.oninput=drawList;drawList()
      }
      async function openEntry(r){
        reset()
        const item=job={}
        tools.append(button('‹ 返回目录',back));label(r.name)
        message('正在读取所选文件…')
        try{
          const blob=await originalInflate(localFile(info,item),r,item)
          if(!item.cancelled)await show(new File([blob],r.name),item)
        }catch(e){if(!item.cancelled)message(e.message)}
      }
      return list()
    }
    if(/^(docx|pptx|xlsx)$/.test(ext)){
      const text=await originalOffice(file,ext,t)
      if(t.cancelled)return
      label('正文预览 · 原排版请打开原件')
      const article=document.createElement('article');article.className='orig-paper'
      article.textContent=text||'没有可显示的正文'
      box.replaceChildren(article);return
    }
    if(!/^(txt|md|markdown|rst|jsonl?|xml|html?|css|scss|tsx?|jsx?|[cm]js|py|go|rs|java|kt|c|h|cpp|hpp|cs|vue|sql|log|ya?ml|toml|ini|csv|tsv|ps1|sh|bat|rb|php|tex|srt|ipynb)$/.test(ext)){
      return message(!src?'此格式请在压缩软件中查看':info.canOpen?'请点击「打开原件」，使用系统默认应用查看。':'此格式暂不支持预览，可定位到所在文件夹。')
    }
    const step=65536
    const count=Math.ceil(file.size/step)
    let page=0,sequence=0
    const prev=button('上一段',()=>renderText(page-1)),next=button('下一段',()=>renderText(page+1))
    const pos=label('')
    if(count>1)tools.append(prev,next)
    let raw=count>1||!['markdown','md'].includes(ext),text
    const article=document.createElement('article')
    async function paint(){
      article.className=raw?'orig-plain':'orig-paper formatted'
      if(!raw){await loadMarkdown();if(!t.cancelled&&!raw)paintMarkdown(article,text)}
      else article.textContent=text
    }
    if(!raw){
      const toggle=button('查看源码',()=>{raw=!raw;toggle.textContent=raw?'排版预览':'查看源码';return paint()})
      tools.append(toggle)
    }
    tools.append(button('复制正文',()=>act('copy',text)))
    async function renderText(n){
      if(n<0||n>=count)return
      const request=++sequence
      const bytes=new Uint8Array(await file.slice(n*step,(n+1)*step+3).arrayBuffer())
      if(t.cancelled||request!==sequence)return
      let start=0,end=Math.min(step,bytes.length)
      while(n&&(bytes[start]&192)===128)start++
      while(end<bytes.length&&(bytes[end]&192)===128)end++
      const slice=bytes.subarray(start,end)
      try{text=new TextDecoder('utf-8',{fatal:true}).decode(slice)}
      catch{text=new TextDecoder('gb18030').decode(slice)}
      page=n;prev.disabled=n===0;next.disabled=n===count-1
      pos.textContent=count>1?'第 '+(n+1)+' / '+count+' 段':ext.toUpperCase()
      await paint()
      if(!t.cancelled){box.replaceChildren(article);box.scrollTop=0}
    }
    return renderText(0)
  }
  async function load(){
    const n=++revision
    reset()
    if(info){call('originalClose',info.token).catch(()=>{});info=null}
    const t=job={}
    const open=$('#origOpen'),reveal=$('#origReveal')
    open.disabled=reveal.disabled=true
    $('#origSize').textContent=''
    $('.orig-path span').textContent=row.detail
    $('.orig-path span').removeAttribute('title')
    $('.orig-path button')?.remove()
    message('正在读取原件…')
    try{
      const result=await call('originalOpen',row.id)
      if(!current()||n!==revision){call('originalClose',result.token).catch(()=>{});return}
      info=result
      const path=$('.orig-path span')
      path.title=path.textContent=info.file
      const copy=button('复制路径',()=>act('copy',info.file))
      $('.orig-path').replaceChildren(path,copy)
      $('#origSize').textContent=sizeText(info.size)+(Math.abs(info.mtime-row.ts)>1?' · 文件已更新，显示当前版本':'')
      const locate=launch=>call('originalTarget',{token:info.token,launch}).catch(e=>{if(current())fail(e)})
      open.disabled=!info.canOpen;open.onclick=()=>locate(true)
      reveal.disabled=false;reveal.onclick=()=>locate(false)
      await show(localFile(result,t),t,'daylog-media://original/'+result.token)
    }catch(e){if(!t.cancelled&&current()&&n===revision)message(e.message)}
  }
  $('#origRefresh').onclick=load
  return load()
}
async function originalInflate(file,row,task){
  if(!row||row.flags&1||![0,8].includes(row.method))throw Error('不支持加密或特殊压缩方式，请打开原件查看。')
  return archives.inflate(file,row,task,()=>{})
}
async function originalOffice(file,ext,task){
  const entries=await archives.directory(file)
  const pattern=ext==='docx'?/^word\/document\.xml$/:ext==='pptx'?/^ppt\/slides\/slide\d+\.xml$/:/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/
  const parts=entries.filter(r=>pattern.test(r.name)).sort((a,b)=>a.name.localeCompare(b.name,'en',{numeric:true}))
  if(!parts.length)throw Error('未找到 Office 正文，请打开原件查看。')
  let total=0,text='',strings=[]
  const tags=(el,key)=>Array.from(el.getElementsByTagNameNS('*',key))
  for(const r of parts){
    if(task.cancelled)return
    if((total+=r.size)>8*1024**2||text.length>250000)return text+'\n… 其余内容请打开原件查看'
    const raw=await (await originalInflate(file,r,task)).text()
    if(/<!DOCTYPE|<!ENTITY/i.test(raw))throw Error('不支持该 XML 格式')
    const doc=new DOMParser().parseFromString(raw,'application/xml')
    if(doc.querySelector('parsererror'))throw Error('文档结构无效，请打开原件查看。')
    if(r.name.includes('sharedStrings'))strings=tags(doc,'si').map(el=>el.textContent)
    else if(ext==='xlsx'){
      text+=r.name.split('/').pop().replace('.xml','')+'\n'
      for(const line of tags(doc,'row')){
        for(const c of tags(line,'c')){
          const v=tags(c,'v')[0]?.textContent??c.textContent
          text+=(c.getAttribute('t')==='s'?strings[Number(v)]||'':v)+'\t'
          if(text.length>250000)return text+'\n… 其余内容请打开原件查看'
        }
        text+='\n'
      }
    }else{
      if(ext==='pptx')text+='第 '+r.name.match(/\d+/)[0]+' 页\n'
      text+=tags(doc,'p').map(el=>tags(el,'t').map(v=>v.textContent).join('')).join('\n')+'\n'
    }
  }
  return text.trim()
}
async function originalPDF(file,t,box,tools,button,label,message){
  const pdf=await import('../node_modules/pdfjs-dist/build/pdf.min.mjs')
  if(t.cancelled)return
  pdf.GlobalWorkerOptions.workerSrc=new URL('../node_modules/pdfjs-dist/build/pdf.worker.min.mjs',location.href).href
  const chunk=65536,first=new Uint8Array(await file.slice(0,chunk).arrayBuffer())
  if(t.cancelled)return
  const range=new pdf.PDFDataRangeTransport(file.size,first)
  range.requestDataRange=async(start,end)=>{
    try{
      const bytes=new Uint8Array(await file.slice(start,end).arrayBuffer())
      if(!t.cancelled)range.onDataRange(start,bytes)
    }catch(e){if(!t.cancelled){t.cancel();message(e.message)}}
  }
  const task=pdf.getDocument({range,length:file.size,rangeChunkSize:chunk,disableStream:true,disableAutoFetch:true,
    isEvalSupported:false,useWorkerFetch:false,enableXfa:false,isOffscreenCanvasSupported:false,maxImageSize:24000000})
  let drawing,busy=false,pageNo=1
  t.cancel=()=>{t.cancelled=true;drawing?.cancel();task.destroy().catch(()=>{})}
  task.onPassword=()=>{if(!t.cancelled){t.cancel();message('PDF 需要密码，请打开原件。')}}
  let doc
  try{doc=await task.promise}catch{if(!t.cancelled)message('PDF 需要密码或无法读取，请打开原件。');return}
  if(t.cancelled)return
  const pos=label('PDF')
  const prev=button('上一页',()=>paint(pageNo-1)),next=button('下一页',()=>paint(pageNo+1))
  tools.append(prev,next)
  async function paint(n){
    if(busy||t.cancelled||n<1||n>doc.numPages)return
    busy=true
    try{
      const page=await doc.getPage(n)
      if(t.cancelled)return
      const v=page.getViewport({scale:1})
      const scale=Math.min(1800/v.width,2400/v.height,2)
      const viewport=page.getViewport({scale}),canvas=document.createElement('canvas')
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
      drawing=page.render({canvas,viewport,annotationMode:0})
      await drawing.promise
      page.cleanup()
      if(t.cancelled)return
      box.replaceChildren(canvas);box.scrollTop=0;pageNo=n
      pos.textContent='PDF · '+n+' / '+doc.numPages+' 页'
      prev.disabled=n===1;next.disabled=n===doc.numPages
    }finally{busy=false}
  }
  await paint(1)
}
