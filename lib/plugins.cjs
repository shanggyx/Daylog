const fs=require('node:fs'), path=require('node:path')
const {history}=require('./history.cjs')
const {execFileSync}=require('node:child_process')
const {fileURLToPath}=require('node:url')
const {labels}=require('./core.cjs')
function readJson(file,limit=8*1024*1024) {
  const fd=fs.openSync(file,'r')
  try {
    const st=fs.fstatSync(fd)
    if(!st.isFile() || st.size>limit) throw Error('文件类型或大小不符合限制')
    return JSON.parse(fs.readFileSync(fd,'utf8').replace(/^\uFEFF/,''))
  } finally {fs.closeSync(fd)}
}
function validate(p) {
  function keys(obj,allowed) {
    if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!allowed.includes(k))) throw Error('插件包含未授权字段')
  }
  const common=['id','api','kind','name','adapter']
  if(p?.api!==1 || typeof p.id!=='string'|| !/^[a-z][a-z0-9-]{1,40}$/.test(p.id)||p.id in labels|| typeof p.name!=='string'||!p.name.trim()||p.name.length>32) throw Error('无效的插件 ID、名称或版本')
  if(p.kind==='tool'&&p.version!==undefined&&(typeof p.version!=='string'||!/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(p.version)))throw Error('工具版本号格式应为 1.0.0')
  if(p.kind==='tool'&&p.adapter==='pipeline'){
    keys(p,[...common,'version','steps'])
    const {tools}=require('./tools.cjs')
    if(!Array.isArray(p.steps)||!p.steps.length||p.steps.length>8||p.steps.some(id=>!tools.some(t=>t[0]===id)))throw Error('仅支持组合 1 到 8 个内置文本工具')
  }else if(p.kind==='source'&&p.adapter==='json') {
    keys(p,[...common,'fields'])
    keys(p.fields,['title','time','detail'])
    for(const k of [p.fields.title,p.fields.time,p.fields.detail??'detail']) if(typeof k!=='string'||!/^[\w\u4e00-\u9fff-]{1,64}$/.test(k)||k in Object.prototype) throw Error('字段映射无效')
  } else if(p.kind==='tool'&&p.adapter==='lines'){
    keys(p,[...common,'version','trim','unique','prefix','suffix','sort'])
    for(const k of ['trim','unique','sort']) if(k in p&&typeof p[k]!=='boolean') throw Error('选项应为布尔值')
    for(const k of ['prefix','suffix']) if(k in p&&(typeof p[k]!=='string'||p[k].length>64)) throw Error('前后缀过长')
  } else throw Error('不支持此插件类型')
  return p
}
function browser(file,emit) {
  const rows=[]
  history(file,r=>{
    let row
    try{
      const url=new URL(r.url)
      if(!['http:','https:'].includes(url.protocol)) return
      url.username=url.password=''
      const sensitive=key=>/(?:token|secret|password|passwd|session(?:id)?|signature|apikey|credential|authorization|ticket|jwt|sso|auth)$/i.test(key.replace(/[-_]/g,''))||/(?:^|[_-])(?:code|key|sig)$/i.test(key)
      for(const key of new Set(url.searchParams.keys()))if(sensitive(key))url.searchParams.set(key,'REDACTED')
      url.hash=url.hash.replace(/([#?&])([^?#&=]+)=([^&]*)/g,(all,sep,key)=>{
        try{return sensitive(decodeURIComponent(key))?sep+key+'=REDACTED':all}catch{return all}
      })
      const title=r.title?.trim()
      row={key:[r.id,r.ts,url.hostname],ts:r.ts,title:!title||title.includes(url.hostname+'/')||/^https?:\/\//i.test(title)?url.hostname+url.pathname:title,detail:url.href}
    }catch{return}
    if(emit)emit(row);else rows.push(row)
  })
  return rows
}
function code(root,emit) {
  const rows=[],add=emit||(r=>rows.push(r))
  for(const f of fs.readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory())) {
    const file=path.join(root,f.name,'entries.json')
    if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())continue
    let data
    try {data=readJson(file,8*1024*1024)}catch(e){
      if(e instanceof SyntaxError)continue
      throw Error('VS Code 索引不可读或超过 8 MiB，本次未更新')
    }
    if(!data?.resource?.startsWith?.('file:')||!Array.isArray(data.entries))continue
    let title
    try {title=path.basename(fileURLToPath(data.resource))}catch{continue}
    for(const e of data.entries) if(Number.isSafeInteger(e?.timestamp)&&title) {
      add({ts:e.timestamp,title,detail:'本地历史 · 保存文件',key:[f.name,e.timestamp,e.id]})
    }
  }
  return rows.sort((a,b)=>b.ts-a.ts)
}
function git(folder,emit) {
  if(!fs.existsSync(path.join(folder,'.git'))) throw Error('请选择 Git 仓库根目录')
  const exe=[process.env.ProgramW6432,process.env.ProgramFiles,process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs')].filter(Boolean).map(p=>path.join(p,'Git','cmd','git.exe')).find(p=>fs.existsSync(p)) 
  if(process.platform==='win32'&&!exe)throw Error('未在标准目录找到 Git for Windows')
  const git=process.platform==='win32'?exe:'git'
  const run=args=>execFileSync(git,['--no-pager','-C',folder,'-c','log.showSignature=false',...args],{encoding:'utf8',timeout:12000,maxBuffer:16777216,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}})
  const head=run(['rev-parse','--verify','HEAD']).trim()
  if(!/^[0-9a-f]{40,64}$/.test(head))throw Error('无法确定 Git 当前提交')
  const rows=[],add=emit||(r=>rows.push(r)),batch=5000
  for(let offset=0;;offset+=batch){
    const out=run(['log','--no-ext-diff','--skip='+offset,'--max-count='+batch,'--format=%H%x00%ct%x00%s','-z',head])
    const parts=out.split('\0')
    if(parts.length%3!==1)throw Error('Git 返回的提交格式不完整')
    for(let i=0;i+2<parts.length;i+=3)add({key:parts[i],ts:Number(parts[i+1])*1000,title:parts[i+2].trim()||'无标题提交',detail:path.basename(folder)+' · '+parts[i].slice(0,8)})
    if(parts.length-1<batch*3)break
  }
  return rows
}
function collect(id,file,plugin,emit) {
  if(id==='git')return git(file,emit)
  if(id==='code')return code(file,emit)
  if(id==='chrome'||id==='edge')return browser(file,emit)
  if(id==='folder')return require('./roots.cjs').scanFolder(file,{emit}).rows
  const data=readJson(file),f=validate(plugin).fields
  if(!Array.isArray(data))throw Error('只支持 JSON 数组')
  const rows=[],add=emit||(r=>rows.push(r))
  data.forEach((r,i)=>{
    const ts=typeof r?.[f.time]==='number'?r[f.time]:Date.parse(r?.[f.time])
    if(!Number.isSafeInteger(ts)||typeof r?.[f.title]!=='string')throw Error('第 '+(i+1)+' 条数据无效')
    add({ts,title:r[f.title],detail:f.detail?String(r[f.detail]??''):''})
  })
  return rows
}
module.exports={collect,validate,readJson,browser,git}
