// Begin at the top of Create. Scrolling up to the top in the middle of a
// gesture, pinching, or dragging a field must never clear a draft.
export function setupCreateReset({locked,reset,flash}){
 const create=document.getElementById('create')
 const button=document.getElementById('resetCreate')
 const hint=document.getElementById('pullReset')
 const label=hint.querySelector('span')
 const threshold=104
 let drag,blockClick=false
 const ready=()=>!create.hidden&&!document.querySelector('dialog[open]')&&!locked()
 function cancel(){
  drag=null
  hint.hidden=true
  document.documentElement.classList.remove('pullingCreate')
  document.removeEventListener('touchmove',touchMove)
 }
 function start(event,point,id){
  cancel()
  blockClick=false
  if(!ready()||window.scrollY>0||window.visualViewport?.scale>1)return
  if(point.clientY>document.getElementById('choices').getBoundingClientRect().bottom+18)return
  if(event.target.closest('textarea,input,select,[contenteditable],nav,a,#account'))return
  drag={x:point.clientX,y:point.clientY,id}
 }
 function move(event,point){
  if(!drag)return
  if(!ready()||window.scrollY>0)return cancel()
  const dx=Math.abs(point.clientX-drag.x),dy=point.clientY-drag.y
  if(!drag.started&&Math.max(dx,Math.abs(dy))<8)return
  if(dy<=0||dx>dy*.75)return cancel()
  if(event.cancelable)event.preventDefault()
  drag.started=true
  drag.armed=dy>=threshold
  blockClick=true
  document.documentElement.classList.add('pullingCreate')
  const progress=Math.min(1,dy/threshold)
  hint.style.setProperty('--pull',progress)
  hint.classList.toggle('ready',drag.armed)
  const text=drag.armed?'Release to reset form':'Pull to reset form'
  if(label.textContent!==text)label.textContent=text
  hint.hidden=false
 }
 function finish(){
  const apply=drag?.armed&&ready()&&window.scrollY<=0
  cancel()
  if(apply)reset()
 }
 function touchMove(event){
  const touch=event.touches[0]
  if(event.touches.length!==1||touch.identifier!==drag?.id)return cancel()
  move(event,touch)
 }
 document.addEventListener('touchstart',event=>{
  if(event.touches.length!==1)return cancel()
  const touch=event.touches[0]
  start(event,touch,touch.identifier)
  if(drag)document.addEventListener('touchmove',touchMove,{passive:false})
 },{passive:true})
 document.addEventListener('touchend',event=>{
  if(event.touches.length||event.changedTouches[0]?.identifier!==drag?.id)return cancel()
  finish()
 },{passive:true})
 document.addEventListener('touchcancel',cancel)
 // Mouse drags get the same feedback in the Docker browser. Swallow the
 // click some browsers send after a drag across a media tab.
 document.addEventListener('mousedown',event=>{
  if(event.button===0)start(event,event,'mouse')
 })
 document.addEventListener('mousemove',event=>{
  if(drag?.id==='mouse'){
   if(!(event.buttons&1))return cancel()
   move(event,event)
  }
 })
 document.addEventListener('mouseup',event=>{if(drag?.id==='mouse'&&event.button===0)finish()})
 document.addEventListener('click',event=>{
  if(blockClick&&event.detail){
   blockClick=false
   event.preventDefault()
   event.stopImmediatePropagation()
  }
 },true)
 document.addEventListener('keydown',event=>{if(event.key==='Escape')cancel()})
 document.addEventListener('visibilitychange',cancel)
 window.addEventListener('blur',cancel)
 button.onclick=()=>{
  if(!ready())return flash('Wait for the current operation to finish.')
  if(confirm('Reset this draft to your defaults? Saved items and queued jobs will stay in place.'))reset()
 }
}
