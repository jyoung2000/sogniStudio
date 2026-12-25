import {remakeEditor} from './remake-editor.js'
import {localRemake} from './remake.mjs'
import {shotPlan} from './engine.mjs'
import {estimateReverse,MAX_EXACT_SECONDS,MAX_EXACT_FRAMES} from './reverse-engine.js'

const types={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4'}
const count=(n,what)=>n+' '+what+(n===1?'':'s')
const clock=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0')
const waitMessage='Wait for the current operation to finish.'

export function setupReverse({run,apply,save,flash,locked,target,generate,frame,saveFrame,teach,connectShot}){
 const dialog=document.createElement('dialog')
 dialog.id='reverseDialog'
 dialog.setAttribute('aria-labelledby','reverseTitle')
 dialog.innerHTML=`
  <div class="spread reverseHead">
   <div><small>DIRECTOR + SCREENWRITER</small><h2 id="reverseTitle">Remake from media</h2></div>
   <button id="reverseClose" aria-label="Close reverse engineer">×</button>
  </div>
  <div id="reverseBody">
   <input id="reverseFile" type="file" accept="image/jpeg,image/png,image/webp,video/mp4" hidden>
   <div id="reverseEmpty">
    <p>Remake an image or scene with visual references, or extract an editable prompt.</p>
    <button id="reversePick">
     <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="3"/><path d="M10 9v6l5-3zM5 7h1M5 17h1M18 7h1M18 17h1"/>
     </svg>
     Choose image or video
     <small>JPEG, PNG, WebP or MP4</small>
    </button>
   </div>
   <div id="reversePreview" hidden>
    <div id="reverseViewer"></div>
    <div class="spread">
     <small id="reverseInfo"></small>
     <button id="reverseReplace" class="link">Change file</button>
    </div>
   </div>
   <div id="reverseSetup" hidden>
    <div class="types" id="remakeModes" role="group" aria-label="How to use this source">
     <button id="reverseExtractMode">Extract prompt</button>
     <button id="reverseRemakeMode">Remake image</button>
    </div>
    <small id="reverseStillHint">For a closer match, use the source as a reference. Qwen Edit can keep the original layout while applying your changes.</small>
    <small id="reverseTarget"></small>
    <small id="reverseWarning" hidden></small>
    <div id="reverseVideo" hidden>
     <div class="types" role="group" aria-label="Video analysis">
      <button id="reverseSample">Sample frames</button>
      <button id="reverseEvery">Every frame</button>
     </div>
     <small id="reverseLimit"></small>
     <div class="dual">
      <label>Start (seconds)<input id="reverseStart" type="number" min="0" step="1" inputmode="numeric"></label>
      <label>Length (seconds)<input id="reverseLength" type="number" min="5" step="1" inputmode="numeric"></label>
     </div>
     <div class="spread"><small id="reverseRange"></small><button id="reverseSeek" class="link">Use playhead</button></div>
    </div>
    <div id="remakeOptions" hidden></div>
    <label for="reverseDirection">Creative direction <small>Optional</small></label>
    <textarea id="reverseDirection" rows="2" maxlength="1000" placeholder="Keep the lighting, change the season to winter…"></textarea>
    <label class="row"><input id="reverseAttach" type="checkbox"> Use source as a reference in Create</label>
    <div id="reverseLocal" hidden>
     <button id="reverseBuild">Build draft locally</button>
     <small>Skip paid analysis. Only generation sends the source and approved references to the model.</small>
    </div>
   </div>
   <div id="reverseWork" hidden>
    <progress aria-label="Analyzing source"></progress>
    <p id="reverseProgress" role="status"></p>
   </div>
   <div id="reverseReview" hidden>
    <div class="spread"><h2>Edit prompt</h2><button id="reverseAdjust" class="link">Adjust & retry</button></div>
    <small id="reverseSummary"></small>
    <div id="reversePalette" hidden aria-label="Sampled colors"></div>
    <details id="reverseDetails">
     <summary>Director’s observations</summary>
     <div class="row" id="reverseScrub" hidden>
      <button id="reversePrevFrame" aria-label="Previous analyzed frame">‹</button>
      <input id="reverseFrame" type="range" min="1" step="1" aria-label="Analyzed frame">
      <button id="reverseNextFrame" aria-label="Next analyzed frame">›</button>
     </div>
     <p id="reverseNotes" tabindex="0"></p>
    </details>
    <div id="reverseFields"></div>
    <div id="reverseLesson" hidden><button class="link" id="reverseLearn">Learn from my edits</button><small id="reverseLearned" role="status"></small></div>
    <p>Save the prompt without the source file, or replace your draft in Create and review it before generating.</p>
   </div>
  </div>
  <div id="reverseFoot" hidden>
   <small id="reverseError" role="alert"></small>
   <small id="reverseCost" role="status"></small>
   <div class="row">
    <button id="reversePrevious" hidden>Last prompt</button>
    <button id="reverseAnalyze" class="primary" hidden>Analyze</button>
    <button id="reverseStop" hidden>Cancel analysis</button>
    <button id="reverseConfirm" class="primary" hidden>Continue</button>
    <button id="reverseSave" hidden>Save prompt</button>
    <button id="reverseApply" class="primary" hidden>Use in Create</button>
   </div>
  </div>`
 document.body.append(dialog)
 const $=suffix=>dialog.querySelector('#reverse'+suffix)
 let source,mode,last,job,confirm,submitting=false
 const editor=remakeEditor({source:()=>source,validate,problem,generate,frame,saveFrame,connectShot})

 function show(view){
  const ready=view==='setup',working=view==='work',review=view==='review'
  $('Empty').hidden=!!source
  $('Preview').hidden=!source
  $('Replace').hidden=working||review
  $('Setup').hidden=!ready
  $('Work').hidden=!working
  $('Review').hidden=!review
  $('Previous').hidden=!ready||!last
  $('Analyze').hidden=!ready
  $('Stop').hidden=!working
  $('Confirm').hidden=true
  $('Apply').hidden=$('Save').hidden=!review
  $('Cost').textContent=$('Error').textContent=''
  $('Foot').hidden=!ready&&!working&&!review
  $('Body').scrollTop=0
  if(ready)validate()
 }
 function problem(message){
  $('Foot').hidden=false
  $('Error').textContent=message
 }
 function clearSource(){
  if(source){
   source.viewer.ontimeupdate=source.viewer.onloadedmetadata=source.viewer.onload=source.viewer.onerror=null
   source.viewer.pause?.()
   source.viewer.removeAttribute('src')
   URL.revokeObjectURL(source.url)
   source=null
  }
  editor.reset()
  $('Learn').onclick=null
  $('Viewer').replaceChildren()
  $('Fields').replaceChildren()
  $('PrevFrame').onclick=$('NextFrame').onclick=$('Frame').oninput=$('Details').ontoggle=null
  for(const id of ['Notes','Info','Summary','Error','Progress','Cost','Target'])$(id).textContent=''
  last=null
 }
 function stop(){
  job?.abort()
  job=null
  confirm?.(false)
  confirm=null
 }
 function cancel(){
  stop()
  clearSource()
  dialog.close()
  $('Direction').value=''
 }
 function select(file){
  const type=file.type||types[file.name.split('.').pop().toLowerCase()]
  if(!Object.values(types).includes(type))return problem('Choose a JPEG, PNG, WebP or MP4 file.')
  if(!file.type)file=new File([file],file.name,{type})
  clearSource()
  const video=type==='video/mp4'
  const viewer=document.createElement(video?'video':'img')
  const url=URL.createObjectURL(file)
  source={viewer,url,file,media:video?'video':'image'}
  $('Viewer').append(viewer)
  $('Info').textContent='Reading file…'
  show('loading')
  viewer.onerror=()=>{
   if(source?.viewer!==viewer)return
   stop()
   clearSource()
   show('empty')
   problem('Unable to preview this file. Try a different image or MP4.')
  }
  function ready(){
   if(source?.viewer!==viewer)return
   $('Video').hidden=!video
   $('StillHint').hidden=video
   $('Attach').checked=video&&viewer.duration>=2
   $('Warning').hidden=!video||viewer.duration>=5
   if(video&&viewer.duration<5)$('Warning').textContent=viewer.duration<2?
    'You can analyze this clip and save the prompt. For the 5-second draft, add a reference of at least 2 seconds in Create.':
    'This short clip will guide a 5-second draft as a reference.'
   $('Info').textContent=(video?clock(Math.ceil(viewer.duration)):(viewer.naturalWidth+' × '+viewer.naturalHeight))+' · '+file.name
   if(video){
    if(!Number.isFinite(viewer.duration)||viewer.duration<1)return viewer.onerror()
    source.length=Math.min(86400,Math.ceil(viewer.duration))
    $('Every').disabled=viewer.videoWidth*viewer.videoHeight>4096*2160
    $('Start').value=0
    $('Length').value=Math.max(5,Math.min(source.length,600))
    $('Start').max=Math.max(0,source.length-5)
   }
   viewer.onloadedmetadata=viewer.onload=viewer.onerror=null
   editor.paint()
   setMode('sample')
   show('setup')
  }
  if(video){
   viewer.controls=true
   viewer.playsInline=true
   viewer.preload='metadata'
   viewer.onloadedmetadata=ready
  }else{
   viewer.alt='Source image'
   viewer.onload=ready
  }
  viewer.src=url
 }
 function setMode(next){
  mode=next
  const exact=mode==='frames',max=exact?MAX_EXACT_SECONDS:600
  for(const [id,active] of [['Sample',!exact],['Every',exact]]){
   $(id).classList.toggle('selected',active)
   $(id).setAttribute('aria-pressed',active)
  }
  $('Limit').textContent=exact?
   'Inspect up to '+max+' seconds and '+MAX_EXACT_FRAMES+' frames. Check the count locally before sending.':
   'Three frames per shot for up to 10 minutes.'+($('Every').disabled?' Every frame requires 4K or lower.':'')
  $('Length').max=max
  if(+$('Length').value>max)$('Length').value=max
 }
 function options(){
  const {file,media}=source,video=media==='video'
  const start=video?$('Start').valueAsNumber:0
  const duration=video?$('Length').valueAsNumber:undefined
  const remake=editor.enabled()
  const model=target(media,remake||$('Attach').checked,remake)
  $('Local').hidden=!remake
  $('StillHint').hidden=video||remake
  const tooShort=video&&source.viewer.duration<2
  $('Attach').disabled=tooShort||!!model.requiresAttach||remake
  if(model.requiresAttach||remake)$('Attach').checked=!tooShort
  $('Target').textContent='Target model · '+model.name+(model.requiresAttach&&!tooShort?' · Reference required':'')
  if(video){
   $('Range').textContent=''
   if(!$('Start').value||!$('Length').value||!$('Start').validity.valid||!$('Length').validity.valid)
    throw Error('Choose a start time in the video and a length of 5–'+$('Length').max+' whole seconds.')
   if(start+duration>Math.max(5,source.length))throw Error('This clip ends after the video. Shorten it or start earlier.')
   $('Range').textContent=clock(start)+' – '+clock(Math.min(start+duration,source.length))+' · '+count(shotPlan(duration).length,'shot')
  }
  return {...editor.settings(),file,mode,start,duration,direction:$('Direction').value.trim(),targetModel:model.id,attach:$('Attach').checked}
 }
 function cost({frames,calls},upper=false){
  const content=source.media==='image'?'your image':count(frames,'frame')
  return 'Sogni receives '+(upper?'up to ':'')+content+' and prompt context. '+(upper?'Up to ':'')+count(calls,'AI call')+' may use Sparks.'
 }
 function validate(){
  $('Analyze').disabled=$('Build').disabled=true
  $('Cost').textContent=$('Error').textContent=''
  try{
   const opts=options()
   const exact=mode==='frames'
   const extras=(opts.board?.length||0)+Number(!!opts.look)
   $('Cost').textContent=cost(estimateReverse({...opts,media:source.media}),exact)+(extras?' Analysis includes '+count(extras,'additional still')+'.':'')
   $('Analyze').textContent=exact?'Count frames':last?'Analyze again':'Analyze'
   $('Analyze').disabled=$('Build').disabled=false
   return opts
  }catch(e){problem(e.message)}
 }
 function observations({notes='',timestamps},opts){
  const {viewer}=source
  $('Details').hidden=!notes
  $('Details').open=false
  $('Notes').textContent=notes
  $('Scrub').hidden=true
  viewer.ontimeupdate=$('Details').ontoggle=null
  const rows=notes.split('\n')
  if(!timestamps?.length||timestamps.length!==rows.length)return
  const slider=$('Frame')
  $('Scrub').hidden=false
  slider.max=rows.length
  function display(i){
   slider.value=i+1
   slider.setAttribute('aria-valuetext','Frame '+(i+1)+' of '+rows.length)
   $('PrevFrame').disabled=i===0
   $('NextFrame').disabled=i===rows.length-1
   $('Notes').textContent=rows[i]
   $('Notes').scrollTop=0
  }
  function seek(i){
   viewer.pause()
   const t=timestamps[i],end=timestamps[i+1]??Math.min(viewer.duration,opts.start+opts.duration)
   // Stay just inside a decoded frame to avoid rounding to its predecessor.
   viewer.currentTime=t+Math.min(.001,Math.max(0,end-t)/2)
   display(i)
  }
  $('PrevFrame').onclick=()=>seek(slider.valueAsNumber-2)
  $('NextFrame').onclick=()=>seek(slider.valueAsNumber)
  slider.oninput=()=>seek(slider.valueAsNumber-1)
  $('Details').ontoggle=()=>{if($('Details').open)seek(slider.valueAsNumber-1)}
  viewer.ontimeupdate=()=>{
   if(!$('Details').open||viewer.paused)return
   const next=timestamps.findIndex(t=>t>viewer.currentTime)
   const i=next<0?rows.length-1:Math.max(0,next-1)
   if(slider.valueAsNumber!==i+1)display(i)
  }
  display(0)
 }
 function render(result,opts){
  if(result.media==='image')result={...result,width:source.viewer.naturalWidth,height:source.viewer.naturalHeight}
  const {shots,identity,duration,frames}=result
  const plan=duration?shotPlan(duration):null
  $('Summary').textContent=(frames?count(frames,'frame')+' analyzed':'Local draft')+' · '+count(shots.length,'prompt')+' · '+target(result.media,opts.attach,opts.remake).name+
   (opts.board?.length?' · '+count(opts.board.length,'edited frame'):'')+(opts.look?' · Style reference':'')
  const palette=$('Palette')
  palette.hidden=!result.palette?.length
  palette.replaceChildren(...(result.palette||[]).map(color=>{
   const sample=document.createElement('span')
   sample.style.backgroundColor=color
   sample.title=color
   sample.setAttribute('aria-label',color)
   sample.setAttribute('role','img')
   return sample
  }))
  observations(result,opts)
  $('Fields').replaceChildren()
  function field(name,value,rows){
   const label=document.createElement('label'),area=document.createElement('textarea')
   label.textContent=name
   area.value=value
   area.rows=rows
   label.append(area)
   $('Fields').append(label)
   return area
  }
  const continuity=identity||plan?field('Continuity notes',identity||'',3):null
  let start=opts.start
  const prompts=shots.map((shot,i)=>{
   if(!plan)return field('Image prompt',shot,6)
   const end=start+plan[i]
   const name='Shot '+(i+1)+' · '+clock(start)+' – '+clock(end)
   start=end
   return field(name,shot,6)
  })
  last={opts,read:()=>({...result,shots:prompts.map(a=>a.value.trim()),identity:continuity?.value.trim()||''})}
  const review=last
  $('Lesson').hidden=!teach
  $('Learned').textContent=''
  $('Fields').oninput=()=>{$('Learned').textContent=''}
  $('Learn').onclick=async()=>{
   const draft=review.read()
   const edits=draft.shots.map((text,i)=>({before:shots[i],text})).filter(e=>e.before!==e.text)
   if(draft.identity!==(identity||''))edits.push({before:identity,text:draft.identity})
   if(!edits.length){$('Learned').textContent='Edit a prompt or continuity note first.';return}
   $('Learn').disabled=true
   try{
    const saved=await teach({model:opts.targetModel,media:result.media,edits})
    if(last===review)$('Learned').textContent=saved
   }catch(e){if(last===review)$('Learned').textContent=e.message}
   finally{$('Learn').disabled=false}
  }
  show('review')
 }
 function build(){
  if(job||locked())return problem(waitMessage)
  const opts=validate()
  if(!opts?.remake)return
  source.viewer.pause?.()
  const {media,viewer}=source
  try{
   const result=localRemake({media,width:viewer.videoWidth||viewer.naturalWidth,height:viewer.videoHeight||viewer.naturalHeight,
    seconds:viewer.duration},opts,media==='video'?shotPlan(opts.duration):[])
   render(result,opts)
  }catch(e){problem(e.message)}
 }
 async function analyze(){
  if(job||locked())return problem(waitMessage)
  const opts=validate()
  if(!opts)return
  source.viewer.pause?.()
  const controller=job=new AbortController()
  show('work')
  $('Progress').textContent='Preparing source…'
  function onProgress(message){
   if(controller===job)$('Progress').textContent=message
  }
  function confirmFrames(estimate){
   if(controller!==job)return false
   $('Cost').textContent=cost(estimate)
   $('Confirm').hidden=false
   onProgress('Frames counted locally. Continue with AI analysis?')
   return new Promise(resolve=>{confirm=resolve})
  }
  try{
   const result=await run({...opts,signal:controller.signal,onProgress,confirmFrames})
   if(job===controller)render(result,opts)
  }catch(e){
   if(job===controller){
    show('setup')
    problem(e.message||'Could not analyze this file. Try again.')
   }
  }finally{
   if(job===controller)job=null
  }
 }
 async function submit(action){
  if(submitting||locked())return problem(waitMessage)
  const result=last.read()
  if(result.shots.some(s=>!s))return problem('Enter text for each prompt.')
  submitting=true
  $('Error').textContent=''
  $('Cost').textContent=action===apply?'Preparing your draft…':'Opening the prompt library…'
  for(const id of ['Apply','Save','Adjust','Close'])$(id).disabled=true
  try{
   if(await action(result,last.opts)!==false)cancel()
   else if(dialog.open)problem('Your draft was unchanged. Review the prompt or try again.')
  }catch(e){problem(e.message||'Could not use this prompt.')}
  finally{
   $('Cost').textContent=''
   submitting=false
   for(const id of ['Apply','Save','Adjust','Close'])$(id).disabled=false
  }
 }
 dialog.onclose=()=>{if(!dialog.open&&source)cancel()}
 dialog.oncancel=e=>{e.preventDefault();if(!submitting)cancel()}
 dialog.onclick=e=>{
  if(e.target!==dialog||submitting)return
  const r=dialog.getBoundingClientRect()
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)cancel()
 }
 $('Close').onclick=cancel
 $('Pick').onclick=$('Replace').onclick=()=>$('File').click()
 $('File').onchange=()=>{
  const file=$('File').files[0]
  $('File').value=''
  if(dialog.open&&file)select(file)
 }
 $('Sample').onclick=()=>{setMode('sample');validate()}
 $('Every').onclick=()=>{setMode('frames');validate()}
 $('Seek').onclick=()=>{
  const start=Math.max(0,Math.min(Math.floor(source.viewer.currentTime),source.length-5))
  $('Start').value=start
  $('Length').value=Math.max(5,Math.min(+$('Length').value,source.length-start))
  $('Start').oninput()
 }
 $('Start').oninput=$('Length').oninput=()=>{
  const time=$('Start').valueAsNumber
  if(Number.isFinite(time)&&document.getElementById('guideTime').valueAsNumber<time)document.getElementById('guideTime').value=time
  editor.paint()
  validate()
 }
 $('Attach').onchange=validate
 $('Build').onclick=build
 $('Analyze').onclick=analyze
 $('Confirm').onclick=()=>{
  $('Confirm').hidden=true
  $('Cost').textContent=''
  confirm?.(true)
  confirm=null
 }
 $('Stop').onclick=()=>{stop();show('setup')}
 $('Previous').onclick=()=>show('review')
 $('Adjust').onclick=()=>show('setup')
 $('Apply').onclick=()=>submit(apply)
 $('Save').onclick=()=>submit(save)
 function open(file){
  if(locked()||submitting)return flash(waitMessage)
  if(dialog.open)return
  show('empty')
  dialog.showModal()
  if(file instanceof File)select(file)
  else $('Pick').focus()
 }
 return {open,cancel}
}
