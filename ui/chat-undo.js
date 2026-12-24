'use strict'
// The composer is rebuilt on navigation. Keep undo state with the draft, never on disk.
const chatEdits=new Map()
function installChatUndo(input,id){
  if(input.disabled)return
  const snapshot=()=>({files:[...attached(id)],text:input.value,start:input.selectionStart,end:input.selectionEnd,dir:input.selectionDirection})
  const saved=chatEdits.get(id)
  const history=saved?.current.text===input.value?saved:{past:[],future:[],current:snapshot()}
  chatEdits.delete(id)
  chatEdits.set(id,history)
  if(chatEdits.size>12)chatEdits.delete(chatEdits.keys().next().value)
  const select=s=>input.setSelectionRange(s.start,s.end,s.dir)
  select(history.current)
  let before,composition,restoring=false,kind='',at=0
  function record(prev,type){
    const next=snapshot(),now=performance.now()
    if(next.text===prev.text&&next.files.length===prev.files.length&&next.files.every((file,i)=>file===prev.files[i])){history.current=next;return}
    const continuous=['insertText','deleteContentBackward','deleteContentForward'].includes(type)
      &&prev.start===prev.end&&history.current.end===prev.end&&prev.text===history.current.text
      &&kind===type&&now-at<650
    if(!continuous){
      history.past.push(prev)
      if(history.past.length>60)history.past.shift()
    }
    kind=prev.start===prev.end?type:''
    at=now
    history.future.length=0
    history.current=next
  }
  function replay(redo){
    const source=redo?history.future:history.past
    const target=redo?history.past:history.future
    const next=source.pop()
    if(!next)return
    kind=''
    before=null
    target.push(snapshot())
    restoring=true
    try{
      input.value=next.text
      chatFiles.set(id,next.files)
      showChatFiles()
      select(next)
      history.current=next
      input.dispatchEvent(new Event('input',{bubbles:true}))
    }finally{restoring=false}
  }
  input.addEventListener('keydown',e=>{
    if(e.isComposing||composition||e.keyCode===229||e.altKey||!(e.ctrlKey||e.metaKey))return
    const key=/^[a-z]$/i.test(e.key)?e.key.toLowerCase():e.code.slice(3).toLowerCase()
    if(key!=='z'&&key!=='y')return
    e.preventDefault()
    replay(key==='y'||e.shiftKey)
  })
  input.addEventListener('chatwillchange',()=>{if(composition)input.blur()})
  input.addEventListener('beforeinput',e=>{
    if(composition||e.isComposing)return
    if(e.inputType==='historyUndo'||e.inputType==='historyRedo'){
      e.preventDefault()
      replay(e.inputType==='historyRedo')
    }else{
      const pending=before=snapshot()
      setTimeout(()=>{if(before===pending)before=null},0)
    }
  })
  input.addEventListener('compositionstart',()=>{composition=snapshot();before=null})
  input.addEventListener('compositionend',()=>{
    if(composition)record(composition,'composition')
    composition=null
  })
  input.addEventListener('input',e=>{
    if(restoring||composition)return
    record(before||history.current,e.inputType||'edit')
    before=null
  })
  input.addEventListener('blur',()=>{
    kind=''
    if(input.value===history.current.text)history.current=snapshot()
  })
}
// Preserve the selection before non-keyboard edits, just like a native input.
function changeChatText(field,change){
  // Commit any live IME text before applying a separate toolbar or speech edit.
  field.dispatchEvent(new Event('chatwillchange'))
  field.dispatchEvent(new InputEvent('beforeinput',{bubbles:true,inputType:'insertReplacementText'}))
  change()
  field.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertReplacementText'}))
}
