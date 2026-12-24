'use strict'
let panelSizes={},dragPanel=null
function applyPanels(values={}){
  if(dragPanel)return
  panelSizes={nav:values.nav??null,threads:values.threads??null}
  document.querySelector('[data-panel=nav]')?.setAttribute('aria-valuenow',String(panelSizes.nav||218))
  for(const [key,width] of Object.entries(panelSizes)){
    document.documentElement.style.setProperty('--'+key+'-size',width?width+'px':'')
  }
}
function adjustPanel(el,width,save){
  const key=el.dataset.panel
  const min=key==='nav'?212:164
  const max=key==='nav'?Math.max(min,Math.min(340,innerWidth-760)):Math.max(min,Math.min(420,el.parentElement.clientWidth-500))
  const value=width==null?null:Math.max(min,Math.min(max,Math.round(width)))
  panelSizes[key]=value
  document.documentElement.style.setProperty('--'+key+'-size',value?value+'px':'')
  el.setAttribute('aria-valuenow',String(el.previousElementSibling.offsetWidth))
  if(save)call('panelWidths',{...panelSizes}).catch(fail)
}
document.addEventListener('pointerdown',e=>{
  const el=e.target.closest('.splitter')
  if(!el||e.button!==0||dragPanel)return
  e.preventDefault()
  const start=e.clientX,initial=el.previousElementSibling.offsetWidth
  el.setPointerCapture(e.pointerId)
  dragPanel=el
  el.onpointermove=move=>{if(move.pointerId===e.pointerId)adjustPanel(el,initial+move.clientX-start,false)}
  el.onlostpointercapture=()=>{
    dragPanel=null
    el.onpointermove=el.onlostpointercapture=null
    if(el.isConnected&&!document.body.classList.contains('locked'))adjustPanel(el,panelSizes[el.dataset.panel],true)
  }
})
document.addEventListener('dblclick',e=>{if(e.target.matches?.('.splitter'))adjustPanel(e.target,null,true)})
document.addEventListener('keydown',e=>{
  if(!e.target.matches?.('.splitter')||!['ArrowLeft','ArrowRight','Home'].includes(e.key))return
  e.preventDefault()
  adjustPanel(e.target,e.key==='Home'?null:e.target.previousElementSibling.offsetWidth+(e.key==='ArrowRight'?12:-12),true)
})
