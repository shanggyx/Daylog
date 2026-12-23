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
async function verifyFingerprint(win){
  if(!win?.isFocused())throw Error('请在拾光窗口内验证指纹')
  const {api,identity,handle,close}=openSession()
  const match=Buffer.alloc(1)
  let cancelled=false
  const cancel=()=>{cancelled=true;api.func('int WinBioCancel(uint32)')(handle)}
  win.once('blur',cancel)
  win.once('closed',cancel)
  const timer=setTimeout(cancel,25000)
  try{
    const verify=api.func('int WinBioVerify(uint32,void *,uint8,void *,void *,void *)')
    const hr=await new Promise((resolve,reject)=>verify.async(handle,identity,255,null,match,null,(e,r)=>e?reject(e):resolve(r)))
    if(cancelled||win.isDestroyed()||!win.isFocused())throw Error('验证已取消或超时，请重试')
    if(hr!==0||match[0]!==1)throw Error('指纹未通过，请重试或使用密码登录')
    return true
  }finally{
    clearTimeout(timer)
    win.off('blur',cancel)
    win.off('closed',cancel)
    close()
  }
}
module.exports={available,verifyFingerprint}
