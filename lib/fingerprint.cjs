'use strict'
// WinBio system pool matches the current process user's SID. Never request raw samples.
const path=require('node:path')
const koffi=require('koffi')
function library(dll){
  return koffi.load(path.join(process.env.SystemRoot,'System32',dll+'.dll'))
}
function currentIdentity(){
  const adv=library('advapi32')
  const token=Buffer.alloc(2048),length=Buffer.alloc(4)
  // GetCurrentProcessToken() pseudo handle, TokenUser.
  if(!adv.func('int GetTokenInformation(intptr_t,uint32,void *,uint32,void *)')(-4,1,token,token.length,length))
    throw Error('无法识别当前 Windows 用户')
  const sid=koffi.decode(token,'void *')
  const n=adv.func('uint32 GetLengthSid(void *)')(sid)
  const identity=Buffer.alloc(128)
  if(n<8||n>68||!adv.func('int CopySid(uint32,void *,void *)')(68,identity.subarray(8),sid))throw Error('Windows 用户标识无效')
  identity.writeUInt32LE(3,0)
  identity.writeUInt32LE(n,4)
  return identity
}
function openSession(){
  const api=library('winbio'),identity=currentIdentity()
  const out=Buffer.alloc(4)
  const open=api.func('int WinBioOpenSession(uint32,uint32,uint32,void *,size_t,void *,void *)')
  if(open(8,1,0,null,0,null,out)!==0)throw Error('无法打开指纹设备，请检查 Windows 登录选项')
  const handle=out.readUInt32LE()
  return {api,identity,handle,close:()=>api.func('int WinBioCloseSession(uint32)')(handle)}
}
function available(){
  const {api,identity,handle,close}=openSession()
  const free=api.func('int WinBioFree(void *)')
  const units=[null],count=[0]
  try{
    if(api.func('int WinBioEnumBiometricUnits(uint32,_Out_ void **,_Out_ size_t *)')(8,units,count)!==0||!count[0])return false
    const enrolled=[null],n=[0]
    try{
      return api.func('int WinBioEnumEnrollments(uint32,uint32,void *,_Out_ void **,_Out_ size_t *)')(
        handle,koffi.decode(units[0],'uint32'),identity,enrolled,n)===0&&Number(n[0])>0
    }finally{if(enrolled[0])free(enrolled[0])}
  }finally{if(units[0])free(units[0]);close()}
}
function verificationError(hr,detail){
  const code=hr>>>0
  const capture=['','请将手指向下移','请将手指向上移','请将手指向右移','请将手指向左移','请稍慢一些','请稍快一些','请擦干手指和识别器','请将手指放正','请稍长时间按住']
  if(code===0x80098008)return (capture[detail]||'指纹采集不清晰')+'，再试一次。'
  const errors={
    0:'指纹不匹配，请使用当前 Windows 用户录入的手指。',
    0x80098003:'未找到此用户的指纹，请先在 Windows 登录选项中录入。',
    0x80098004:'本次指纹验证已取消。',
    0x80098005:'指纹不匹配，请使用当前 Windows 用户录入的手指。',
    0x80098007:'请先完成 Windows 中的指纹录入，再回来验证。',
    0x80098010:'指纹设备忙，请关闭其他验证窗口再试。',
    0x80098032:'Windows 已禁用生物识别，请检查系统登录选项。',
    0x80098034:'指纹设备不可用，请检查设备连接和 Windows 登录选项。',
    0x80070005:'Windows 拒绝访问指纹设备，请检查系统登录选项。'
  }
  return errors[code]||'Windows 指纹验证出错（0x'+code.toString(16).toUpperCase().padStart(8,'0')+'），请重试。'
}
async function verifyFingerprint(win,signal,open=openSession){
  if(!win?.isFocused())throw Error('请在拾光窗口内验证指纹')
  const {api,identity,handle,close}=open()
  const unit=Buffer.alloc(4),match=Buffer.alloc(1),detail=Buffer.alloc(4)
  let cancelled=''
  const cancel=message=>{
    if(cancelled)return
    cancelled=message
    api.func('int WinBioCancel(uint32)')(handle)
  }
  const blur=()=>cancel('拾光失去焦点，已取消验证。请保持窗口在前台。')
  const abort=()=>cancel('已取消指纹验证。')
  win.once('blur',blur)
  win.once('closed',blur)
  signal?.addEventListener('abort',abort)
  const timer=setTimeout(()=>cancel('等待指纹超时，请重试并在 25 秒内触摸识别器。'),25000)
  try{
    const verify=api.func('int WinBioVerify(uint32,void *,uint8,void *,void *,void *)')
    // Some Windows providers reject null UnitId or RejectDetail with E_POINTER.
    const hr=await new Promise((resolve,reject)=>verify.async(handle,identity,255,unit,match,detail,(e,r)=>e?reject(e):resolve(r)))
    if(cancelled||win.isDestroyed()||!win.isFocused())throw Error(cancelled||'验证已取消')
    if(hr!==0||match[0]!==1)throw Error(verificationError(hr,detail.readUInt32LE()))
    return true
  }finally{
    clearTimeout(timer)
    win.off('blur',blur)
    win.off('closed',blur)
    signal?.removeEventListener('abort',abort)
    close()
  }
}
module.exports={available,verifyFingerprint}
