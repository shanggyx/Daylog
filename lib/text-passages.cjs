'use strict'

// Work on a caller-authorized byte buffer. Never open a path or call a model here.
function decode(bytes){
  if(!(bytes instanceof Uint8Array))throw Error('需要文件的原始字节')
  const [a,b,c]=bytes
  const bom=a===255&&b===254?'utf-16le':a===254&&b===255?'utf-16be':a===239&&b===187&&c===191?'utf-8':''
  const read=encoding=>new TextDecoder(encoding,{fatal:true}).decode(bytes)
  let text
  try{
    if(bom)text=read(bom)
    else{
      try{text=read('utf-8')}catch{text=read('gb18030')}
    }
  }catch{throw Error('无法解码文本，请检查文件是否损坏或另存为 UTF-8')}
  if(/[\x00-\x08\x0b\x0e-\x1f\x7f-\x9f]/.test(text)||/^(?:%PDF-|GIF8[79]a)/.test(text))
    throw Error('文件可能为二进制，不能按纯文本读取')
  return text
}

const fold=s=>s.normalize('NFKC').toLowerCase()
const english=new Set(('a an any are can could do does file find for from give have how i in is it list me of on please show tell the there this to using was what where which with would you your about summarize').split(' '))
const generic=new Set('工具 命令 软件 方法 常用 使用 介绍 功能 操作 推荐 一下 相关 内容 快速 资料 文档 文件 支持 有关 应用 程序 适合 选择 command commands tool tools use software'.split(' '))
const fillers=/请问|帮我|告诉我|我想知道|你知道|给我|这份|这个|这篇|说一下|看一下|找一下|有没有|有哪[些个种]|有啥|有哪些|哪个|哪里|里面|里边|里头|其中|内容是|怎么[样]?|有什么|什么|如何|怎样|能否|可以|能够|用来|用于|关于|相关的|记录了|写了|讲了|提到[了的]?|总结|概括|概要|概览|大致|主要|帮忙|我想要?|列出|查找|搜索|查询|找到?|显示|一下|里|请|的|吗|呢|了|是|把|以及|或者|并且|和|与/g
const overview=/^(?:全文|概览|内容|文件|主要内容|摘要|大意|大致内容|都讲了什么|都写了什么|全部|详情|总结|概括|overview|summary|contents?)$/
function keywords(q){
  if(!q||overview.test(q))return []
  const words=[],extra=[]
  for(const match of q.matchAll(/[\p{Script=Han}]+|\.?[a-z0-9_][a-z0-9_.:+#-]*/gu)){
    const word=match[0].replace(/[.:]+$/,'')
    if(!/^\p{Script=Han}/u.test(word)){
      if(word&&!english.has(word))words.push(word)
      continue
    }
    for(let part of word.split(fillers)){
      part=part.replace(/^(?:用什么|用|快速|给|将|有|要|能|在|做|写|我|让|推荐|关于|适合|常用|相关|使用|本地)+(?=.{2})/u,'')
      part=part.replace(/(?:工具|软件|命令|方法|相关|内容|功能|教程|资料|文档|文件|操作|推荐|介绍|应用|一下|中)$/u,s=>part.length-s.length>=2?'':s)
      if(!part)continue
      words.push(part)
      // Bigrams allow a Chinese question to match the same concepts in a different order.
      const chars=[...part]
      if(chars.length>=4)for(let i=0;i+1<chars.length&&extra.length<16;i++)extra.push(chars[i]+chars[i+1])
    }
  }
  if(words.length===0&&/[^\p{Script=Han}\sa-z0-9?？!。.,，]/u.test(q))return [q]
  if(words.every(w=>overview.test(w)||['主要','大致','介绍','文档','文件','中','有','都','具体'].includes(w)))return []
  const specific=words.filter(w=>!generic.has(w))
  const wanted=specific.length?specific:words
  const multi=w=>w.length>1||!/\p{Script=Han}/u.test(w)
  const main=wanted.some(multi)?wanted.filter(multi):wanted
  return [...new Set([...main,...extra.filter(w=>!generic.has(w))])].slice(0,16)
}
function position(text,term){
  let i=text.indexOf(term)
  if(i<0||!/^[a-z0-9]/.test(term))return i
  while(i>=0){
    const pre=text[i-1]||'',post=text[i+term.length]||''
    if(!/[a-z0-9]/.test(pre)&&!/[a-z0-9]/.test(post))return i
    i=text.indexOf(term,i+1)
  }
  return -1
}

function scorer(terms){
  const tokens=terms.map(value=>({value,anchor:/^[a-z]/.test(value),weight:Math.min(12,value.length+2)}))
  const needAnchor=tokens.some(t=>t.anchor)
  return content=>{
    let score=0,start=Infinity,stop=0,hits=0,anchored=false
    for(const {value,weight,anchor} of tokens){
      const at=position(content,value)
      if(at<0)continue
      if(anchor)anchored=true
      hits++
      start=Math.min(start,at)
      stop=Math.max(stop,at+value.length)
      score+=weight
    }
    if(!hits||needAnchor&&!anchored)return 0
    // Lines identifying the tool itself outrank stray mentions in long paragraphs.
    return score*10+(hits>=2&&stop-start<=50?12:0)+(start<5?6:0)+(content.length<=120?2:0)
  }
}
// Keep short glossary headings together with the value they introduce.
// Avoid taking unrelated neighbours from normal, non-heading search hits.
function passage(text,line,from,to,score,context){
  let end=line
  if(context&&to-from<100&&to<text.length&&/[\r\n]/.test(text[to])){
    const title=text.slice(from,to).trim()
    const isHeading=/[:：?？]$/.test(title)||/^#{1,6}\s/.test(title)
    const i=to+(text.startsWith('\r\n',to)?2:1)
    const following=text.slice(i,i+500).split(/[\r\n]/,1)[0]
    // Include an unindented command only when it names the tool in the label.
    const tool=/^(?:[$>]\s*)?([a-z0-9_-]+)(?:\.exe)?\s+-{1,2}[a-z0-9]/i.exec(following)?.[1]
    const example=tool&&position(fold(title),fold(tool))>=0
    if((isHeading||title.length<=36&&(example||/^[ \t]+\S/.test(following)))&&following.trim()&&
      !/^\s*#{1,6}\s/.test(following)&&following.length<500){
      end++
      to=i+following.length
    }
  }
  return {line,end,text:text.slice(from,to),score}
}

const block=1000
function safeCut(text,at){
  return at>0&&at<text.length&&text.charCodeAt(at)>=0xdc00&&text.charCodeAt(at)<=0xdfff?at-1:at
}

function extract(rows,terms,all){
  const quotes=[]
  for(const row of rows){
    if(quotes.length>=4)break
    // Keep partial matches in the selectable list, outside the short answer.
    if(!all&&terms.length&&row.score<rows[0].score*.55)break
    if(quotes.some(q=>q.end>=row.end&&q.start<=row.line))continue
    const s=row.text.trim()
    if(!s)continue
    const normalized=fold(s)
    let pos=normalized.length
    for(const term of terms){
      const i=all?normalized.indexOf(term):position(normalized,term)
      if(i!==-1)pos=Math.min(pos,i)
    }
    if(pos===normalized.length)pos=0
    const from=safeCut(s,Math.max(0,pos-45)),end=safeCut(s,Math.min(s.length,from+180))
    const quote=(from?'…':'')+s.slice(from,end)+(end<s.length?'…':'')
    if(!quotes.some(item=>item.quote===quote))quotes.push({start:row.line,end:row.end,line:row.line===row.end?row.line:row.line+'–'+row.end,quote})
  }
  if(!quotes.length)return '此页没有非空文本。'
  return quotes.map(item=>'第 '+item.line+' 行 · '+item.quote).join('\n')
}

function passages(text,query='',{offset=0,limit=50,mode='rank'}={}){
  if(typeof text!=='string'||typeof query!=='string')throw Error('请输入文本和问题')
  if(!['all','rank'].includes(mode))throw Error('未知文本检索方式')
  if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1)throw Error('无效分页参数')
  limit=Math.min(limit,100)
  if(query.length>512)throw Error('查询过长，请缩短至 512 字以内')
  const all=mode==='all',q=fold(query.trim())
  const terms=all?(q?[q]:[]):keywords(q)
  const score=scorer(terms),overlap=Math.min(512,Math.max(1,...terms.map(t=>t.length))-1)
  // Keep only compact references. Scores have a small, bounded range.
  const groups=new Map()
  let total=0,lines=0
  function add(value,start,end){
    if(!groups.has(value))groups.set(value,[])
    groups.get(value).push(lines,start,end)
    total++
  }
  function scan(start,end){
    lines++
    do{
      const stop=safeCut(text,Math.min(end,start+block))
      const raw=text.slice(start,stop)
      if(!terms.length){
        if(all||raw.trim())add(1,start,stop)
      }else{
        const content=fold(raw)
        const value=all?Number(content.includes(q)):score(content)
        if(value)add(value,start,stop)
        // Include a hit split at a long-line boundary exactly once.
        if(stop<end&&overlap){
          const left=safeCut(text,Math.max(start,stop-overlap))
          const right=safeCut(text,Math.min(end,stop+overlap))
          const boundary=fold(text.slice(left,stop)).length
          const combined=fold(text.slice(left,right))
          if(terms.some(term=>{
            const at=combined.indexOf(term,Math.max(0,boundary-term.length+1))
            return at>=0&&at<boundary&&at+term.length>boundary
          })){
            const a=safeCut(text,Math.max(start,left-80)),b=safeCut(text,Math.min(end,right+80))
            add(all?1:score(combined)||1,a,b)
          }
        }
      }
      start=stop
    }while(start<end)
  }
  let start=0
  const eol=/\r\n?|\n/g
  let match
  while((match=eol.exec(text))!==null){
    scan(start,match.index)
    start=eol.lastIndex
  }
  if(start<text.length)scan(start,text.length)
  const rows=[]
  for(const value of [...groups.keys()].sort((a,b)=>b-a)){
    const refs=groups.get(value)
    if(offset>=refs.length/3){offset-=refs.length/3;continue}
    for(let i=offset*3;i<refs.length&&rows.length<limit;i+=3)
      rows.push(passage(text,refs[i],refs[i+1],refs[i+2],value,!all&&terms.length))
    offset=0
    if(rows.length>=limit)break
  }
  let overview=rows
  if(!all&&!terms.length&&rows.length&&total>6){
    const refs=groups.get(1)
    overview=[0,1,2,3].map(k=>{
      const i=Math.floor((total-1)*k/3)*3
      return passage(text,refs[i],refs[i+1],refs[i+2],1,false)
    })
  }
  const answer=rows.length?extract(overview,terms,all):total?'此页已无更多结果。':!text.trim()?'文件没有可读内容。':'原文未找到匹配内容，请换一个关键词。'
  return {answer,rows,total,lines,terms}
}

module.exports={decode,passages}
