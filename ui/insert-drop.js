'use strict'
// Capture the native handles before Chromium clears the drag data store.
const chatDrop=(()=>{
  const entryLimit=512,depthLimit=8
  const paths=new WeakMap()
  let scanId=0
  function capture(data){
    const items=Array.from(data.items||[]).slice(0,entryLimit+1).filter(item=>item.kind==='file')
    const files=Array.from(data.files||[]).slice(0,entryLimit+1)
    return items.length?items.map((item,i)=>{
      let entry,file
      try{entry=item.webkitGetAsEntry?.()}catch{}
      if(!entry?.isDirectory)try{file=item.getAsFile()}catch{}
      return {entry,file:file||files[i]}
    }):files.map(file=>({file}))
  }
  function links(data,threads){
    const raw=data.getData('text/uri-list')||data.getData('text/plain')||''
    if(raw.length>24000)throw Error('拖入的链接太长，请分批添加')
    const values=raw.split(/[\r\n]+/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('#'))
    if(!values.length)throw Error('请拖入文件、文件夹、网址或左侧会话')
    return [...new Set(values.map(value=>{
      const ref=/^daylog:\/\/chat\/([\da-f-]{36})$/i.exec(value)
      if(ref){
        const id=ref[1].toLowerCase()
        if(!threads.some(item=>item.id===id))throw Error('当前账号找不到这条会话')
        return 'daylog://chat/'+id
      }
      if(/^https?:\/\/[^\s\\\u0000-\u001f]+$/i.test(value)){
        let url
        try{url=new URL(value)}catch{}
        if(url&&!url.username&&!url.password)return value
      }
      throw Error('仅支持不含账号密码的 HTTP、HTTPS 链接或本账号的会话')
    }))].join('\n')
  }
  function insert(input,text){
    const {value,selectionStart:a,selectionEnd:b}=input
    const addition=(a&&/\S/.test(value[a-1])?' ':'')+text+(b===value.length||/\S/.test(value[b])?' ':'')
    if(value.length-b+a+addition.length>input.maxLength)throw Error('加入链接后会超出输入上限，请先缩短消息')
    input.focus()
    changeChatText(input,()=>input.setRangeText(addition,input.selectionStart,input.selectionEnd,'end'))
  }
  function collect(){
    const rows=[]
    let skipped=0,limited=false
    function add(file,path){
      if(!file||!validChatFile(file)){skipped++;return}
      rows.push({file,path:path||file.name})
    }
    function summary(){
      return [limited?'仅扫描前 '+entryLimit+' 项、最多 '+depthLimit+' 层目录，部分项目未列出':'',
        skipped?'跳过 '+skipped+' 项（隐藏项、依赖目录、空文件、超限或无法读取）':''].filter(Boolean).join('。')
    }
    return {rows,add,summary,skip(){skipped++},limit(){limited=true}}
  }
  function read(start){
    return new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(Error('读取超时')),4000)
      try{start(result=>{clearTimeout(timeout);resolve(result)},error=>{clearTimeout(timeout);reject(error)})}
      catch(error){clearTimeout(timeout);reject(error)}
    })
  }
  async function scan(roots,current){
    const result=collect(),until=Date.now()+15000
    let seen=0
    async function visit({entry,file},parent='',depth=0){
      if(!current())return false
      if(++seen>entryLimit){result.limit();return false}
      if(Date.now()>until)throw Error('读取文件夹时间过长，请缩小选择范围后重试')
      const name=entry?.name||file?.name
      if(!name||parent&&(name.startsWith('.')||entry?.isDirectory&&/^(node_modules|__pycache__|venv)$/i.test(name))){
        result.skip();return true
      }
      const path=parent+name
      if(!entry?.isDirectory){
        if(!file&&entry?.isFile)try{file=await read((ok,bad)=>entry.file(ok,bad))}catch{}
        result.add(file,path)
        return true
      }
      if(depth>=depthLimit){result.limit();return true}
      let reader
      try{reader=entry.createReader()}catch{result.skip();return true}
      while(current()){
        let batch
        try{batch=await read((ok,bad)=>reader.readEntries(ok,bad))}
        catch{result.skip();return true}
        if(!batch.length)break
        for(const child of batch)if(!await visit({entry:child},path+'/',depth+1))return false
      }
      return true
    }
    for(const root of roots)if(!await visit(root))break
    return result
  }
  function commit(input,rows){
    for(const {file,path} of rows)if(path!==file.name)paths.set(file,path)
    attach(rows.map(row=>row.file))
    const box=$('#chatFiles')
    if(box)box.scrollTop=box.scrollHeight
    input.focus()
  }
  function choose(input,result,free,current){
    const {rows}=result
    dialog('选择要添加的附件',
      '<p class="sub">只添加勾选的文件。单个视频最多 1 GB，其他文件最多 500 MB。'+esc(result.summary())+'</p>'+
      '<input type="search" id="dropFilter" placeholder="按文件名、目录或后缀筛选" aria-label="筛选拖入的文件">'+
      '<div class="drop-actions"><button id="dropSelect" class="tiny">选择筛选结果</button><button id="dropClear" class="tiny">清空选择</button><small role="status" id="dropCount"></small></div>'+
      '<div id="dropRows">'+rows.map(({file,path})=>'<label><input type="checkbox"><span dir="auto">'+esc(path)+'</span><small>'+esc(sizeText(file.size))+(binaryAttachment(file)?' · 仅名称和大小':'')+'</small></label>').join('')+'</div>',
      '<button data-do="dismiss">取消</button><button id="dropAdd" class="primary" disabled>添加到草稿</button>')
    const list=Array.from($('#dropRows').querySelectorAll('input')),filter=$('#dropFilter')
    function update(){
      const q=filter.value.trim().toLowerCase()
      const count=list.filter(c=>c.checked).length
      let visible=0,remaining=0
      list.forEach((c,i)=>{
        c.parentElement.hidden=!rows[i].path.toLowerCase().includes(q)
        if(!c.parentElement.hidden){visible++;if(!c.checked)remaining++}
        c.disabled=!c.checked&&count>=free
      })
      $('#dropCount').textContent='匹配 '+visible+' / '+list.length+' 项 · 已选 '+count+' / '+free
      $('#dropSelect').disabled=!remaining||count>=free
      $('#dropSelect').textContent=remaining&&count<free?'再选前 '+Math.min(remaining,free-count)+' 项':'选择匹配项'
      $('#dropClear').disabled=$('#dropAdd').disabled=!count
    }
    filter.oninput=()=>{update();$('#dropRows').scrollTop=0}
    $('#dropRows').onchange=update
    $('#dropSelect').onclick=()=>{
      let left=free-list.filter(c=>c.checked).length
      for(const c of list)if(!c.parentElement.hidden&&!c.checked&&left>0){c.checked=true;left--}
      update()
    }
    $('#dropClear').onclick=()=>{for(const c of list)c.checked=false;update()}
    $('#dropAdd').onclick=()=>{
      const selected=rows.filter((_,i)=>list[i].checked)
      modal.close()
      if(!current())return
      if(selected.length>maxChatFiles-attached().length)return notify('附件数量已变化，请重新拖入')
      commit(input,selected)
    }
    update()
    filter.focus()
  }
  function ready(){
    const input=$('#chatInput')
    if(view==='chat'&&!modal.open&&!sessionInfo?.locked&&state&&!moving&&!switching&&!composerBusy()&&
      input&&!input.disabled&&input.dataset.thread===threadId)return input
  }
  async function consume(data){
    const input=ready()
    if(!input||!data)return
    const generation=sessionInfo.generation,id=++scanId
    const current=()=>id===scanId&&generation===sessionInfo?.generation&&ready()===input
    const roots=capture(data)
    if(!roots.length)return insert(input,links(data,workspace.threads))
    const free=maxChatFiles-attached().length
    if(free<=0)return notify('每条消息最多 '+maxChatFiles+' 个附件，请先移除部分附件')
    const review=roots.length>free||roots.some(({entry,file})=>entry?.isDirectory||!file)
    if(review){
      let result
      try{result=await scan(roots,current)}catch(error){if(current())throw error;return}
      if(!current())return
      if(!result.rows.length)return notify('未找到可添加的文件。'+result.summary())
      return choose(input,result,free,current)
    }
    commit(input,roots.map(({file})=>({file,path:file.name})))
  }
  function highlight(on){
    $('.composer')?.classList.toggle('drop-active',on)
  }
  let sourceId='',generation,marked,busy=false
  const threadButton='.thread-row [data-do="selectThread"]'
  function clearMark(){
    marked?.classList.remove('move-before','move-after')
    marked=null
  }
  function endDrag(){clearMark();sourceId='';highlight(false)}
  function sameGroup(id,target){
    const a=workspace.threads.find(t=>t.id===id),b=workspace.threads.find(t=>t.id===target)
    return a&&b&&a.pinned===b.pinned
  }
  async function move(id,target,after,focus=false){
    if(busy||id===target||!sameGroup(id,target))return
    busy=true
    const account=sessionInfo.generation
    try{
      await call('chatMove',{id,target,after})
      if(sessionInfo?.generation!==account||view!=='chat')return
      titleRevision++
      const threads=await currentThreads()
      const list=$('.thread-list')
      if(sessionInfo?.generation!==account||view!=='chat'||!list)return
      workspace.threads=threads
      const scroll=list.scrollTop
      list.innerHTML=threadRows(threads,threadId)
      filterThreads()
      list.scrollTop=scroll
      if(focus)list.querySelector('[data-val="'+id+'"]')?.focus()
    }finally{busy=false}
  }
  function placement(event){
    const row=event.target.closest('.thread-row')
    const target=row?.querySelector('[data-do="selectThread"]')?.dataset.val
    if(!target||target===sourceId||!sameGroup(sourceId,target))return
    const rect=row.getBoundingClientRect()
    return {row,target,after:event.clientY>=rect.top+rect.height/2}
  }
  function active(){return view==='chat'&&!modal.open&&!sessionInfo?.locked&&state&&!moving&&!switching}
  async function drop(event){
    const id=sourceId
    if(!id)return consume(event.dataTransfer)
    const spot=placement(event)
    endDrag()
    if(!active()||generation!==sessionInfo.generation)return
    if(spot)return move(id,spot.target,spot.after)
    if(event.target.closest('.composer'))return consume(event.dataTransfer)
  }
  document.addEventListener('keydown',event=>{
    if(!event.altKey||!['ArrowUp','ArrowDown'].includes(event.key)||!active())return
    const button=event.target.closest(threadButton)
    if(!button)return
    event.preventDefault()
    const rows=[...document.querySelectorAll('.thread-row:not([hidden]) [data-do="selectThread"]')]
    const after=event.key==='ArrowDown',target=rows[rows.indexOf(button)+(after?1:-1)]
    if(target)move(button.dataset.val,target.dataset.val,after,true).catch(fail)
  })
  document.addEventListener('dragstart',event=>{
    const source=event.target.closest('.thread-row [data-do="selectThread"]')
    if(!source)return
    if(!active()||!workspace.threads.some(t=>t.id===source.dataset.val)){event.preventDefault();return}
    sourceId=source.dataset.val
    generation=sessionInfo.generation
    const url='daylog://chat/'+source.dataset.val
    event.dataTransfer.setData('text/uri-list',url)
    event.dataTransfer.setData('text/plain',url)
    event.dataTransfer.effectAllowed='copyMove'
  })
  document.addEventListener('dragover',event=>{
    clearMark()
    if(sourceId){
      highlight(false)
      if(!active()||generation!==sessionInfo.generation)return
      const spot=placement(event)
      if(spot){
        marked=spot.row
        marked.classList.add(spot.after?'move-after':'move-before')
        event.dataTransfer.dropEffect='move'
        return
      }
      if(!event.target.closest('.composer')||!ready()){event.dataTransfer.dropEffect='none';return}
    }
    if(!ready())return
    event.dataTransfer.dropEffect='copy'
    highlight(true)
  })
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget){clearMark();highlight(false)}})
  document.addEventListener('dragend',endDrag)
  document.addEventListener('drop',()=>highlight(false))
  return {drop,consume,links,capture,scan,path:file=>paths.get(file)||file.name}
})()
