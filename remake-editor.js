import {guideBoard,guidePosition,prepareStill} from './remake.mjs'
import {shotPlan} from './engine.mjs'

// This editor owns temporary thumbnails only. The draft takes the actual
// File objects, so closing the editor never invalidates queued references.
export function remakeEditor({source,validate,problem,generate,frame,saveFrame,connectShot}){
 const el=id=>document.getElementById(id)
 const root=el('remakeOptions')
 root.innerHTML=`
  <fieldset id="remakeLocks"><legend>Keep from the source</legend>
   <label><input type="checkbox" value="subject" checked> Subject</label>
   <label><input type="checkbox" value="layout" checked> Composition</label>
   <label><input type="checkbox" value="look" checked> Lighting & style</label>
   <label><input type="checkbox" value="motion" checked> Camera & action</label>
  </fieldset>
  <div id="lookPair">
   <img id="lookThumb" hidden alt="Style reference">
   <input hidden type="file" id="remakeLook" accept="image/png,image/jpeg,image/webp">
   <button type="button" id="pickLook">Add style image</button>
   <button type="button" hidden id="removeLook" class="link">Remove</button>
  </div>
  <small>Only the look comes from this second image. Keep the original cast and scene.</small>
  <details id="editGuides">
   <summary>Edited frames <span id="guideCount"></span></summary>
   <p>Choose a moment in the source. Add an edited still or change that frame with Qwen. Approved edits guide the scene during motion.</p>
   <div id="guideList"></div>
   <fieldset id="guideForm">
    <div class="row"><label>Source time (s)<input id="guideTime" type="number" min="0" step="any" inputmode="decimal" value="0"></label>
    <button id="guidePlayhead" type="button" class="link">Use playhead</button></div>
    <small id="guideClock"></small>
    <button type="button" class="link" id="saveGuide">Save source frame</button>
    <label>What changes?<textarea id="guideCaption" rows="2" maxlength="280" placeholder="The cyclist wears a copper raincoat throughout the shot."></textarea></label>
    <input id="guideFile" hidden type="file" accept="image/png,image/jpeg,image/webp">
    <div class="row"><button id="pickGuide" type="button">Upload edited still</button>
    <button id="paintGuide" type="button">Edit with Qwen</button></div>
    <small>Qwen receives this frame and edit instructions. One test may use Sparks.</small>
   </fieldset>
   <div id="guideCompare" hidden>
    <div class="row"><figure><img id="frameBefore" alt="Original frame"><figcaption>Source</figcaption></figure>
    <figure><img id="frameAfter" alt="Edited frame"><figcaption>Edit</figcaption></figure></div>
    <p id="guideDescription"></p>
    <div class="row"><button id="discardGuide" type="button">Discard</button><button id="keepGuide" type="button" class="primary">Use edited frame</button></div>
   </div>
   <small id="guideMessage" role="status"></small>
  </details>
  <details id="ltxShot" hidden></details>`
 const locks=[...el('remakeLocks').querySelectorAll('input')]
 const style=locks[2],videoLock=locks[3]
 let active=false,points=[],look,pending,revision=0,working=false
 let links=[]
 function url(file){
  const link=URL.createObjectURL(file)
  links.push(link)
  return link
 }
 const start=()=>el('reverseStart').valueAsNumber
 const plan=()=>shotPlan(el('reverseLength').valueAsNumber)
 const direct=connectShot?.({root:el('ltxShot'),read:()=>{
  const src=source()
  if(!active||pending||working||src?.media!=='video')throw Error('Finish reviewing the edited frames first.')
  return {file:src.file,sourceSeconds:src.viewer.duration,start:start(),seconds:el('reverseLength').valueAsNumber,
   points:points.slice(),direction:el('reverseDirection').value.trim(),look:!!look}
 }})
 function position(time){
  if(time>=source().viewer.duration)throw Error('Choose a moment inside the source video.')
  return guidePosition(time,start(),plan())
 }
 function clock(time){
  const {clip,frameIndex}=position(time)
  return 'Source '+time.toFixed(3)+'s · H3 clip '+(clip+1)+' · '+(frameIndex/24).toFixed(3)+'s'
 }
 function displayTime(){
  try{el('guideClock').textContent=clock(el('guideTime').valueAsNumber)}
  catch(e){el('guideClock').textContent=e.message}
 }
 function paint(){
  links.forEach(link=>URL.revokeObjectURL(link))
  links=[]
  const src=source(),video=src?.media==='video'
  root.hidden=!active
  el('reverseRemakeMode').textContent=video?'Remake scene':'Remake image'
  el('reverseRemakeMode').disabled=video&&src.viewer.duration<2
  el('reverseRemakeMode').setAttribute('aria-pressed',String(active))
  el('reverseExtractMode').setAttribute('aria-pressed',String(!active))
  el('reverseRemakeMode').classList.toggle('selected',active)
  el('reverseExtractMode').classList.toggle('selected',!active)
  videoLock.closest('label').hidden=!video
  el('editGuides').hidden=!video
  el('ltxShot').hidden=!video||!direct
  style.disabled=!!look
  el('lookThumb').hidden=el('removeLook').hidden=!look
  el('pickLook').textContent=look?'Replace style image':'Add style image'
  el('lookThumb').removeAttribute('src')
  if(look)el('lookThumb').src=url(look)
  el('guideCount').textContent=points.length+' / 5'
  const list=el('guideList')
  list.replaceChildren()
  for(const point of points){
   const row=document.createElement('div'),img=new Image(),go=document.createElement('button'),remove=document.createElement('button')
   img.src=url(point.file);img.alt='Edited frame'
   try{go.textContent=clock(point.time)}catch{go.textContent='Outside selection · '+point.time.toFixed(3)+'s'}
   go.title=point.caption
   go.onclick=()=>{src.viewer.pause();src.viewer.currentTime=point.time;el('guideTime').value=point.time;displayTime()}
   remove.textContent='Remove';remove.className='link'
   remove.onclick=()=>{points=points.filter(p=>p!==point);paint();validate()}
   row.append(img,go,remove)
   list.append(row)
  }
  el('guideCompare').hidden=!pending
  el('guideForm').hidden=!!pending||points.length>=5
  for(const id of ['frameBefore','frameAfter'])el(id).removeAttribute('src')
  el('guideDescription').textContent=''
  if(pending){
   el('frameBefore').src=url(pending.original)
   el('frameAfter').src=url(pending.file)
   el('guideDescription').textContent=pending.time.toFixed(3)+'s · '+pending.caption
  }
  if(video&&active)displayTime()
 }
 function reset(){
  direct?.reset()
  revision++
  look=pending=null;active=working=false;points=[]
  el('guideForm').disabled=false
  el('guideTime').value='0'
  el('guideCaption').value=el('guideMessage').textContent=''
  el('editGuides').open=false
  el('pickLook').disabled=false
  for(const input of locks)input.checked=true
  paint()
 }
 function change(enabled){
  if(working)return
  if(!enabled)direct?.hide()
  active=enabled
  el('reverseAttach').checked=enabled||source().media==='video'
  paint();validate()
 }
 function settings(){
  if(working)throw Error('Preparing your reference…')
  if(!active)return {}
  if(pending)throw Error('Use or discard the edited frame before continuing.')
  const video=source().media==='video'
  if(video)displayTime()
  return {remake:true,look,board:video?guideBoard(points,start(),plan()):[],
   preserve:locks.filter(c=>c.checked&&!c.disabled&&(!c.closest('label').hidden)).map(c=>c.value)}
 }
 async function prepare(fn,message){
  if(working||!active)return
  const token=++revision
  let error
  working=true;el('pickLook').disabled=true;el('guideForm').disabled=true
  el('guideMessage').textContent=message
  validate()
  try{
   const apply=await fn(()=>revision===token)
   if(token===revision)apply?.()
  }catch(e){error=e.message||'Could not prepare that still. Choose a different image.'}
  finally{
   if(token===revision){
    working=el('pickLook').disabled=el('guideForm').disabled=false
    el('guideMessage').textContent=error||''
    paint();validate()
    if(error)problem(error)
    if(pending)el('guideCompare').scrollIntoView({block:'nearest'})
   }
  }
 }
 el('reverseRemakeMode').onclick=()=>change(true)
 el('reverseExtractMode').onclick=()=>change(false)
 el('pickLook').onclick=()=>el('remakeLook').click()
 el('remakeLook').onchange=()=>{
  const input=el('remakeLook'),file=input.files[0]
  input.value=''
  if(file)prepare(async()=>{
   const photo=await prepareStill(file)
   return ()=>{look=photo;style.checked=false}
  },'')
 }
 el('removeLook').onclick=()=>{look=null;style.checked=true;paint();validate()}
 el('guidePlayhead').onclick=()=>{
  const viewer=source().viewer
  viewer.pause();el('guideTime').value=viewer.currentTime.toFixed(4)
  displayTime()
 }
 el('saveGuide').hidden=!saveFrame
 el('saveGuide').onclick=()=>{
  const src=source(),time=el('guideTime').valueAsNumber
  src.viewer.pause()
  prepare(async current=>{
   position(time)
   const photo=await frame(src.file,time)
   if(!current())return
   const saved=await saveFrame(photo,'Frame-'+Math.round(time*1000)+'ms.jpg',true)
   if(window.Takechain&&!saved)throw Error('Could not save the source frame. Check free space.')
   return ()=>{el('guideClock').textContent=clock(time)}
  },'Extracting source frame…')
 }
 el('guideTime').oninput=displayTime
 el('guideTime').onchange=()=>{
  try{const t=el('guideTime').valueAsNumber;position(t);source().viewer.currentTime=t}catch{}
 }
 function edit(file){
  const src=source(),time=el('guideTime').valueAsNumber
  const caption=el('guideCaption').value.trim()
  let pos
  try{
   pos=position(time)
   if(!caption||/[<>@\r\n]/.test(caption))throw Error('Describe the edit in one line without tags or angle brackets.')
   if(points.some(p=>position(p.time).sourceTime===pos.sourceTime))throw Error('Remove the existing guide at this time first.')
  }catch(e){problem(e.message);el('guideMessage').textContent=e.message;return}
  if(!file&&!confirm('Send this single frame and the change to Qwen Edit? One image request may use Sparks.'))return
  src.viewer.pause()
  prepare(async current=>{
   const original=await prepareStill(await frame(src.file,Math.min(time,src.viewer.duration-.001)))
   if(!current())return
   const shape=src.viewer.videoWidth>1.1*src.viewer.videoHeight?0:src.viewer.videoHeight>1.1*src.viewer.videoWidth?1:2
   const edited=file||await generate({purpose:'storyboard',photos:[original],shape,
    scene:'Edit the source still. Keep the camera, subject identity, position, pose, light and surroundings except where this change requires otherwise. '+caption})
   if(!edited||!current())return
   const photo=await prepareStill(edited,file?0:src.viewer.videoWidth/src.viewer.videoHeight)
   return ()=>{pending={original,file:photo,time,caption}}
  },file?'Checking the edited frame…':'Rendering a frame with Qwen…')
 }
 el('pickGuide').onclick=()=>el('guideFile').click()
 el('guideFile').onchange=()=>{
  const input=el('guideFile'),file=input.files[0]
  input.value=''
  if(file)edit(file)
 }
 el('paintGuide').onclick=()=>edit()
 el('discardGuide').onclick=()=>{pending=null;paint();validate()}
 el('keepGuide').onclick=()=>{
  const {time,file,caption}=pending
  points.push({time,file,caption})
  points.sort((a,b)=>a.time-b.time)
  pending=null;el('guideCaption').value=''
  paint();validate()
 }
 return {reset,paint,settings,enabled:()=>active}
}
