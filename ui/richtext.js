'use strict'
// Parse before Markdown escapes. Sanitize first, then typeset only known tokens.
function mathMarkdown(parser){
  const expressions=[]
  const pairs=[['$$','$$'],['\\[','\\]'],['\\(','\\)'],['$','$']]
  function token(src){
    const pair=pairs.find(([open])=>src.startsWith(open))
    if(!pair)return
    const [open,close]=pair,display=open==='$$'||open==='\\['
    if(open==='$'&&/^\$\s/.test(src))return
    let end=open.length
    while((end=src.indexOf(close,end))>=0){
      let slashes=0
      for(let i=end-1;i>=0&&src[i]==='\\';i--)slashes++
      if(slashes%2){end+=close.length;continue}
      const body=src.slice(open.length,end)
      if(!body.trim()||body.length>2048||(!display&&body.includes('\n')))return
      if(open==='$'&&(/\s$/.test(body)||/\d/.test(src[end+1]||'')))return
      return {type:'sgMath',raw:src.slice(0,end+close.length),body,display}
    }
  }
  function renderer(t){
    return '<span data-eq="'+(expressions.push(t)-1)+'"></span>'
  }
  parser.use({extensions:[{
    name:'sgMath',level:'inline',start:src=>src.search(/\$|\\[\[(]/),tokenizer:token,renderer
  },{
    name:'sgDisplay',level:'block',start:src=>src.search(/^(?:\$\$|\\\[)/m),
    tokenizer(src){
      if(!src.startsWith('$$')&&!src.startsWith('\\['))return
      const t=token(src)
      if(t&&/^[ \t]*(?:\n|$)/.test(src.slice(t.raw.length)))return {...t,type:'sgDisplay'}
    },renderer
  }]})
  return {
    parse(text){expressions.length=0;return parser.parse(text)},
    render(fragment){
      for(const el of fragment.querySelectorAll('span[data-eq]')){
        const t=expressions[Number(el.dataset.eq)]
        el.removeAttribute('data-eq')
        if(!t)continue
        try{
          katex.render(t.body,el,{output:'mathml',displayMode:t.display,trust:false,strict:'ignore',throwOnError:true,maxSize:20,maxExpand:500})
          el.className=t.display?'mathBlock':'mathInline'
        }catch{el.textContent=t.raw;el.className='mathInvalid';el.title='公式尚未闭合或包含不支持的命令'}
      }
      expressions.length=0
    }
  }
}

// Transform the selected source, never the preview DOM. Positions use the
// textarea's UTF-16 offsets, including for Chinese text and emoji.
function markdownEdit(value,start,end,kind){
  let selected=value.slice(start,end)
  const change=(text,offset=0,count=text.length)=>({start,end,text,offset,count})
  const tick=String.fromCharCode(96)
  const fence=s=>tick.repeat(1+(s.match(/\x60+/g)||[]).reduce((n,x)=>Math.max(n,x.length),0))
  const marks={bold:'**',italic:'*',strike:'~~',inline:fence(selected)}
  if(Object.hasOwn(marks,kind)){
    const mark=marks[kind],n=mark.length
    if(start>=n&&value.slice(start-n,start)===mark&&value.slice(end,end+n)===mark){
      start-=n;end+=n
      return change(selected)
    }
    const body=selected||({bold:'粗体',italic:'斜体',strike:'删除线',inline:'代码'})[kind]
    const pad=kind==='inline'&&(body.startsWith(tick)||body.endsWith(tick))?' ':''
    return change(mark+pad+body+pad+mark,n+pad.length,body.length)
  }
  if(kind==='math'||kind==='display'){
    const body=selected||'\\frac{a}{b}'
    const left=kind==='math'?'$':(start&&value[start-1]!=='\n'?'\n':'')+'$$\n'
    const right=kind==='math'?'$':'\n$$'+(end<value.length&&value[end]!=='\n'?'\n':'')
    return change(left+body+right,left.length,body.length)
  }
  if(kind==='link'){
    const label=selected||'链接文字'
    if(/^https?:\/\/\S+$/i.test(selected))return change('[链接文字]('+selected+')',1,4)
    return change('['+label+'](https://)',label.length+3,8)
  }
  if(kind==='block'||kind==='table'){
    const before=start&&value[start-1]!=='\n'?'\n':''
    const after=end<value.length&&value[end]!=='\n'?'\n':''
    if(kind==='block'){
      const marker=fence(selected).padEnd(3,tick)
      const body=selected||'代码'
      return change(before+marker+'\n'+body+(body.endsWith('\n')?'':'\n')+marker+after,before.length+marker.length+1,body.length)
    }
    const body=selected.replaceAll('|','\\|').replaceAll('\n',' ')||'内容'
    const head='| 项目 | 说明 |\n| --- | --- |\n| '
    return change(before+head+body+' | 备注 |'+after,before.length+head.length,body.length)
  }
  start=value.slice(0,start).lastIndexOf('\n')+1
  if(end>start&&value[end-1]==='\n')end--
  const stop=value.indexOf('\n',end)
  end=stop<0?value.length:stop
  const lines=value.slice(start,end).split('\n')
  const prefix=i=>({heading:'## ',quote:'> ',bullet:'- ',number:(i+1)+'. ',task:'- [ ] '})[kind]
  const undo=lines.every((line,i)=>line.startsWith(prefix(i)))
  const result=lines.map((line,i)=>undo?line.slice(prefix(i).length):prefix(i)+line).join('\n')
  return change(result,lines.length===1&&!undo?prefix(0).length:0,lines.length===1&&!undo?lines[0].length:result.length)
}

let chatMath,libraryLoad
function loadMarkdown(){
  return libraryLoad??=Promise.all(['marked','purify','katex'].map(name=>new Promise((resolve,reject)=>{
    const script=document.createElement('script')
    script.src=name+'.js'
    script.onload=resolve
    script.onerror=()=>reject(Error('排版模块加载失败'))
    document.head.append(script)
  }))).then(()=>{
const chatParser=new marked.Marked({gfm:true,breaks:true,renderer:{
  html:token=>esc(token.raw),
  image:token=>esc(token.text||'图片')
}})
chatMath=mathMarkdown(chatParser)
  }).catch(e=>{libraryLoad=null;throw e})
}
function paintMarkdown(box,source){
  box.classList.remove('plain')
  // No raw HTML, remote images, IDs or event attributes. Insert a sanitized fragment once.
  if(source.length>80000){box.textContent=source;box.classList.add('plain');return}
  try{
    const fragment=DOMPurify.sanitize(chatMath.parse(source),{
      RETURN_DOM_FRAGMENT:true,ALLOW_DATA_ATTR:false,ALLOW_ARIA_ATTR:false,
      ALLOWED_TAGS:['h1','h2','h3','h4','h5','h6','p','em','strong','del','code','pre','blockquote','ul','ol','li','input','br','hr','a','table','thead','tbody','th','td','tr','span'],
      ALLOWED_ATTR:['href','data-eq','type','checked','disabled','start','class']
    })
    for(const input of fragment.querySelectorAll('input')){input.type='checkbox';input.disabled=true}
    for(const a of fragment.querySelectorAll('a')){
      const link=a.getAttribute('href')
      a.removeAttribute('href')
      if(/^https?:\/\//i.test(link)&&link.length<=2048){
        a.href=link;a.title=link
      }
    }
    for(const pre of fragment.querySelectorAll('pre')){
      const label=pre.firstElementChild?.className?.replace(/^language-/,'').slice(0,30)
      const snippet=document.createElement('div')
      snippet.className='snippet'
      snippet.innerHTML='<div class="flex">'+esc(label||'代码')+grow+btn('copyCode',icon('copy')+'复制','tiny')+'</div>'
      pre.replaceWith(snippet)
      snippet.append(pre)
    }
    chatMath.render(fragment)
    box.replaceChildren(fragment)
  }catch{box.textContent=source;box.classList.add('plain')}
}
document.addEventListener('click',e=>{
  const a=e.target.closest('.formatted a')
  if(!a)return
  e.preventDefault()
  if(a.href)call('chatLink',a.href,a).catch(fail)
})
const formatOptions=[
  ['heading','heading-2','标题'],['bold','bold','加粗'],['italic','italic','斜体'],['quote','quote','引用'],
  ['bullet','list','列表'],['task','list-checks','任务清单'],['link','link','链接'],['inline','code','行内代码'],
  ['block','square-code','代码块'],['table','table','表格'],['math','sigma','行内公式'],['display','function-square','独立公式']
]
function insertFormat(kind){
  const input=$('#chatInput')
  if(!input||input.disabled)return
  const {start,end,text,offset,count}=markdownEdit(input.value,input.selectionStart,input.selectionEnd,kind)
  if(input.value.length+text.length-(end-start)>input.maxLength)return notify('消息不能超过 12000 字')
  changeChatText(input,()=>{
    input.setRangeText(text,start,end)
    input.focus()
    input.setSelectionRange(start+offset,start+offset+count)
  })
}
