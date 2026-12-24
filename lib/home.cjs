const fs=require('node:fs'),path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {copyWorkspace,rootFor,publish}=require('./storage.cjs')
// A drive letter does not indicate permission to move someone’s workspace.
async function initialize(home,parent){
  const root=rootFor(home)
  if(root!==home||!parent)return root
  if(!fs.existsSync(path.parse(parent).root))return root
  fs.mkdirSync(parent,{recursive:true})
  const file=path.join(home,'daylog.sqlite')
  if(!fs.existsSync(file)){
    const db=new DatabaseSync(file)
    db.exec('PRAGMA user_version=0')
    db.close()
  }
  const descriptor=await copyWorkspace(home,parent,undefined,value=>publish(home,value))
  return descriptor.root
}
function warning({used,quotas},alpha=80){
  if(!Number.isInteger(alpha)||alpha<1||alpha>100)throw Error('提醒阈值需为 1 至 100 的整数')
  return ['files','videos'].filter(k=>used[k]*100>=quotas[k]*alpha)
}
module.exports={initialize,warning}
