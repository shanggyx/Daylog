const fs=require('node:fs'),path=require('node:path')
const {createHash}=require('node:crypto')
const mark='Daylog-managed:'
function startup(root,shell,self) {
  if(!root){
    const unavailable=()=>{throw Error('Windows 启动文件夹不可用，暂时无法管理开机自启。其他功能仍可使用。')}
    return {list:unavailable,add:unavailable,remove:unavailable}
  }
  const installedLink='拾光 Daylog.lnk'
  function normalize(target){
    if(typeof target!=='string'||!path.isAbsolute(target)||(process.platform==='win32'&&!/^[a-z]:[\\/]/i.test(target)))throw Error('请选择本地绝对路径')
    return path.resolve(target)
  }
  function link(target){
    if(self&&normalize(target).toLowerCase()===normalize(self).toLowerCase())return path.join(root,installedLink)
    return path.join(root,'Daylog-'+createHash('sha256').update(normalize(target).toLowerCase()).digest('hex').slice(0,24)+'.lnk')
  }
  function owned(file) {
    try {
      if(!fs.lstatSync(file).isFile())return
      const info=shell.readShortcutLink(file)
      if(info.description===mark+path.basename(file)&&link(info.target)===file&&!info.args)return info.target
    }catch{}
  }
  function list(){
    if(!fs.existsSync(root))return []
    return fs.readdirSync(root).filter(f=>/^Daylog-[0-9a-f]{24}\.lnk$/.test(f)||(self&&f===installedLink)).flatMap(f=>{
      const target=owned(path.join(root,f))
      return target?[{target,exists:fs.existsSync(target)}]:[]
    })
  }
  function add(target) {
    target=normalize(target)
    if(!target.toLowerCase().endsWith('.exe')||!fs.statSync(target,{throwIfNoEntry:false})?.isFile())throw Error('请选择本地可执行文件')
    fs.mkdirSync(root,{recursive:true})
    const file=link(target)
    if(fs.existsSync(file))throw Error('该应用已添加或快捷方式名称冲突')
    // Verify a non-.lnk staging file first. Hard-link publication never replaces an existing item.
    const staging=path.join(root,'.daylog-'+require('node:crypto').randomUUID()+'.tmp')
    try {
      const shortcut={target,cwd:path.dirname(target),description:mark+path.basename(file)}
      if(path.basename(file)===installedLink)shortcut.appUserModelId='local.daylog.manager'
      if(!shell.writeShortcutLink(staging,'create',shortcut))throw Error('无法写入启动目录')
      const info=shell.readShortcutLink(staging)
      if(normalize(info.target).toLowerCase()!==target.toLowerCase()||info.args||info.description!==mark+path.basename(file))throw Error('无法验证自启项目标')
      fs.linkSync(staging,file)
    }finally{fs.rmSync(staging,{force:true})}
  }
  function remove(target) {
    const file=link(target)
    if(owned(file)?.toLowerCase()!==normalize(target).toLowerCase())throw Error('不能移除此快捷方式')
    fs.unlinkSync(file)
  }
  return {add,remove,list}
}
module.exports={startup}
