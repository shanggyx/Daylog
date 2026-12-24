'use strict'
const fs=require('node:fs'),path=require('node:path')
const {randomUUID}=require('node:crypto')
const {spawn}=require('node:child_process')
function inside(root,p){
  const rel=path.relative(root,p)
  return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)
}
const previewable=/\.(txt|md|markdown|json|js|jsx|cjs|mjs|ts|tsx|py|go|rs|cpp|h|css|html|java|sql|yaml|yml|csv|log|png|jpe?g|webp|gif)$/i
class Viewer{
  constructor(root,blocked=[]){
    this.root=fs.realpathSync.native(root)
    this.token=randomUUID()
    this.blocked=blocked.filter(Boolean).map(p=>fs.existsSync(p)?fs.realpathSync.native(p):path.resolve(p))
    if(!this.allowed(this.root))throw Error('无法预览受保护目录')
  }
  allowed(p){
    return inside(this.root,p)&&!this.blocked.some(root=>inside(root,p))
  }
  async read({name='',token}){
    if(token!==this.token||typeof name!=='string'||name&&name.split('/').some(p=>!p||p.startsWith('.')||/[\\:]/.test(p)))throw Error('请重新选择目录')
    const p=path.resolve(this.root,name)
    if(!this.allowed(p)||fs.realpathSync.native(p)!==p)throw Error('不允许访问链接或受保护路径')
    const stat=await fs.promises.lstat(p)
    if(stat.isDirectory()){
      const items=(await fs.promises.readdir(p,{withFileTypes:true})).filter(x=>!x.name.startsWith('.')&&!x.isSymbolicLink()&&
        this.allowed(path.join(p,x.name))&&(x.isDirectory()||x.isFile()&&previewable.test(x.name)))
        .map(x=>({title:x.name,folder:x.isDirectory()})).sort((a,b)=>b.folder-a.folder||a.title.localeCompare(b.title))
      return {name,token,p,items:items.slice(0,1000),total:items.length}
    }
    if(!stat.isFile()||stat.nlink!==1||!previewable.test(p))throw Error('不支持预览此文件')
    const image=/\.(png|jpe?g|webp|gif)$/i.test(p),limit=image?8*1024*1024:256*1024
    if(image&&stat.size>limit)throw Error('图片预览上限 8 MB')
    const file=await fs.promises.open(p,'r')
    try{
      const check=await file.stat()
      if(!check.isFile()||check.ino!==stat.ino||check.dev!==stat.dev||fs.realpathSync.native(p)!==p)throw Error('文件已改变')
      if(image&&check.size>limit)throw Error('图片预览上限 8 MB')
      const buf=Buffer.alloc(Math.min(limit,check.size))
      const {bytesRead}=await file.read(buf)
      const data=buf.subarray(0,bytesRead)
      if(image)return {name,token,p,image:data}
      if(data.includes(0))throw Error('无法预览二进制文件')
      let text=data.toString('utf8')
      if(/\.json$/i.test(p))try{const formatted=JSON.stringify(JSON.parse(text),null,2);if(formatted.length<=limit)text=formatted}catch{}
      return {name,token,p,text,partial:bytesRead<check.size}
    }finally{await file.close()}
  }
}
let running=false,cancelPython
async function python(code,run=spawn){
  if(running)throw Error('请等待当前容器结束')
  if(typeof code!=='string'||!code.trim()||code.length>16000)throw Error('请输入 1 至 16000 字 Python 代码')
  const docker=path.join(process.env.ProgramFiles||'C:\\Program Files','Docker','Docker','resources','bin','docker.exe')
  const base=['--host','npipe:////./pipe/docker_engine'],name='daylog-'+randomUUID()
  const args=[...base,'run','--pull=never','--name',name,'--rm','-i','--network','none','--read-only',
    '--user','65534:65534','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=32',
    '--memory=128m','--memory-swap=128m','--cpus=0.5','--tmpfs','/tmp:rw,noexec,nosuid,size=16m',
    '--entrypoint','python','python:3.12-alpine','-I','-B','-']
  running=true
  try{
    return await new Promise((resolve,reject)=>{
      const child=run(docker,args,{windowsHide:true})
      let out=[],size=0,reason=''
      const stop=msg=>{
        if(reason)return
        reason=msg
        child.kill()
        run(docker,[...base,'rm','-f',name],{windowsHide:true,stdio:'ignore',timeout:5000}).on('error',()=>{})
      }
      cancelPython=()=>stop('工作区已关闭')
      const timer=setTimeout(()=>stop('超过 15 秒，已请求停止容器'),15000)
      child.once('error',()=>{clearTimeout(timer);reject(Error('未找到 Docker Desktop，请先安装并启动 Linux 容器'))})
      for(const pipe of [child.stdout,child.stderr])pipe.on('data',chunk=>{
        size+=chunk.length
        if(size>64000)stop('输出超限，已请求停止容器')
        else out.push(chunk)
      })
      child.on('close',status=>{clearTimeout(timer);resolve((reason||'退出码 '+status)+'\n'+Buffer.concat(out).toString())})
      child.stdin.on('error',()=>{})
      child.stdin.end(code)
    })
  }finally{running=false;cancelPython=null}
}
module.exports={Viewer,python,stopPython:()=>cancelPython?.()}
