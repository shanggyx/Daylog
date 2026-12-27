const fs=require('node:fs'),path=require('node:path')
const {desktopIntent,appCatalog}=require('../ui/intent.js')
const {rank}=require('./core.cjs')
const {randomUUID}=require('node:crypto')
const io=fs.promises
const skip=/^(?:\.|\$|node_modules$|System Volume Information$|Windows$|Program Files(?: \(x86\))?$|ProgramData$|AppData$|Recovery$|WindowsApps$|__pycache__$)/i
const safeDocument=/\.(?:txt|md|log|csv|json|yaml|yml|xml|pdf|docx|xlsx|pptx|odt|ods|odp|jpg|jpeg|png|webp|bmp|gif|tiff?|heic|mp4|mov|webm|avi|mkv|wav|mp3|flac|m4a|zip|7z|rar)$/i
const fold=s=>s.normalize('NFKC').toLowerCase().trim()
const local=p=>process.platform==='win32'?/^[a-z]:[\\/]/i.test(p)&&!p.slice(2).includes(':'):path.isAbsolute(p)
const within=(p,base)=>{const rel=path.relative(base,p);return rel===''||(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep))}
let volumes
function drives(){
  if(process.platform!=='win32')return []
  if(volumes&&Date.now()-volumes.ts<30000)return volumes.list
  const api=require('koffi').load('kernel32.dll').func('unsigned int __stdcall GetDriveTypeW(str16)')
  const list=[...'CDEFGHIJKLMNOPQRSTUVWXYZAB'].map(d=>d+':\\').filter(root=>api(root)===3)
  volumes={ts:Date.now(),list};return list
}
function check(signal){if(signal?.aborted)throw Error('已取消本机任务')}
async function checked(p,blocked){
  if(!local(p)||/[\x00-\x1f]/.test(p))throw Error('仅支持本机绝对路径')
  p=path.resolve(p)
  if(process.platform==='win32'&&!drives().includes(p.slice(0,3).toUpperCase()))throw Error('请选择本机固定磁盘上的目录或文件')
  const real=await io.realpath(p)
  if(!local(real)||real.toLowerCase()!==p.toLowerCase()||blocked.some(b=>within(real,b)))throw Error('不打开链接或应用内部数据')
  const st=await io.lstat(p,{bigint:true})
  if(st.isSymbolicLink()||!st.isDirectory()&&!st.isFile())throw Error('无效的文件或文件夹')
  return {path:p,folder:st.isDirectory(),modified:Number(st.mtimeMs),id:String(st.dev)+':'+String(st.ino),allowed:st.isDirectory()||safeDocument.test(path.basename(p))}
}
function score(name,needle,folder){
  const n=fold(name),q=fold(needle)
  if(n===q)return 0
  if(!folder&&path.parse(n).name===q)return 1
  if(n.startsWith(q))return 2
  if(n.includes(q))return 3
  return q.length>1&&Number.isFinite(rank({title:n,detail:'',name:''},q,false))?4:Infinity
}
async function searchFiles(plan,roots,blocked,signal,{ms=12000,limit=24000,shallow=false}={}){
  const names=plan.names
  if(!names.length||names.length>12||names.some(n=>n.length>1024))throw Error('一次最多指定 12 项，请分批打开')
  const results=names.map(()=>[]),look=[]
  for(const [i,n] of names.entries()){
    if(local(n)){
      try{const hit=await checked(n,blocked);results[i].push({...hit,score:0})}catch(e){if(e.code!=='ENOENT')throw e}
    }else{
      if(/[<>:"/\\|?*\x00-\x1f]/.test(n)||n==='..'||n==='.')throw Error('请使用文件名、文件夹名或完整本机路径')
      look.push(i)
    }
  }
  const seen=new Set(),deadline=Date.now()+ms
  let partial=false,entries=0
  for(const layer of roots){
    if(!look.length)break
    const queue=layer.filter(d=>process.platform!=='win32'||drives().includes(d?.slice(0,3).toUpperCase()))
    for(let i=0;i<queue.length;){
      check(signal)
      if(partial||seen.size>=limit||Date.now()>deadline||entries>450000){partial=true;break}
      const batch=queue.slice(i,i+10);i+=batch.length
      await Promise.all(batch.map(async dir=>{
        if(!dir||!local(dir)||blocked.some(b=>within(dir,b)))return
        const key=fold(dir)
        if(seen.has(key))return
        seen.add(key)
        let children
        try{
          const st=await io.lstat(dir)
          if(!st.isDirectory()||st.isSymbolicLink())return
          children=await io.readdir(dir,{withFileTypes:true})
        }catch{return}
        entries+=children.length
        let processed=0
        for(const entry of children){
          if(++processed%1024===0){
            await new Promise(resolve=>setImmediate(resolve))
            check(signal)
            if(Date.now()>deadline){partial=true;break}
          }
          if(entry.isSymbolicLink()||skip.test(entry.name)&&!(entry.isFile()&&entry.name.startsWith('.')&&look.some(j=>fold(names[j])===fold(entry.name))))continue
          const folder=entry.isDirectory()
          if(!folder&&!entry.isFile())continue
          const filepath=path.join(dir,entry.name)
          if(folder&&shallow)continue
          if(folder){if(queue.length<limit*2)queue.push(filepath);else partial=true}
          if(plan.type==='folder'&&!folder||plan.type==='file'&&folder)continue
          for(const j of look){
            if(shallow&&fold(entry.name)!==fold(names[j]))continue
            const s=score(entry.name,names[j],folder),hits=results[j]
            if(!Number.isFinite(s)||hits.length>=16&&hits.at(-1).score<=s)continue
            if(blocked.some(b=>within(filepath,b)))continue
            hits.push({path:filepath,score:s})
            hits.sort((a,b)=>a.score-b.score)
            if(hits.length>16)hits.pop()
          }
        }
      }))
    }
    if(partial||look.every(j=>results[j][0]?.score===0))break
  }
  const items=[],missing=[]
  for(const [i,hits] of results.entries()){
    let count=0
    for(const hit of hits){
      check(signal)
      try{
        const item=hit.id?hit:await checked(hit.path,blocked)
        count++
        if(!items.some(v=>v.path===item.path))items.push({...item,score:hit.score,query:names[i]})
        if(count>=8)break
      }catch{}
    }
    if(!count)missing.push(names[i])
  }
  return {items,missing,partial}
}
function describe(plan){
  if(plan.kind==='pick')return plan.folder?'选择文件夹':'选择多个文件'
  if(plan.kind==='known')return (plan.search?'查找':'打开')+plan.name
  if(plan.kind==='apps')return '打开'+plan.ids.map(id=>appCatalog[id][0]).join('、')
  if(plan.kind==='programs')return (plan.system?'系统工具':'查找应用')+(plan.name?' · '+plan.name:'')
  if(plan.kind==='files')return (plan.search?'查找':'查找并打开')+' · '+plan.names.join('、')
  return '请输入应用、文件或文件夹名称'
}
class Desktop{
  constructor({directories={},blocked=[],roots,connected,open,reveal,pick,apps}){
    Object.assign(this,{directories,blocked:blocked.filter(Boolean).map(p=>path.resolve(p)),roots,connected,open,reveal,pick,apps})
    this.live=new Map()
  }
  async launch(items,signal,show=false){
    if(!items.length||items.length>12)throw Error('请选择 1 至 12 项')
    const lines=[]
    let ok=0
    for(const item of items){
      check(signal)
      try{
        const now=await checked(item.path,this.blocked)
        check(signal)
        if(item.id!==now.id||item.folder!==now.folder)throw Error('目标已变化，请重新查找')
        if(show){await this.reveal(now.path);lines.push('已定位 · '+now.path)}
        else{
          if(!now.allowed)throw Error('此类型仅支持在文件夹中定位')
          const error=await this.open(now.path)
          if(error)throw Error(error)
          lines.push('已请求打开 · '+now.path)
        }
        ok++
      }catch(e){lines.push('未打开 · '+item.path+' · '+e.message)}
    }
    return {status:ok===items.length?'done':'attention',answer:lines.join('\n'),note:''}
  }
  async run(plan,preview,signal){
    check(signal)
    if(!plan||!['files','known','pick','programs','apps'].includes(plan.kind))throw Error('请输入要打开的应用、文件或文件夹')
    if(preview)return {status:'preview',answer:'Windows 本机助手 · '+describe(plan)+'\n不调用 T3 或模型，不打开任何内容。'}
    if(plan.kind==='programs'){
      const items=await this.apps.find(plan,signal)
      check(signal)
      if(!items.length)return {status:'attention',note:plan.system?'未匹配到系统工具。点击「系统工具」查看全部入口。':'Windows 应用列表中未找到匹配项。可以改用名称中的几个字，或检查开始菜单中是否有此应用。'}
      return this.choices(items,items.length+' 个匹配项，选择后才会打开。')
    }
    if(plan.kind==='apps'){
      const lines=[]
      let ok=true
      for(const id of plan.ids){
        check(signal)
        try{
          const result=await this.apps.open(id,signal)
          if(result.status!=='done')ok=false
          lines.push(result.answer||result.note)
        }catch(e){ok=false;lines.push(appCatalog[id][0]+' · '+e.message)}
      }
      return {status:ok?'done':'attention',answer:lines.join('\n')}
    }
    if(plan.kind==='known'){
      const key=plan.name==='桌面'?'desktop':plan.name.startsWith('下载')?'downloads':plan.name.startsWith('图片')?'pictures':plan.name.startsWith('视频')?'videos':'documents'
      if(!this.directories[key])throw Error('该 Windows 用户目录不可用，请选择本机文件夹')
      const item=await checked(this.directories[key],this.blocked)
      if(plan.search)return this.choices([item],'请核对路径后打开。')
      return this.launch([item],signal)
    }
    if(plan.kind==='pick'){
      const paths=await this.pick(plan.folder)
      if(!paths.length)return {status:'cancelled',note:'已取消选择'}
      if(paths.length>12)throw Error('一次最多选择 12 个文件')
      const items=await Promise.all(paths.map(p=>checked(p,this.blocked)))
      return this.launch(items,signal)
    }
    // Probe only exact names at connected roots first, never concatenate a relative path from a prompt.
    let result
    if(!this.scope&&this.connected&&plan.type!=='folder'&&plan.names.length>0&&plan.names.length<=12&&
      plan.names.every(n=>n.length<=255&&safeDocument.test(n)&&!/[<>:"/\\|?*\x00-\x1f]/.test(n))){
      const dirs=[...new Set(await this.connected())]
      if(dirs.length){
        const fast=await searchFiles(plan,[dirs],this.blocked,signal,{shallow:true,ms:1800})
        if(!fast.partial&&plan.names.every(n=>fast.items.some(i=>i.query===n&&i.score===0)))result=fast
      }
    }
    const {items,missing,partial}=result||await searchFiles(plan,this.scope?[[this.scope]]:this.roots(),this.blocked,signal)
    check(signal)
    const incomplete=partial?'搜索达到时间或数量上限，请缩小范围。':''
    const miss=missing.length?'未找到 '+missing.join('、')+'。':''
    if(!items.length)return {status:'attention',note:miss+incomplete+'可选定搜索目录，或直接选择文件。'}
    const exact=items.filter(i=>i.score===0)
    if(!plan.search&&!missing.length&&!partial&&plan.names.every(n=>exact.filter(item=>item.query===n).length===1)&&exact.every(i=>i.allowed))return this.launch(exact,signal)
    return this.choices(items,miss+incomplete+'请核对路径后打开，脚本和程序仅可定位。')
  }
  choices(items,note){
    // A full Windows app catalogue is only needed for the latest picker.
    if(items[0]?.program)for(const [old,rows] of this.live)if(rows[0]?.program)this.live.delete(old)
    const token=randomUUID()
    this.live.set(token,items)
    if(this.live.size>40)this.live.delete(this.live.keys().next().value)
    return {status:'choose',token,note,items}
  }
  async select(job,indices,show,signal){
    const candidates=this.live.get(job.token)
    if(job.status!=='choose'||!candidates)throw Error('候选已过期，请重新查找')
    if(!Array.isArray(indices)||!indices.length||indices.length>12||indices.some(i=>!Number.isInteger(i)||!candidates[i]))throw Error('请选择 1 至 12 个结果')
    if(candidates[0]?.program){
      if(show||indices.length!==1)throw Error('请一次选择一个应用')
      this.live.delete(job.token)
      return this.apps.select(candidates[indices[0]],signal)
    }
    const result=await this.launch([...new Set(indices)].map(i=>candidates[i]),signal,show)
    if(show)return {...result,status:'choose',note:job.note}
    this.live.delete(job.token)
    return result
  }
}
module.exports={Desktop,searchFiles,checked,drives,desktopIntent,describe}
