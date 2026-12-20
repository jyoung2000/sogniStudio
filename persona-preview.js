// This viewer only uses the local File objects from the open persona or draft.
// It owns its URLs so the library can refresh independently while it is open.
export const personaImages=p=>p.sheet?[...p.photos,p.sheet]:[...p.photos]
const title=(p,index)=>index===p.photos.length?'Character sheet':'Photo '+(index+1)
export function inspectButton(image,description,open){
 const b=document.createElement('button')
 b.type='button'
 b.className='inspectPhoto'
 b.setAttribute('aria-label','Preview '+description)
 b.setAttribute('aria-haspopup','dialog')
 b.onclick=open
 if(image)b.append(image)
 const icon=document.createElement('span')
 icon.className='inspectIcon'
 icon.setAttribute('aria-hidden','true')
 icon.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5"/></svg>'
 b.append(icon)
 return b
}

export function previewPersona(p,initial=0,draft=null){
 const files=personaImages(p)
 if(!files.length||document.getElementById('personaPreview'))return
 const dialog=document.createElement('dialog')
 dialog.id='personaPreview'
 dialog.setAttribute('aria-labelledby','previewName previewLabel')
 dialog.innerHTML=`
  <div class="pvHead">
   <div><h2 id="previewName"></h2><div id="previewLabel" aria-live="polite"></div></div>
   <span id="previewCount"></span>
   <button type="button" id="previewClose" aria-label="Close preview" autofocus>×</button>
  </div>
  <div id="previewStage">
   <img draggable="false" id="previewImage">
   <span id="previewError" hidden role="alert">Couldn’t open this image. Try replacing it in the persona editor.</span>
  </div>
  <div class="pvBar">
   <button type="button" id="previewPrev" aria-label="Previous image">‹</button>
   <div class="pvZoom">
    <button type="button" id="previewZoomOut" aria-label="Zoom out">−</button>
    <button type="button" id="previewFit" aria-label="Fit image to screen">Fit</button>
    <button type="button" id="previewZoomIn" aria-label="Zoom in">+</button>
   </div>
   <button type="button" id="previewNext" aria-label="Next image">›</button>
  </div>
  <div id="previewStrip" role="group" aria-label="Persona images"></div>
  <div id="previewDraft">
   <label><input id="previewInclude" type="checkbox">Include in draft</label>
   <button type="button" id="previewApply" class="primary">Apply</button>
  </div>
  <small id="previewNote" role="status"></small>`
 const get=id=>dialog.querySelector('#preview'+id)
 const image=get('Image'),stage=get('Stage'),strip=get('Strip'),include=get('Include')
 const urls=files.map(f=>URL.createObjectURL(f))
 const selected=files.map((_,i)=>!draft?.skip?.includes(i))
 const name=p.name?.trim()||p.handle?.trim()||'New persona'
 get('Name').textContent=name
 get('Draft').hidden=!draft
 get('Note').hidden=!draft
 get('Next').hidden=get('Prev').hidden=strip.hidden=files.length===1
 let index=initial,scale=1,x=0,y=0,ready=false
 const pointers=new Map()

 function paint(){
  const w=stage.clientWidth,h=stage.clientHeight
  const fit=ready?Math.min(w/image.naturalWidth,h/image.naturalHeight):0
  const edge=(n,area)=>Math.max(0,(n*fit*scale-area)/2)
  const mx=edge(image.naturalWidth,w),my=edge(image.naturalHeight,h)
  x=Math.max(-mx,Math.min(mx,x))
  y=Math.max(-my,Math.min(my,y))
  image.style.transform='translate('+x+'px,'+y+'px) scale('+scale+')'
  stage.classList.toggle('magnified',scale>1)
  get('ZoomOut').disabled=scale<=1
  get('ZoomIn').disabled=!ready||scale>=8
  get('Fit').textContent=scale===1?'Fit':Math.round(scale*100)+'%'
 }
 function zoom(next,cx=0,cy=0){
  if(!ready)return
  const factor=Math.min(8,Math.max(1,next))/scale
  x=cx+(x-cx)*factor;y=cy+(y-cy)*factor
  scale*=factor
  paint()
 }
 function selection(){
  if(!draft)return
  include.checked=selected[index]
  const count=selected.filter(Boolean).length
  get('Note').textContent=count?'Only this draft changes. Saved photos stay the same.':'Select at least one image for this draft.'
  get('Apply').disabled=!count
  get('Apply').textContent='Apply · '+count
  Array.from(strip.children).forEach((b,i)=>{
   b.classList.toggle('included',selected[i])
   b.setAttribute('aria-label',title(p,i)+(selected[i]?', included':', excluded'))
  })
 }
 function caption(){
  const parts=[title(p,index)]
  if(index===0)parts.push('Cover')
  if(ready)parts.push(image.naturalWidth+' × '+image.naturalHeight)
  get('Label').textContent=parts.join(' · ')
 }
 function show(i){
  index=(i+files.length)%files.length
  pointers.clear()
  scale=1;x=y=0;ready=false
  image.hidden=get('Error').hidden=true
  image.alt=name+' · '+title(p,index)
  image.src=urls[index]
  get('Count').textContent=(index+1)+' / '+files.length
  Array.from(strip.children).forEach((b,i)=>b.setAttribute('aria-current',String(i===index)))
  const thumb=strip.children[index]
  strip.scrollLeft=thumb.offsetLeft+(thumb.offsetWidth-strip.clientWidth)/2
  caption();selection();paint()
 }
 image.onload=()=>{ready=true;image.hidden=false;caption();paint()}
 image.onerror=()=>{ready=false;image.hidden=true;get('Error').hidden=false;paint()}
 urls.forEach((url,i)=>{
  const b=document.createElement('button'),thumb=document.createElement('img')
  b.type='button';b.setAttribute('aria-label',title(p,i))
  thumb.src=url;thumb.alt='';thumb.draggable=false
  b.append(thumb);b.onclick=()=>show(i);strip.append(b)
 })
 get('Prev').onclick=()=>show(index-1)
 get('Next').onclick=()=>show(index+1)
 get('ZoomIn').onclick=()=>zoom(scale*2)
 get('ZoomOut').onclick=()=>zoom(scale/2)
 get('Fit').onclick=()=>zoom(1)
 get('Close').onclick=()=>dialog.close()
 include.onchange=()=>{selected[index]=include.checked;selection()}
 get('Apply').onclick=()=>{
  if(!draft||!selected.some(Boolean))return
  const skip=selected.flatMap((on,i)=>on?[]:[i])
  dialog.close()
  draft.apply(skip)
 }
 dialog.onkeydown=e=>{
  if(e.altKey||e.metaKey||e.ctrlKey)return
  const actions={ArrowLeft:'Prev',ArrowRight:'Next','+':'ZoomIn','=':'ZoomIn','-':'ZoomOut','0':'Fit'}
  if(Object.hasOwn(actions,e.key)){
   e.preventDefault()
   const control=get(actions[e.key])
   if(!control.hidden)control.click()
  }
 }
 // Zoom about the pointer and clamp panning to the displayed image edges.
 function point(e){
  const rect=stage.getBoundingClientRect()
  return {x:e.clientX-rect.left-rect.width/2,y:e.clientY-rect.top-rect.height/2}
 }
 const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
 let origin,lastTap
 stage.onpointerdown=e=>{
  if(!ready||e.button!==0||pointers.size>=2)return
  stage.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId,point(e))
  origin=pointers.size===1?point(e):null
  if(!origin)lastTap=null
 }
 stage.onpointermove=e=>{
  const before=pointers.get(e.pointerId)
  if(!before)return
  const after=point(e)
  pointers.set(e.pointerId,after)
  if(pointers.size===2){
   const other=[...pointers.values()].find(v=>v!==after)
   const previous=distance(before,other)
   if(previous<1)return
   x+=(after.x-before.x)/2;y+=(after.y-before.y)/2
   zoom(scale*distance(after,other)/previous,(after.x+other.x)/2,(after.y+other.y)/2)
  }else if(scale>1){
   x+=after.x-before.x;y+=after.y-before.y;paint()
  }
 }
 stage.onpointercancel=stage.onlostpointercapture=e=>{
  if(pointers.delete(e.pointerId))origin=lastTap=null
 }
 stage.onpointerup=e=>{
  if(!pointers.delete(e.pointerId)||!origin)return
  const end=point(e),dx=end.x-origin.x,dy=end.y-origin.y
  if(scale===1&&files.length>1&&Math.abs(dx)>48&&Math.abs(dx)>1.4*Math.abs(dy)){
   lastTap=null;show(index+(dx<0?1:-1))
  }else if(distance(origin,end)<10){
   if(lastTap&&e.timeStamp-lastTap.time<350&&distance(lastTap,end)<26){
    zoom(scale===1?2:1,end.x,end.y);lastTap=null
   }else lastTap={...end,time:e.timeStamp}
  }else lastTap=null
 }
 stage.onwheel=e=>{
  if(e.ctrlKey||e.metaKey)return
  e.preventDefault()
  const {x,y}=point(e)
  zoom(scale*(e.deltaY<0?1.2:1/1.2),x,y)
 }
 const observer=new ResizeObserver(paint)
 dialog.onclose=()=>{
  observer.disconnect()
  urls.forEach(url=>URL.revokeObjectURL(url))
  dialog.remove()
 }
 document.body.append(dialog)
 dialog.showModal()
 observer.observe(stage)
 show(initial)
}
