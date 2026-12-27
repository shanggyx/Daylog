'use strict'

class PhotoPose{
  constructor(width,height){
    this.width=width;this.height=height
    this.x=this.y=this.turn=0
    this.auto=true
  }
  resize(w,h){
    this.w=w;this.h=h
    const swap=this.turn%2
    this.iw=swap?this.height:this.width
    this.ih=swap?this.width:this.height
    this.fit=Math.min(1,w/this.iw,h/this.ih)
    if(this.auto)this.center()
    else this.zoom(this.scale)
  }
  center(scale){
    this.auto=scale===undefined
    this.scale=scale??this.fit
    this.x=this.y=0
  }
  rotate(step){
    this.turn=(this.turn+step+4)%4
    this.x=this.y=0
    this.resize(this.w,this.h)
  }
  pan(x,y){
    // Always leave a handle on the image, even when panning a small picture.
    const limit=(v,size,offset)=>{
      const half=size*this.scale/2
      const edge=v/2+half-Math.min(32,half,v/2)
      return Math.max(-edge,Math.min(offset,edge))
    }
    this.x=limit(this.w,this.iw,x)
    this.y=limit(this.h,this.ih,y)
  }
  zoom(scale,x=0,y=0){
    const next=Math.min(32,Math.max(Math.min(.05,this.fit),scale))
    const ratio=next/this.scale
    this.scale=next;this.auto=false
    this.pan(x-(x-this.x)*ratio,y-(y-this.y)*ratio)
  }
}

const photoCleanups=new Set()
function disposePhotos(){
  if(typeof document!=='undefined')PreviewArrows.clear(modal)
  for(const dispose of photoCleanups)dispose()
}
if(typeof document!=='undefined')document.addEventListener('close',e=>{
  if(e.target===modal&&!modal.open)disposePhotos()
},true)
if(typeof module!=='undefined')module.exports={PhotoPose}

function mountPhoto(img,{file,read,save,more=[],cleanup}={}){
  const controller=new AbortController(),job={}
  const on=(node,type,fn,options={})=>node.addEventListener(type,fn,{...options,signal:controller.signal})
  const root=document.createElement('div')
  root.className='photo-view'
  root.innerHTML='<div class="photo-canvas" tabindex="0" aria-label="图片预览，滚轮缩放，左键拖动"></div>'+
    '<div class="photo-bar" role="group" aria-label="看图工具"></div><div class="photo-menu" role="menu" hidden></div>'
  const [area,bar,menu]=root.children
  img.replaceWith(root)
  img.draggable=false
  area.append(img)
  let pose,drag,busy=false
  const current=()=>!job.cancelled&&modal.open&&img.isConnected
  function paint(){
    const {x,y,turn,scale}=pose
    img.style.transform='translate(-50%,-50%) translate('+x+'px,'+y+'px) rotate('+turn*90+'deg) scale('+scale+')'
    percent.textContent=Number((scale*100).toFixed(scale<.1?2:0))+'%'
    img.style.visibility='visible'
  }
  function closeMenu(focus=false){
    if(menu.hidden)return
    menu.hidden=true;toggle.setAttribute('aria-expanded','false')
    if(focus)area.focus({preventScroll:true})
  }
  function layout(){
    if(!current()||!img.naturalWidth||!area.clientWidth||!area.clientHeight)return
    pose??=new PhotoPose(img.naturalWidth,img.naturalHeight)
    pose.resize(area.clientWidth,area.clientHeight)
    paint()
    // The initial ResizeObserver delivery can follow a click on a just-loaded image.
    if(!menu.hidden)positionMenu(menu.offsetLeft,menu.offsetTop)
  }
  function stop(){
    if(drag&&area.hasPointerCapture(drag.id))area.releasePointerCapture(drag.id)
    drag=null;area.classList.remove('dragging')
  }
  function dispose(){
    job.cancelled=true
    controller.abort();observer.disconnect();stop()
    photoCleanups.delete(dispose)
    cleanup?.()
  }

  // Custom media URLs are cross-origin. Only request bytes on explicit copy/export.
  async function output(action){
    if(busy||!pose||!current())return
    if(file?.size>85000000||pose.width*pose.height>20000000)return notify('图片过大，请使用原文件')
    busy=true
    let bitmap
    try{
      if(read||file?.id){
        const blob=await (read?read():readSavedFile(file,job))
        if(!current())return
        bitmap=await createImageBitmap(blob)
      }
      if(!current())return
      const canvas=document.createElement('canvas')
      canvas.width=pose.width;canvas.height=pose.height
      canvas.getContext('2d').drawImage(bitmap||img,0,0)
      const png=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))
      if(!current())return
      if(!png||png.size>85000000)throw Error('无法导出此图片')
      const bytes=new Uint8Array(await png.arrayBuffer())
      if(current()&&await call(action,bytes)&&current())notify(action==='extraImageCopy'?'已复制图片':'已保存')
    }catch(e){if(current())notify(e.message)}
    finally{bitmap?.close();busy=false}
  }
  const copy=()=>output('extraImageCopy'),savePNG=()=>output('extraImageSave')
  const click=(node,fn)=>on(node,'click',()=>{
    if(!pose)return
    if(node!==toggle)closeMenu(true)
    fn()
    if(current())paint()
  })
  function control(parent,name,title,fn){
    const b=document.createElement('button')
    b.type='button';b.title=title;b.setAttribute('aria-label',title)
    if(name)b.innerHTML=icon(name)
    if(parent===menu){
      b.setAttribute('role','menuitem');b.append(title)
    }
    click(b,fn);parent.append(b)
    return b
  }
  const btn=(...args)=>control(bar,...args)
  btn('minus','缩小',()=>pose.zoom(pose.scale/1.25))
  const percent=btn(null,'原始尺寸',()=>pose.center(1))
  percent.className='photo-percent'
  btn('plus','放大',()=>pose.zoom(pose.scale*1.25))
  btn('maximize','适应窗口',()=>pose.center())
  btn('rotate-cw','向右旋转',()=>pose.rotate(1))
  function show(x,y){
    if(!pose)return
    stop()
    menu.hidden=false;toggle.setAttribute('aria-expanded','true')
    positionMenu(x,y)
    menu.scrollTop=0
    menu.firstChild.focus({preventScroll:true})
  }
  function positionMenu(x,y){
    menu.style.maxHeight=area.clientHeight+'px'
    menu.style.left=Math.max(0,Math.min(x,root.clientWidth-menu.offsetWidth))+'px'
    menu.style.top=Math.max(0,Math.min(y,area.clientHeight-menu.offsetHeight))+'px'
  }
  const toggle=btn('ellipsis','更多操作',()=>{
    if(menu.hidden)show(toggle.offsetLeft,area.clientHeight)
    else closeMenu()
  })
  toggle.setAttribute('aria-haspopup','menu')
  toggle.setAttribute('aria-expanded','false')
  for(const item of [
    ['copy','复制图片',copy],
    ['download',save?'另存原图':'另存为 PNG',save||savePNG],
    ['maximize','适应窗口',()=>pose.center()],
    ['square','原始尺寸',()=>pose.center(1)],
    ['rotate-ccw','向左旋转',()=>pose.rotate(-1)],
    ['rotate-cw','向右旋转',()=>pose.rotate(1)],
    ...more
  ])control(menu,...item)
  for(const [action,fn] of [['extraImageCopy',copy],['extraImageSave',savePNG]]){
    const b=modal.querySelector('[data-photo="'+action+'"]')
    if(b)click(b,fn)
  }
  lucide.createIcons({root})
  on(area,'wheel',e=>{
    e.preventDefault()
    closeMenu()
    if(!pose||!e.deltaY)return
    stop()
    const r=area.getBoundingClientRect()
    const delta=e.deltaY*(e.deltaMode===1?32:e.deltaMode===2?120:1)
    pose.zoom(pose.scale*Math.exp(Math.max(-.25,Math.min(.25,-delta*.002))),
      e.clientX-r.left-r.width/2,e.clientY-r.top-r.height/2)
    paint()
  },{passive:false})
  on(area,'pointerdown',e=>{
    if(e.button!==0||!pose||drag)return
    area.focus({preventScroll:true})
    area.setPointerCapture(e.pointerId)
    drag={id:e.pointerId,x:e.clientX-pose.x,y:e.clientY-pose.y}
    area.classList.add('dragging')
  })
  on(area,'pointermove',e=>{
    if(drag?.id!==e.pointerId)return
    pose.pan(e.clientX-drag.x,e.clientY-drag.y);paint()
  })
  for(const type of ['pointerup','pointercancel','lostpointercapture'])
    on(area,type,e=>{if(e.pointerId===drag?.id)stop()})
  on(area,'dblclick',()=>{
    if(!pose)return
    if(pose.auto)pose.center(pose.fit===1?2:1)
    else pose.center()
    paint()
  })
  on(area,'contextmenu',e=>{
    e.preventDefault()
    const r=root.getBoundingClientRect()
    show(e.clientX-r.left,e.clientY-r.top)
  })
  on(document,'pointerdown',e=>{if(!menu.contains(e.target)&&!toggle.contains(e.target))closeMenu()},{capture:true})
  on(document,'focusin',e=>{if(!menu.contains(e.target)&&!toggle.contains(e.target))closeMenu()})
  on(window,'blur',()=>{stop();closeMenu()})
  on(document,'keydown',e=>{
    if(menu.hidden)return
    if(e.key==='Escape'){
      e.preventDefault();e.stopPropagation();closeMenu(true)
    }else if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault()
      const items=[...menu.children],step=e.key==='ArrowUp'?-1:1
      items[(items.indexOf(document.activeElement)+step+items.length)%items.length].focus()
    }
  },{capture:true})
  on(area,'keydown',e=>{
    if(!pose||e.ctrlKey||e.altKey||e.metaKey)return
    if(e.key==='+'||e.key==='=')pose.zoom(pose.scale*1.25)
    else if(e.key==='-')pose.zoom(pose.scale/1.25)
    else if(e.key==='0')pose.center()
    else return
    e.preventDefault();paint()
  })
  const observer=new ResizeObserver(layout)
  observer.observe(area)
  photoCleanups.add(dispose)
  on(img,'load',layout)
  on(img,'error',()=>{if(current())notify('无法读取图片')})
  layout()
  return dispose
}
