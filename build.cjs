const path=require('node:path'),fs=require('node:fs')
const releases=require('./ui/releases.js')
if(releases[0]?.version!==require('./package.json').version||releases.some(r=>!r.features?.length||!r.fixes?.length||!r.title))throw Error('请为每个版本填写更新日志')
function build(target=path.join(__dirname,'dist','Daylog'),appOnly=false){
  const dest=path.join(target,'resources','app')
  const runtime=path.dirname(require('electron'))
  fs.mkdirSync(dest,{recursive:true})
  if(appOnly&&(!fs.existsSync(path.join(target,'Daylog.exe'))||fs.readFileSync(path.join(target,'version'),'utf8')!==fs.readFileSync(path.join(runtime,'version'),'utf8')))throw Error('请先完整构建相同版本的运行时')
  for(const f of appOnly?[]:fs.readdirSync(runtime)) {
    const name=f==='electron.exe'?'Daylog.exe':f
    fs.cpSync(path.join(runtime,f),path.join(target,name),{recursive:true})
  }
  for(const f of ['package.json','bootstrap.cjs','ui','main.cjs','preload.cjs','lib','plugins','tests/smoke.cjs','node_modules/lucide/dist/umd/lucide.min.js','node_modules/lucide/LICENSE','node_modules/transcribe-cpp','node_modules/@transcribe-cpp/win32-x64-cpu-vulkan','node_modules/koffi','node_modules/@koromix/koffi-win32-x64','node_modules/fflate/umd/index.js','node_modules/fflate/LICENSE','node_modules/pdfjs-dist/build/pdf.min.mjs','node_modules/pdfjs-dist/build/pdf.worker.min.mjs','node_modules/pdfjs-dist/LICENSE']){
    fs.cpSync(path.join(__dirname,f),path.join(dest,f),{recursive:true})
  }
  console.log(path.join(target,'Daylog.exe'))
}
if(require.main===module)build(undefined,process.argv.includes('--app-only'))
module.exports=build
