// The album photo is sent only to Screenwriter. The generation callback gets
// plain style text and uses the same bundled test photo for every comparison.
export function setupStyleCapture({analyze,test,save,locked,flash}){
 const dialog=document.createElement('dialog')
 dialog.id='styleCaptureDialog'
 dialog.setAttribute('aria-labelledby','styleCaptureTitle')
 dialog.innerHTML=`
  <div class="captureHead">
   <h2 id="styleCaptureTitle">Style from an image</h2>
   <button id="styleCaptureClose" type="button" aria-label="Close style capture">
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M5 5l10 10M15 5 5 15"/></svg>
   </button>
  </div>
  <div id="styleCaptureBody">
   <input hidden id="styleCaptureFile" type="file" accept="image/jpeg,image/png,image/webp">
   <p id="styleCaptureIntro">Choose a look you like. Screenwriter will describe it and try it on a sample photo.</p>
   <button id="styleCapturePick" type="button">
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><rect x="3" y="5" width="25" height="22" rx="5"/><path d="M4 22l6-6 8 8m-3-3 7-7 6 6"/><circle cx="11" cy="11.5" r="2"/></svg>
    Choose image
    <small>JPEG, PNG or WebP up to 32 MB</small>
   </button>
   <div id="styleCapturePair" hidden>
    <figure><button type="button" id="styleCaptureLeft" aria-label="Enlarge reference image"></button><figcaption id="styleCaptureCaption">Your image</figcaption></figure>
    <figure><button type="button" id="styleCaptureRight" aria-label="Enlarge preview"></button><figcaption id="styleCaptureSample">Sample photo</figcaption></figure>
   </div>
   <button type="button" id="styleCaptureCompare" hidden></button>
   <div id="styleCaptureEdit" hidden>
    <label for="styleCaptureNotes">Style prompt</label>
    <textarea id="styleCaptureNotes" rows="3" maxlength="600"></textarea>
    <small id="styleCaptureHint" role="status"></small>
    <details id="styleCaptureAdjust">
     <summary>Refine with Screenwriter</summary>
     <p id="styleCaptureCompareHint">Refining sends reduced copies of your reference and the last test to Screenwriter. One analysis and one test render may use Sparks.</p>
     <button type="button" id="styleCaptureMatch">Match closer</button>
     <label for="styleCaptureFeedback">What should change?</label>
     <textarea id="styleCaptureFeedback" rows="2" maxlength="600" placeholder="Soften the shadows and bring out more grain…"></textarea>
    </details>
   </div>
   <div id="styleCaptureNaming" hidden>
    <label for="styleCaptureName">Style name</label>
    <input id="styleCaptureName" type="text" maxlength="80" placeholder="Soft daylight" autocomplete="off">
    <label class="captureOption"><input id="styleCapturePrompt" type="checkbox" checked> Also save the style text in My prompts</label>
   </div>
   <button id="styleCaptureZoom" hidden type="button" aria-label="Return to comparison"></button>
   <div id="styleCaptureWaiting" hidden role="status"><progress></progress><p id="styleCaptureProgress"></p></div>
  </div>
  <div id="styleCaptureFoot">
   <p role="alert" id="styleCaptureError"></p>
   <small id="styleCaptureCost"></small>
   <div class="captureButtons">
    <button type="button" id="styleCaptureChange">Change image</button>
    <button type="button" id="styleCaptureExtract" class="capturePrimary">Analyze &amp; test</button>
    <button type="button" id="styleCaptureStop">Stop</button>
    <button type="button" id="styleCaptureRetry">Test again</button>
    <button type="button" id="styleCaptureApprove" class="capturePrimary">Looks right</button>
    <button type="button" id="styleCaptureBack">Back</button>
    <button type="button" id="styleCaptureSave" class="capturePrimary">Save style</button>
   </div>
  </div>`
 document.body.append(dialog)
 const $=id=>dialog.querySelector('#styleCapture'+id)
 const stock=new Image()
 stock.alt='Original sample photo'
 const wait='Please wait for the current operation to finish.'
 let source,result,job,view,showStock=false
 const edited=()=>$('Notes').value.trim()
 const feedback=()=>$('Feedback').value.trim()
 const valid=()=>edited()&&edited().length<=600&&!/@|<[^>]+>|:\/\/|\b(?:data|blob):|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(edited())
 const approved=()=>!!result&&result.notes===edited()&&!feedback()
 const error=text=>{$('Error').textContent=text}

 function clear(){
  for(const item of [source,result])if(item)URL.revokeObjectURL(item.url)
  source=result=null
  showStock=false
  $('Zoom').hidden=true
  for(const id of ['Right','Left','Zoom'])$(id).replaceChildren()
  for(const id of ['File','Name','Notes','Feedback'])$(id).value=''
  $('Prompt').checked=true
  $('Adjust').open=false
  error('')
 }
 function cancel(){
  const controller=job
  job=null
  controller?.abort()
  clear()
  dialog.close()
 }
 function open(){
  if(locked())return flash(wait)
  if(dialog.open)return
  clear()
  show('empty')
  dialog.showModal()
  $('Pick').focus()
 }
 function sync(){
  const change=!!feedback()
  $('Retry').textContent=change?'Refine & test':'Test again'
  $('Retry').disabled=!valid()
  $('Match').hidden=$('CompareHint').hidden=!result
  $('Match').disabled=!valid()
  $('Approve').hidden=!approved()
  if(result)$('Sample').textContent=approved()?'Style test':'Previous test'
  $('Hint').textContent=!valid()?'Enter up to 600 characters without tags or links.':
    change?'Test the refinement to review it before saving.':
    approved()?'':'Test this prompt before saving it.'
  $('Cost').textContent=change?(result?$('CompareHint').textContent:'Refining sends the reference and your feedback to Sogni. Two requests may use Sparks.'):
    'Each test asks Sogni for one image and may use Sparks.'
 }
 function compare(){
  const swap=showStock&&result
  $('Caption').textContent=swap?'Sample photo':'Your image'
  $('Sample').textContent=result?'Style test':'Sample photo'
  $('Left').replaceChildren(swap?stock:source.image)
  $('Right').replaceChildren(result?.image||stock)
  $('Compare').textContent=swap?'Compare with your image':'Compare with sample photo'
 }
 function show(next,message=''){
  view=next
  const empty=view==='empty',ready=view==='ready',review=view==='review',name=view==='name'
  const loading=view==='loading',working=view==='working',saving=view==='saving'
  error('')
  $('Title').textContent=name||saving?'Save style':review&&result?'How does it look?':'Style from an image'
  $('Close').disabled=saving
  $('Intro').hidden=!empty
  $('Pick').hidden=!empty
  $('Pair').hidden=!(source&&!loading)
  if(!$('Pair').hidden)compare()
  $('Compare').hidden=!review||!result
  $('Edit').hidden=!review
  $('Naming').hidden=!name
  $('Waiting').hidden=!(loading||working||saving)
  $('Progress').textContent=message
  $('Change').hidden=$('Extract').hidden=!ready
  $('Stop').hidden=!working
  $('Retry').hidden=$('Approve').hidden=!review
  $('Back').hidden=$('Save').hidden=!name
  $('Cost').textContent=ready?'Screenwriter receives your image. Qwen Edit tests the style on the sample photo. Both requests may use Sparks.':
   working?'Stopping here cannot cancel charges for requests already sent.':''
  if(review)sync()
  $('Body').scrollTop=0
 }
 async function load(file,alt,signal){
  const url=URL.createObjectURL(file)
  const image=new Image()
  image.src=url
  image.alt=alt
  try{
   await image.decode()
   signal.throwIfAborted()
   return {image,url}
  }catch{
   URL.revokeObjectURL(url)
   throw Error('Cannot open the image. Try a different file.')
  }
 }
 async function select(file){
  if(!dialog.open||!file||job)return
  const type=file.type||({jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'})[file.name.split('.').pop().toLowerCase()]
  if(!['image/jpeg','image/png','image/webp'].includes(type)||!file.size||file.size>32*1024**2)
   return error('Choose a JPEG, PNG or WebP image up to 32 MB.')
  if(!file.type)file=new File([file],file.name,{type})
  const controller=job=new AbortController()
  show('loading','Reading image…')
  try{
   if(!stock.src)stock.src='style-stock.webp'
   await stock.decode().catch(()=>{stock.removeAttribute('src');throw Error('Sample photo unavailable. Reopen the app and try again.')})
   controller.signal.throwIfAborted()
   const preview=await load(file,'Your style reference',controller.signal)
   if(controller!==job){URL.revokeObjectURL(preview.url);return}
   clear()
   source={...preview,file}
   show('ready')
  }catch(e){
   if(controller!==job)return
   show(source?'ready':'empty')
   error(e.message)
  }finally{if(job===controller)job=null}
 }
 async function run(closer=false){
  if(job||!source||!dialog.open)return
  if(locked())return error(wait)
  const first=view==='ready',change=feedback(),rewrite=first||!!change||closer
  const controller=job=new AbortController(),signal=controller.signal
  let notes=edited()
  show('working',rewrite?'1 of 2 · Screenwriter is reading the style…':'Testing on the sample photo…')
  try{
   if(rewrite){
    notes=(await analyze({file:source.file,preview:result?.blob,prior:notes,feedback:change,signal})).trim()
    signal.throwIfAborted()
    if(!notes||notes.length>600)throw Error('Screenwriter returned an unusable style. Try again.')
    $('Progress').textContent='2 of 2 · Testing on the sample photo…'
    // If testing fails, keep the new text so a retry only needs one render.
    $('Notes').value=notes
    $('Feedback').value=''
    $('Adjust').open=false
   }
   if(!valid())throw Error('Review the style prompt before testing.')
   const blob=await test({notes,signal})
   signal.throwIfAborted()
   const preview=await load(blob,'Sample photo with this style',signal)
   if(controller!==job){URL.revokeObjectURL(preview.url);return}
   if(result)URL.revokeObjectURL(result.url)
   result={...preview,notes,blob}
   show('review')
  }catch(e){
   if(controller!==job)return
   show(edited()?'review':'ready')
   error(e.message||'Could not test the style. Check History before retrying.')
  }finally{if(controller===job)job=null}
 }
 async function commit(){
  if(job||!approved()||view!=='name')return
  if(locked())return error(wait)
  const name=$('Name').value.trim()
  if(!name){error('Give your style a name.');$('Name').focus();return}
  const controller=job=new AbortController()
  show('saving','Saving style…')
  try{
   await save({name,notes:result.notes,savePrompt:$('Prompt').checked},result.image)
   if(controller!==job)return
   const both=$('Prompt').checked
   cancel()
   flash(both?'Saved to My styles and My prompts.':'Saved to My styles.')
  }catch(e){
   if(controller!==job)return
   show('name')
   error(e.message||'Could not save this style.')
  }finally{if(controller===job)job=null}
 }
 function zoom(open){
  $('Zoom').hidden=!open
  if(open){
   $('Zoom').append(open.firstElementChild.cloneNode())
   $('Zoom').focus()
  }
  else $('Zoom').replaceChildren()
 }
 dialog.oncancel=e=>{
  e.preventDefault()
  if(!$('Zoom').hidden)zoom()
  else if(view==='name')show('review')
  else if(view!=='saving')cancel()
 }
 dialog.onclose=()=>{if(!dialog.open)cancel()}
 $('Close').onclick=cancel
 $('Pick').onclick=$('Change').onclick=()=>$('File').click()
 $('File').onchange=()=>{const file=$('File').files[0];$('File').value='';select(file)}
 $('Left').onclick=$('Right').onclick=e=>zoom(e.currentTarget)
 $('Zoom').onclick=()=>zoom()
 $('Compare').onclick=()=>{showStock=!showStock;compare()}
 $('Feedback').oninput=$('Notes').oninput=()=>{error('');sync()}
 $('Extract').onclick=$('Retry').onclick=()=>run()
 $('Match').onclick=()=>run(true)
 $('Stop').onclick=()=>{
  job?.abort()
  job=null
  show(edited()?'review':'ready')
 }
 $('Approve').onclick=()=>{if(approved())show('name')}
 $('Back').onclick=()=>show('review')
 $('Save').onclick=commit
 $('Name').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)commit()}
 return {open,cancel}
}
