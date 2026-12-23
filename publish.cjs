'use strict'
const fs=require('node:fs'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const {hash,readFeed}=require('./lib/update.cjs')
const {version}=require('./package.json')
const notes=require('./ui/releases.js')[0]
const repo='shanggyx/Daylog'
const tag='v'+version, prefix='Daylog-'+version
const dir=path.resolve('dist','releases',tag)
const files=['Daylog-Setup-'+version+'-x64.exe',prefix+'-portable-x64.zip',prefix+'-source.zip','latest.json','Daylog-App-'+version+'-x64.zip']
const sums='SHA256SUMS.txt'
const run=(cmd,...args)=>execFileSync(cmd,args,{encoding:'utf8',windowsHide:true}).trim()
const git=(...args)=>run('git',...args)
async function checksums(folder){
  const rows=[]
  for(const file of files)rows.push(await hash(path.join(folder,file))+'  '+file)
  return rows.join('\n')+'\n'
}
async function bundle(head){
  if(fs.existsSync(dir))throw Error('该版本已有归档，不能覆盖 '+dir)
  // Build this commit in the same invocation as the archives, never reuse an old installer.
  await require('./installer.cjs').installer()
  assertClean(head)
  const release=readFeed('dist','0.0.0',fs.readFileSync('lib/publisher.pem'))
  if(release?.version!==version||await hash(release.setup)!==release.sha256)throw Error('请先构建签名安装包')
  if(!release.patch||release.patch.sha256!==await hash(path.join('dist',files[4])))throw Error('轻量安装包校验失败')
  const stage=fs.mkdtempSync(path.resolve('dist','bundle-'))
  try{
    const temp=path.join(stage,'assets')
    fs.mkdirSync(temp)
    git('archive','--format=zip','--prefix='+prefix+'/','--output='+path.join(temp,files[2]),head)
    require('./build.cjs')(path.join(stage,'Daylog'))
    await require('./installer.cjs').brand(path.join(stage,'Daylog'),true)
    const portable=path.join(temp,files[1])
    run('tar.exe','-a','-cf',portable,'-C',stage,'Daylog')
    for(const file of files.slice(1,3)){
      const names=run('tar.exe','-tf',path.join(temp,file)).split(/\r?\n/)
      if(!names.length||names.some(name=>/(^|\/)(\.env(\.|$)|\.git\/|\.daylog-release\/|\.smoke\/)|\.(sqlite.*|dpapi|pfx|key|log|db|gguf)$/i.test(name)))throw Error('压缩包包含非发布文件')
    }
    for(const file of [files[0],files[3],files[4]])fs.copyFileSync(path.join('dist',file),path.join(temp,file))
    fs.writeFileSync(path.join(temp,sums),await checksums(temp))
    fs.writeFileSync(path.join(temp,'commit.txt'),head+'\n')
    fs.writeFileSync(path.join(temp,'notes.md'),['## '+notes.title,'','### 新增功能',...notes.features.map(t=>'- '+t),'','### 问题修复',...notes.fixes.map(t=>'- '+t),'','### Windows x64',
      '- 安装版请下载 '+files[0]+'，免安装版请下载 portable ZIP 并完整解压。',
      '- Daylog-App 压缩包仅供应用自动更新，不能独立安装。0.8.7 及之前的客户端首次升级仍需登录一次。',
      '- source ZIP 包含源码、测试和文档。可用 SHA256SUMS.txt 核对下载文件。',
      '- 安装包未附 Windows 代码签名。安装版自动检查 GitHub 更新。0.8.4 及更早版本请先运行一次新版安装包原地升级。',''].join('\n'))
    fs.mkdirSync(path.dirname(dir),{recursive:true})
    assertClean(head)
    fs.renameSync(temp,dir)
    console.log(dir)
  }finally{
    if(path.dirname(stage)===path.resolve('dist')&&path.basename(stage).startsWith('bundle-'))
      fs.rmSync(stage,{recursive:true,force:true,maxRetries:4})
  }
}
async function publish(head){
  if(fs.readFileSync(path.join(dir,'commit.txt'),'utf8').trim()!==head||await checksums(dir)!==fs.readFileSync(path.join(dir,sums),'utf8'))throw Error('提交或归档校验不一致')
  const local=path.resolve('.smoke/github-cli/bin/gh.exe')
  const gh=fs.existsSync(local)?local:'gh.exe'
  if(git('remote','get-url','--push','origin')!=='https://github.com/'+repo+'.git'||run(gh,'api','user','--jq','.login')!==repo.split('/')[0])throw Error('请检查远程仓库和登录账户')
  assertClean(head)
  if(!git('tag','--list',tag))git('tag','-a',tag,'-m','Daylog '+tag,head)
  if(git('rev-list','-n','1',tag)!==head)throw Error('已有标签对应其他提交')
  git('push','--atomic','-u','origin','main','refs/tags/'+tag)
  console.log(run(gh,'release','create',tag,'--repo',repo,'--verify-tag','--title','拾光 Daylog '+tag,'--notes-file',path.join(dir,'notes.md'),...[...files,sums].map(f=>path.join(dir,f))))
}
function assertClean(head){
  if(git('rev-parse','HEAD')!==head||git('branch','--show-current')!=='main'||git('status','--porcelain'))throw Error('发布过程中提交或工作区发生变化，请重新构建')
}
async function main(){
  if(!/^\d+\.\d+\.\d+$/.test(version)||notes.version!==version)throw Error('请同步版本号')
  if(git('branch','--show-current')!=='main'||git('status','--porcelain'))throw Error('请先在 main 提交本次变更')
  const head=git('rev-parse','HEAD')
  if(process.argv[2]==='--publish')await publish(head)
  else await bundle(head)
}
main().catch(e=>{console.error(e.message);process.exitCode=1})
