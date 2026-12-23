const fs=require('node:fs'), path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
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
function snapshot(file,fn) {
  // Resolve the saved path for each explicit read. Do not copy History or its WAL.
  let db
  try{
    db=new DatabaseSync(file,{readOnly:true})
    db.exec('PRAGMA temp_store=MEMORY; PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1800')
    return fn(db)
  }catch(e){
    if([5,6,14].includes(e.errcode&255)||/busy|locked|unable to open/i.test(e.message)){
      throw Error('暂时不能只读访问浏览器历史。请检查默认配置路径，若浏览器正占用文件，请完全退出后重试同步。本次未更新记录。')
    }
    throw e
  }finally{db?.close()}
}
function browser(file) {
  return snapshot(file,db=>db.prepare('SELECT v.id, v.visit_time/1000-11644473600000 AS ts,u.title,u.url FROM visits v JOIN urls u ON v.url=u.id ORDER BY v.visit_time DESC LIMIT 10000').all().flatMap(r=>{
    try{
      const url=new URL(r.url)
      if(!['http:','https:'].includes(url.protocol)) return []
      url.username=url.password=''
      const sensitive=key=>/(?:token|secret|password|passwd|session(?:id)?|signature|apikey|credential|authorization|ticket|jwt|sso|auth)$/i.test(key.replace(/[-_]/g,''))||/(?:^|[_-])(?:code|key|sig)$/i.test(key)
      for(const key of new Set(url.searchParams.keys()))if(sensitive(key))url.searchParams.set(key,'REDACTED')
      url.hash=url.hash.replace(/([#?&])([^?#&=]+)=([^&]*)/g,(all,sep,key)=>{
        try{return sensitive(decodeURIComponent(key))?sep+key+'=REDACTED':all}catch{return all}
      })
      const title=r.title?.trim()
      return [{key:[r.id,r.ts,url.hostname],ts:r.ts,title:!title||title.includes(url.hostname+'/')||/^https?:\/\//i.test(title)?url.hostname+url.pathname:title,detail:url.href}]
    }catch{return []}
  }))
}
function code(root) {
  const rows=[]
  for(const f of fs.readdirSync(root,{withFileTypes:true}).filter(e=>e.isDirectory()).slice(0,10000)) {
    const file=path.join(root,f.name,'entries.json')
    if(!fs.existsSync(file)||!fs.lstatSync(file).isFile())continue
    let data
    try {data=readJson(file,1048576)}catch{continue}
    if(!data?.resource?.startsWith?.('file:')||!Array.isArray(data.entries))continue
    let title
    try {title=path.basename(fileURLToPath(data.resource))}catch{continue}
    for(const e of data.entries) if(Number.isSafeInteger(e?.timestamp)&&title) {
      rows.push({ts:e.timestamp,title,detail:'本地历史 · 保存文件',key:[f.name,e.timestamp,e.id]})
    }
    if(rows.length>50000)rows.splice(0,rows.length,...rows.sort((a,b)=>b.ts-a.ts).slice(0,10000))
  }
  return rows.sort((a,b)=>b.ts-a.ts).slice(0,10000)
}
function git(folder) {
  if(!fs.existsSync(path.join(folder,'.git'))) throw Error('请选择 Git 仓库根目录')
  const exe=[process.env.ProgramW6432,process.env.ProgramFiles,process.env.LOCALAPPDATA&&path.join(process.env.LOCALAPPDATA,'Programs')].filter(Boolean).map(p=>path.join(p,'Git','cmd','git.exe')).find(p=>fs.existsSync(p)) 
  if(process.platform==='win32'&&!exe)throw Error('未在标准目录找到 Git for Windows')
  const git=process.platform==='win32'?exe:'git'
  const out=execFileSync(git,['--no-pager','-C',folder,'-c','log.showSignature=false','log','--no-ext-diff','-10000','--format=%H%x00%ct%x00%s','-z'],{encoding:'utf8',timeout:12000,maxBuffer:16777216,windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_OPTIONAL_LOCKS:'0',GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}})
  const parts=out.split('\0'),rows=[]
  for(let i=0;i+2<parts.length;i+=3) rows.push({key:parts[i],ts:Number(parts[i+1])*1000,title:parts[i+2].trim()||'无标题提交',detail:path.basename(folder)+' · '+parts[i].slice(0,8)})
  return rows
}
function collect(id,file,plugin) {
  if(id==='git')return git(file)
  if(id==='code')return code(file)
  if(id==='chrome'||id==='edge')return browser(file)
  if(id==='folder')return fs.readdirSync(file,{withFileTypes:true}).filter(f=>f.isFile()&&!f.name.startsWith('.')).map(f=>{
    let ts
    try{ts=Math.floor(fs.statSync(path.join(file,f.name)).mtimeMs)}
    catch(e){if(['ENOENT','EBUSY','EACCES','EPERM'].includes(e.code))return null;throw e}
    return {ts,title:f.name,detail:path.basename(file),key:[f.name,ts]}
  }).filter(Boolean).sort((a,b)=>b.ts-a.ts).slice(0,10000)
  const data=readJson(file),f=validate(plugin).fields
  if(!Array.isArray(data)||data.length>10000)throw Error('只支持最多 10,000 条的 JSON 数组')
  return data.map((r,i)=>{
    const ts=typeof r?.[f.time]==='number'?r[f.time]:Date.parse(r?.[f.time])
    if(!Number.isSafeInteger(ts)||typeof r?.[f.title]!=='string')throw Error('第 '+(i+1)+' 条数据无效')
    return {ts,title:r[f.title],detail:f.detail?String(r[f.detail]??''):''}
  })
}
module.exports={collect,validate,readJson,browser,git}
