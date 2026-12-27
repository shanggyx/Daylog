'use strict'
const library=(()=>{
  const title=item=>item.file?'本次草稿 · '+chatDrop.path(item.file):item.path||(item.source==='chat'?'已保存的对话附件':'已保存的随手记附件')
  const fmt=item=>title(item)+' · '+(item.size<1024?item.size+' B':(item.size/1024).toFixed(1)+' KB')+(item.mtimeMs?' · '+new Date(item.mtimeMs).toLocaleString('zh-CN',{hour12:false}):'')
  const range=r=>r.line+(r.end===r.line?'':'–'+r.end)
  const key=r=>range(r)+'\n'+r.text
  function emphasize(value,terms){
    const words=terms.filter(s=>s.length>1).sort((a,b)=>b.length-a.length)
    if(!words.length)return esc(value)
    const needle=new RegExp('('+words.map(s=>s.replace(/[.*+?^$\x7b\x7d()|[\]\\]/g,'\\$&')).join('|')+')','gi')
    return value.split(needle).map((s,i)=>i%2?'<mark>'+esc(s)+'</mark>':esc(s)).join('')
  }
  const supported=f=>/\.(?:txt|md|markdown|csv|tsv|json|jsonl|ini|log|yaml|yml|rst)$/i.test(f.name)&&f.size<=5242880
  const risk=s=>/(?:\bsk-[\w-]{12,}|\bAIza[\w-]{20,}|\bAQ\.[\w-]{16,}|BEGIN .*PRIVATE KEY|(?:password|api[ _-]?key|secret|token|密钥|口令|密码)\s*["']?\s*[:：=]\s*\S+)/i.test(s)
  function intent(){
    const text=$('#chatInput')?.value||''
    if(libraryIntent.boundary(text))return null
    const hit=libraryIntent(text)
    if(hit&&(hit.explicit||['auto','off'].includes(chatTarget)))return hit
    if(!hit&&['auto','off'].includes(chatTarget)&&attached().filter(supported).length===1&&/^(?:请|帮我)?(?:这(?:份|个)?(?:文档|文件|附件|资料)|附件)(?:中|里面|里|有|的内容|讲了|写了)/.test(text)&&!text.includes('【资料引用'))
      return {name:attached().find(supported).name,query:text.replace(/^(?:请|帮我)?(?:这(?:份|个)?(?:文档|文件|附件|资料)|附件)(?:中|里面|里)?/,'')}
  }
  const shouldAsk=()=>!!intent()
  const button=(action,text,cls='tiny')=>`<button type="button" data-lib="${action}" class="${cls}">${text}</button>`
  function open(auto=false,task=false){
    const selector=task?'#jobText':'#chatInput',field=$(selector)
    const busyInput=()=>task?!!(submitting||identifying||approval):composerBusy()
    if(view!==(task?'center':'chat')||!field||field.disabled||busyInput()||voiceSession||switching)return notify('请先完成当前输入')
    const draft=field.value,thread=task?null:threadId,files=task?[]:[...attached()],ask=task?libraryIntent(draft):intent()
    if(ask?.tooLong)return notify('资料问题最多 512 字，请缩短后查找')
    const initialName=ask?.name||'',initialQuery=ask?.query??(draft.length<=512&&!draft.includes('【资料引用')?draft.trim():'')
    let ticket=0,choices=[],current=null,offset=0,rows=[],total=0,locations=[],deep=false,usingMode='rank',pending=false
    let lastName='',lastQuery='',lastFile='',timer
    const selected=new Map()
    dialog('资料问答',`<section id="libraryBox">
      <div class="lib-form">
        <input type="search" id="libName" aria-label="文件名" placeholder="文件名，可留空" maxlength="255" value="${esc(initialName)}">
        <input type="search" id="libQuery" aria-label="问题或关键词" placeholder="想找什么？例如 视频转码怎么用" maxlength="512" value="${esc(initialQuery)}">
        ${button('search',icon('search')+'查找','primary')}
      </div>
      <div class="lib-scope flex">
        <label><input type="checkbox" id="libDeep">含子目录</label>
        ${button('sources',icon('folder-open')+'查找范围')}
        ${grow}${button('file',icon('file-plus-2')+'选文件')}${button('folder',icon('folder-plus')+'加目录')}
      </div>
      <div id="libSources" hidden></div>
      <div id="libStatus" role="status" aria-live="polite"></div>
      <div id="libBrowse" hidden>
        <div class="flex lib-name">${button('back',icon('chevron-left')+'候选')}<strong id="libCurrent" class="clip grow"></strong>
          <select aria-label="检索方式" id="libMode"><option value="rank">按问题查找</option><option value="all">浏览原文</option></select>
        </div>
        <div class="flex lib-tools">
          <input id="libFilter" type="search" maxlength="512" class="grow" aria-label="过滤片段" placeholder="输入关键词过滤原文" hidden>
          ${button('page','选中本页')}${button('clear','清空选择')}${grow}
          ${button('prev','上一页')}<span id="libPage"></span>${button('next','下一页')}
        </div>
      </div>
      <div id="libScroll" tabindex="0"></div>
      <div class="flex lib-footer">
        <div class="grow"><strong id="libCount"></strong><div class="sub" id="libPrivacy"></div></div>
        ${button('copy','复制选段','outline')}${button('insert','插入草稿','primary')}
      </div>
    </section>`)
    const box=$('#libraryBox'),get=s=>box.querySelector(s)
    const status=get('#libStatus'),scroll=get('#libScroll'),name=get('#libName'),query=get('#libQuery'),sources=get('#libSources'),browse=get('#libBrowse')
    const control=k=>get('[data-lib="'+k+'"]')
    const active=()=>modal.open&&box.isConnected&&(task?view==='center'&&field.isConnected:view==='chat'&&thread===threadId)
    modal.addEventListener('close',()=>{
      clearTimeout(timer)
      ticket++
      if(!modal.open||!$('#libraryBox'))call('libraryCancel').catch(()=>{})
    },{once:true})
    function selection(){
      const ordered=[...selected.values()].sort((a,b)=>a.line-b.line)
      return ordered.length?'【资料引用 · '+current.name+'】\n'+ordered.map(r=>'第 '+range(r)+' 行  '+r.text).join('\n'):''
    }
    const stale=()=>current
      ?name.value.trim()!==current.name||query.value.trim()!==lastQuery
      :choices.length>0&&(name.value.trim()!==lastFile||(!lastFile&&!!lastQuery&&query.value.trim()!==lastQuery))
    function update(){
      const size=selected.size,data=selection(),warn=risk(data),old=stale()
      scroll.inert=old
      scroll.classList.toggle('lib-stale',old)
      if(old&&!pending)status.textContent='文件或问题已更改，按 Enter 重新查找后再引用'
      get('#libCount').textContent=size?'已选 '+size+' 段 · '+data.length+' 字':current?'勾选要引用的片段':'仅在本机查找'
      if(size&&!pending){
        const hidden=size-rows.filter(r=>selected.has(key(r))).length
        if(hidden>0)get('#libCount').textContent+=' · '+hidden+' 段不在本页'
      }
      const privacy=get('#libPrivacy')
      privacy.classList.toggle('danger',warn)
      const other=files.filter(f=>f!==current?.file).length
      privacy.textContent=warn?'可能含有密钥或口令，请取消敏感选段':current?.file?'插入时移除这份原附件，Ctrl + Z 可还原':'不调用模型，插入后由你决定是否发送'
      if(!warn&&other)privacy.textContent+=' · 另有 '+other+' 份附件将保留'
      for(const k of ['insert','copy'])control(k).disabled=!size||pending||warn||old
      control('clear').disabled=!size
      control('page').disabled=old||!rows.some(r=>r.text.trim()&&!risk(r.text)&&!selected.has(key(r)))||pending
      control('prev').disabled=old||!offset||pending
      control('next').disabled=old||offset+rows.length>=total||pending
      get('#libMode').disabled=old
      get('#libFilter').disabled=old
      for(const input of box.querySelectorAll('[data-row]'))input.checked=selected.has(key(rows[Number(input.dataset.row)]))
    }
    function displayItems(restore=true){
      if(restore){name.value=lastFile;query.value=lastQuery}
      current=null
      rows=[]
      selected.clear()
      browse.hidden=true
      status.textContent=lastName
      scroll.innerHTML=choices.map((item,i)=>`<button class="lib-source" data-lib="item" data-index="${i}">
        ${icon(item.file?'paperclip':item.path?'file-text':'book-marked')}
        <span class="grow"><b>${esc(item.name)}</b><span>${esc(fmt(item))}</span></span>${item.hits?esc(item.hits)+' 处':''}${icon('chevron-right')}</button>`).join('')||
        '<div class="lib-none"><strong>没有找到匹配资料</strong><p>试试简短的关键词，勾选「含子目录」，或直接选文件。</p><p>支持 5 MB 以内的常见文本。自动跳过隐藏、敏感、链接和受保护的位置。</p></div>'
      scroll.scrollTop=0
      draw()
      update()
    }
    function sourceList(data){
      locations=data.locations
      sources.innerHTML=`<b>默认位置</b> · 桌面、文档、下载（按文件名还会查本次草稿和最近 500 份已保存文本附件）
        <div class="sub">${esc([...new Set(data.directories)].join('　'))}</div>
        ${locations.map((p,i)=>'<div class="flex"><span class="grow">'+esc(p)+'</span><button data-lib="forget" data-index="'+i+'">移除位置</button></div>').join('')}
        <div class="sub">选定的位置保存在当前账户。移除位置不会删除文件。无文件名时只查磁盘正文，最多 80 份或 16 MB。</div>`
    }
    async function busy(label,task){
      clearTimeout(timer)
      const id=++ticket
      pending=true
      status.textContent=label
      update()
      const alive=()=>active()&&ticket===id
      try{await task(alive)}
      catch(e){if(alive())status.textContent=e.message||String(e)}
      finally{if(alive()){pending=false;update()}}
    }
    function search(prefer=false,prepare=false){
      const n=name.value.trim(),q=prepare?'':query.value.trim()
      if(prefer&&current&&n===current.name&&deep===get('#libDeep').checked){
        if(lastQuery!==q)selected.clear()
        lastQuery=q
        usingMode='rank'
        get('#libMode').value=usingMode
        get('#libFilter').hidden=true
        return readPage(0)
      }
      deep=get('#libDeep').checked
      return busy('正在本机查找…',async alive=>{
        browse.hidden=true
        current=null;selected.clear();choices=[];rows=[]
        scroll.replaceChildren()
        const result=await call('librarySearch',{name:n,query:q,deep})
        if(!alive())return
        sourceList(result)
        const local=files.filter(file=>supported(file)&&file.name.toLowerCase().includes(n.toLowerCase())&&(n||!q)).map(file=>({file,name:file.name,size:file.size,mtimeMs:file.lastModified}))
        choices=local.concat(result.items)
        lastName=(deep?'含子目录':'仅查顶层')+' · '+choices.length+' 个候选'+(n?' · 按文件名查找':q?' · 已查 '+result.scanned+' 份磁盘文本':'')+(result.limited?' · 已达查找上限，结果不完整':'')
        lastQuery=q
        lastFile=n
        displayItems(false)
        if(prepare){
          status.textContent='确认上方问题和查找范围后，点击「查找」搜索磁盘正文'
          return
        }
        if(name.value.trim()!==n||query.value.trim()!==q){
          status.textContent='按 Enter 查找新问题，下面是上次的结果'
          return
        }
        const exact=choices.filter(item=>[item.name,item.name.replace(/\.[^.]+$/,'')].some(v=>v.toLowerCase()===n.toLowerCase()))
        if(prefer&&n&&exact.length===1&&!result.limited)return show(exact[0])
      })
    }
    function show(item){
      current=item
      name.value=item.name
      selected.clear()
      rows=[];total=0;offset=0;usingMode='rank'
      browse.hidden=false;sources.hidden=true
      get('#libCurrent').textContent=item.path||item.name+'  ·  '+title(item)
      get('#libCurrent').title=fmt(item)
      get('#libMode').value=usingMode
      get('#libFilter').hidden=true;get('#libFilter').value=''
      return readPage(0)
    }
    function readPage(start){
      const item=current
      if(!item)return
      const q=usingMode==='all'?get('#libFilter').value:lastQuery
      return busy('正在读取原文…',async alive=>{
        rows=[];total=0;offset=0
        scroll.replaceChildren()
        const bytes=item.file?new Uint8Array(await item.file.arrayBuffer()):undefined
        if(!alive())return
        let data
        try{data=await call('libraryRead',{id:item.id,name:item.name,bytes,mode:usingMode,query:q,offset:start})}
        catch(e){if(alive())selected.clear();throw e}
        if(!alive())return
        rows=data.rows;total=data.total;offset=start
        status.textContent='共 '+data.lines+' 行 · '+total+' 个片段'+(usingMode==='rank'&&data.terms.length?' · 关键词 '+data.terms.filter((w,i,a)=>!a.some(v=>v!==w&&v.includes(w))).slice(0,5).join(' / '):'')+' · '+(deep?'含子目录':'仅查顶层')
        get('#libPage').textContent=(total?Math.floor(start/40)+1:0)+' / '+Math.ceil(total/40)
        const summary=usingMode==='rank'&&!start&&total?`<div class="lib-answer"><b>${data.terms.length?'最相关的原文':'全文抽样 · 按原文顺序'}</b><div>${esc(data.answer)}</div></div>`:''
        scroll.innerHTML=summary+(rows.map((r,i)=>`<label class="lib-line${risk(r.text)?' danger':''}">
          <input type="checkbox" aria-label="选择第 ${range(r)} 行" data-row="${i}" ${r.text.trim()?'':'disabled'}>
          <span>${range(r)}</span><span>${emphasize(r.text,data.terms)}</span></label>`).join('')||'<div class="lib-none">'+esc(data.answer)+'<p>可以切换到「浏览原文」再过滤。</p></div>')
        scroll.scrollTop=0
      })
    }
    function insert(){
      const data=selection(),input=$(selector)
      if(!data||pending||stale()||risk(data))return
      if(!active()||!input||input.value!==draft||input.disabled||busyInput()||(!task&&(files.length!==attached().length||files.some((f,i)=>f!==attached()[i]))))
        return notify('草稿或附件已变动，请重新打开资料问答')
      const base=draft.replace(/^\/资料\s*/,'').trimEnd()
      const value=(base?base+'\n\n':'')+data
      if(value.length>input.maxLength)return notify('插入后超过 '+input.maxLength+' 字，请减少选择')
      if(task){
        input.value=value
        input.dispatchEvent(new Event('input',{bubbles:true}))
        modal.close()
        input.focus()
        input.setSelectionRange(value.length,value.length)
        return
      }
      changeChatText(input,()=>{
        input.value=value
        if(current.file)chatFiles.set(thread,files.filter(f=>f!==current.file))
      })
      showChatFiles()
      modal.close()
      input.focus()
      input.setSelectionRange(value.length,value.length)
    }
    function manage(action,i){
      return busy('正在更新查找范围…',async alive=>{
        const paths=await call(action==='forget'?'libraryForget':'libraryChoose',{location:locations[i],folder:action==='folder'})
        if(!alive())return
        if(!paths){status.textContent='已取消选择';return}
        if(action==='file')name.value=paths[0].split(/[\\/]/).pop()
        if(action!=='file')sources.hidden=false
        return search(action==='file')
      })
    }
    box.addEventListener('click',event=>{
      const b=event.target.closest('button[data-lib]')
      if(!b||b.disabled||!active())return
      const k=b.dataset.lib,i=Number(b.dataset.index)
      if(k==='sources'){sources.hidden=!sources.hidden;return}
      if(k==='search')return search(true)
      if(k==='back'){++ticket;pending=false;clearTimeout(timer);return displayItems()}
      if(['folder','file','forget'].includes(k))return manage(k,i)
      if(k==='item'&&!stale()){lastQuery=query.value.trim();return show(choices[i])}
      if(k==='prev'||k==='next')return readPage(offset+(k==='prev'?-40:40))
      if(k==='insert')return insert()
      if(k==='copy')return call('copy',selection()).then(()=>{if(active())status.textContent='已复制所选片段'}).catch(fail)
      if(k==='page')for(const r of rows){if(r.text.trim()&&!risk(r.text))selected.set(key(r),r)}
      if(k==='clear')selected.clear()
      update()
    })
    box.addEventListener('keydown',e=>{
      if(e.isComposing||e.keyCode===229)return
      if(e.key==='Escape'&&e.target.matches('input[type=search]')){
        e.preventDefault()
        modal.close()
        return
      }
      if(e.key!=='Enter')return
      if(e.target===name||e.target===query){e.preventDefault();search(true)}
      if(e.target===get('#libFilter')){e.preventDefault();readPage(0)}
    })
    box.addEventListener('input',e=>{
      if(e.target===get('#libFilter')){clearTimeout(timer);timer=setTimeout(()=>{if(!stale())readPage(0)},180)}
      if(e.target===name||e.target===query){
        status.textContent=current&&!stale()?'已恢复当前查找条件':'按 Enter 重新查找，当前结果尚未更新'
        update()
      }
    })
    box.addEventListener('change',e=>{
      if(e.target===get('#libMode')){
        usingMode=e.target.value
        const filter=get('#libFilter')
        filter.hidden=usingMode!=='all'
        if(!filter.hidden)filter.focus()
        return readPage(0)
      }
      if(e.target===get('#libDeep'))return search(false)
      if(!e.target.hasAttribute('data-row'))return
      const r=rows[Number(e.target.dataset.row)]
      if(r){if(e.target.checked)selected.set(key(r),r);else selected.delete(key(r))}
      update()
    })
    if(!initialName&&initialQuery)search(false,true)
    else search(auto||!!initialName)
    if(initialName||initialQuery)query.focus()
    else name.focus()
  }
  return {open,shouldAsk}
})()
