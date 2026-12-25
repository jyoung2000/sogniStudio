import {setupTeaching} from './teach.js'
import bundledModels from './web/models.json'
import tools from './web/tools.json'
import {studioLayout} from './studio-layout.js'
import {setupAssets} from './asset-library.js'
import {accessControls} from './access-ui.js'
import {highlightReferences} from './prompt-references.js'
import {filterOff,setFilterOff,filterKey,editableFilter} from './content-filter.mjs'
import {setupFeedPlayback} from './feed-playback.js'
import {setupLiveTest} from './live-test.js'
import {setupWriter,addReview} from './studio-writer.js'
import {roles,newImageRole,imageRole,videoRole,audioRole} from './h3.mjs'
import {videoTile,imageTile,releaseTile,shotList,releaseShots} from './queue-preview.js'
import {setupCreateReset} from './create-reset.js'
import {setupVideoControls} from './video-controls.js'
import {timedStep,videoSeconds} from './history-seconds.mjs'
import {indexInputs,findCopies,restoreShotFiles,remoteCopies,clearCopies,sameInput} from './reference-recovery.js'
import {cloudModelKey,cloudOptions} from './cloud-models.mjs'
import {setupCloudInputs,startingArgs,validateCloud,selectCloudModel} from './cloud-inputs.js'
import {setupImageSize,syncImageSize} from './image-size.js'
import {spendingProtection} from './spending.js'
import {setupWorkflowIcons} from './workflow-icons.js'
import {imageReferenceSpec,bindImageReferences} from './image-references.mjs'
import {referenceImageModel} from './image-flow.mjs'
let protection,cloudInputs,videoControls,initialized=false
import {coverage,hostedCoverage,badgeText} from './coverage.mjs'
import {bikePreviews} from './bike-previews.js'
import {setupStyleCapture} from './style-capture.js'
import {analyzeStyle} from './style-vision.js'
import {createStyleTest} from './style-test.mjs'
import {saveCapturedStyle} from './saved-store.js'
import {setupLearning} from './learning.js'
import {generationLinks,details} from './generation-links.js'
import {setupReverse} from './reverse-ui.js'
import {reverseEngineer} from './reverse-engine.js'
import {snapshots,recipeRows,reconcile} from './history-recipes.js'
import {mediaKind,jobKind,showMedia,renderIndex,restricted} from './history-media.js'
import {originalFiles,readOriginal,recentRecords,splitReferences,workflowPlan,workflowTarget,workflowText} from './history-draft.js'
import {privateInputs,referenceProjects,attachHosted} from './archived-inputs.js'
import {getArchivedResult} from './archived-result.js'
import {importProject,importFile,listedPrompt} from './history-import.js'
import {createSheet} from './character-sheet.mjs'
import {inspectButton,personaImages,previewPersona} from './persona-preview.js'
import {setupPairing} from './pairing.js'
import {setupUpdates} from './updates.js'
import {setupWorkspace as setupDeviceWorkspace} from './workspace-sync.js'
import {setupHandoff} from './docker-handoff.js'
import {phoneBackups,historyExchange} from './workspace-history.js'
import {savedLibrary} from './saved.js'
import {setupBackup} from './media-backup.js'
import {projectIndex} from './local-data.js'
import {setupAccount} from './account.js'
import {cutReference} from './sourcecuts.js'
import {setupResearch} from './research.js'
import {timeline} from './continuity.mjs'
import {joinInspector,scriptChecks} from './review-joins.mjs'
import {setupLocalJoin} from './local-join.js'
import {render,sequenceRequest,workflowClient,extension,shotPlan,sequencePlan,sourceWindow,isControl,isTextSequence} from './engine.mjs'
import {modelBrowser,isSequence,isEdit,flow} from './catalog.js'
import {connected,bounded,pulseQueue,retryRead} from './engine.mjs'
import {selection,recoverSelection,pendingJob,canCancel,markCanceled,batchResult,QueueRun} from './queue-recovery.mjs'
import {readMetadata} from './history-metadata.js'
import {writeShots,enhancePersona} from './screenwriter.js'
import {initPersonas} from './personas.js'
import {styleControls} from './styles.js'
import {observeRequests,shotRequest} from './transport.js'
import {setupShotEdit} from './ltx-shot.mjs'
import {logEvent,logQueue,logError,setupDiagnostics} from './diagnostics.js'
import {setupWorkspace} from './writer-workspace.js'
import {SogniClient} from '@sogni-ai/sogni-client'
const $=id=>document.getElementById(id), status=t=>$('msg').textContent=t
const imageMode=()=>$('mode').value==='single'&&$('kind').value==='image'
const currentImageSpec=()=>imageMode()&&imageReferenceSpec($('pick').value)
const sequence=()=>$('mode').value==='sequence'
const plan=()=>sequence()?shotPlan(+$('length').value):[+$('seconds').value||0]
const count=()=>plan().length
const fmt=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
let current=0,customDuration=false,library,catalogUI,account,backup,saved,pairing
const attached=[]
const bikes=bikePreviews(testCapture)
const visual=styleControls(selection=>{
 $('saveStyle').disabled=!selection
 $('activeStyleTitle').textContent=selection?.customName||'Visual style'
},bikes)
for(let i=0;i<40;i++)$('shots').insertAdjacentHTML('beforeend','<div hidden><label for=s'+i+'></label><textarea rows=3 id=s'+i+' placeholder="'+(i?'Continue the previous action or use Screenwriter':'Describe the scene. Type @ to add a reference…')+'"></textarea></div>')
// The first textarea edits the master brief or shot one. Keep the inactive
// draft separate. Only the selected mode contributes to a queue snapshot.
let promptMode='whole',otherDraft
const whole=()=>sequence()&&promptMode==='whole'
const textVideo=()=>sequence()&&isTextSequence($('model').value)
const continuous=()=>sequence()&&count()>1&&$('continuous').checked
function takeMode(){
 $('takeOption').hidden=!sequence()||count()===1
 $('takeMode').textContent=continuous()?(textVideo()?'Text first, then image to video from the last frame':control()?'Follow source motion':'Carry motion and the last frame'):''
 $('pin').parentElement.hidden=control()||textVideo()||continuous()
}
$('continuous').onchange=()=>{
 if(continuous()&&!textVideo()&&!control())$('pin').checked=true
 takeMode()
}
const longModel=id=>isSequence(id)||isTextSequence(id)
function restoreMode(value){
 promptMode=value==='whole'?'whole':'shots'
 otherDraft=undefined
}
function hasDraftText(){
 return fields.some(f=>f.value.trim())||otherDraft?.some(s=>s.trim())
}
function switchPromptMode(next){
 if(!sequence()||next===promptMode||busy)return
 const outgoing=fields.slice(1).map(f=>f.value)
 const incoming=otherDraft||[outgoing[0]]
 fields.slice(1).forEach((f,i)=>f.value=incoming[i]||'')
 otherDraft=outgoing
 promptMode=next
 previous=null;$('undo').disabled=true;$('writerStatus').textContent=''
 showShot(0)
}
$('wholePrompt').onclick=()=>switchPromptMode('whole')
$('perShot').onclick=()=>switchPromptMode('shots')
const writerWorkspace=setupWorkspace({flash,use:({shots,lengths,media})=>{
 if(busy)return
 if(media!==(sequence()?'video':$('kind').value)||$('mode').value==='workflow')return flash('Choose a matching '+media+' model first.')
 if(lengths.length&&lengths.join()!==plan().join())return flash('Set the duration to '+lengths.reduce((a,b)=>a+b,0)+'s first.')
 if(hasDraftText()&&!confirm('Replace the current prompt with these Screenwriter prompts?'))return
 previous={mode:promptMode,other:otherDraft,values:fields.slice(1).map(f=>f.value),current}
 links.rewritten(texts(),shots)
 if(sequence())restoreMode(shots.length>1?'shots':'whole')
 fields.slice(1).forEach((field,i)=>field.value=shots[i]||'')
 showShot(0)
 $('undo').disabled=false
 $('writerStatus').textContent='Prompts restored. Check references before generating.'
 $('composer').scrollIntoView({block:'center'})
}})
const writerAccess={lock,key,active:k=>account.value()===k,refresh:k=>account.generation(k)}
const studioWriter=setupWriter({...writerAccess,enabled:()=>sequence()&&!control()&&!textVideo(),plan,generate:generateSheet,frame,
 context:()=>{
  const refs=referenceDraft()
  const cast=prepareCast(texts(),$('identity').value.trim(),refs)
  return {...cast,refs,research:research.selected(),continuous:continuous(),pin:(continuous()||$('pin').checked),model:$('model').value,look:visual.snapshot()?.direction}
 }})
function paintPromptMode(){
 studioWriter.sync()
 const single=whole()
 $('promptMode').hidden=!sequence()
 $('h3Help').hidden=!sequence()
 $('h3Tip').textContent=control()?'Describe the new look. The source sets the motion and framing.':
 single&&count()>1?'Improve prompt plans one beat per clip in this box. Keep the Beat numbers in order.':
 'Set the opening frame, movement and end pose. For speech, try (S1) whispers [English] "Wait." Use separate Sound: and Score: lines.'
 $('wholePrompt').setAttribute('aria-pressed',String(single))
 $('perShot').setAttribute('aria-pressed',String(!single))
 $('shotHeader').hidden=!sequence()||single
 $('writerTask').hidden=single||!sequence()
 $('ai').textContent=single||!sequence()?'Improve prompt':'Improve shots'
 $('expandShots').hidden=!single||count()===1
 $('expandShots').textContent='Write '+count()+' shot prompts'
 $('s0').placeholder=single?'Describe your video from start to finish…':sequence()?'Describe the opening shot…':$('kind').value==='image'?'Describe the image you have in mind…':'Describe the result…'
 $('shots').classList.toggle('showTimes',sequence()&&!single)
 videoControls?.sync()
}

function showShot(i){
 takeMode()
 paintPromptMode()
 const durations=plan()
 current=whole()||i>=durations.length?0:i
 const start=durations.slice(0,current).reduce((a,b)=>a+b,0)
 $('shotTitle').textContent=sequence()?'Shot '+(current+1)+' of '+durations.length:'Prompt'
 Array.from($('shots').children).forEach((e,k)=>e.hidden=k!==current)
 $('s'+current).labels[0].textContent=whole()?'Video prompt for '+fmt(+$('length').value):sequence()?fmt(start)+' – '+fmt(start+durations[current])+' · '+durations[current]+' seconds':'Describe the result'
 active=$('s'+current)
 menu.replaceChildren()
 $('shotTabs').replaceChildren()
 $('fill').hidden=durations.length<2
 if(durations.length<2&&$('style').selectedIndex===1)$('style').selectedIndex=0
 $('style').options[1].disabled=durations.length<2
 if(!whole()&&durations.length>1){
  let at=0
  durations.forEach((dur,k)=>{
   const b=button((k+1)+' · '+fmt(at),()=>showShot(k),current===k?'selected':'')
   b.classList.toggle('written',!!$('s'+k).value.trim())
   b.setAttribute('aria-pressed',k===current);$('shotTabs').append(b);at+=dur
  })
  const sel=$('shotTabs').children[current]
  $('shotTabs').scrollLeft=sel.offsetLeft-$('shotTabs').offsetLeft-70
 }
}
function timing(){
 const seconds=+$('length').value,p=shotPlan(seconds)
 $('minutes').value=Math.floor(seconds/60);$('sec').value=seconds%60
 $('clock').textContent=fmt(seconds)+' ⌄'
 $('ruler').replaceChildren(...p.map(n=>{const e=node('i');e.style.flex=n;return e}))
 $('timingSummary').textContent=p.length+(p.length===1?' shot · ':' shots · ')+[...new Set(p)].map(s=>p.filter(n=>n===s).length+' × '+s+'s').join(' + ')
 for(const b of document.querySelectorAll('[data-secs]'))b.classList.toggle('selected',!customDuration&&+b.dataset.secs===seconds)
 $('custom').classList.toggle('selected',customDuration)
 $('durationEditor').hidden=true;showShot(current);headline()
}
function editTime(){
 const minutes=$('minutes').valueAsNumber,seconds=$('sec').valueAsNumber,t=minutes*60+seconds
 const valid=Number.isInteger(minutes)&&minutes>=0&&Number.isInteger(seconds)&&seconds>=0&&seconds<=59&&t>=5&&t<=600
 $('applyTime').disabled=!valid
 $('timeHint').textContent=valid?fmt(t)+' · '+shotPlan(t).join('s + ')+'s':'Choose 0:05 to 10:00. Seconds must be 0–59.'
 return valid?t:0
}
function setTime(t,custom){
 if(!t)return
 previous=null;$('undo').disabled=true
 if($('shotSeeds').value.trim())$('shotSeeds').value=$('shotSeeds').value.split(',').slice(0,shotPlan(t).length).join(',')
 customDuration=custom;$('length').value=t;timing()
}
$('clock').onclick=$('custom').onclick=()=>{
 $('minutes').value=Math.floor(+$('length').value/60);$('sec').value=+$('length').value%60
 $('durationEditor').hidden=false;editTime();$('minutes').focus()
}
$('minutes').oninput=$('sec').oninput=editTime
$('applyTime').onclick=()=>setTime(editTime(),true)
$('cancelTime').onclick=()=>$('durationEditor').hidden=true
for(const b of document.querySelectorAll('[data-secs]'))b.onclick=()=>setTime(+b.dataset.secs,false)
$('copies').oninput=headline
$('clear').onclick=async()=>{
 if(!busy&&confirm('Clear the current draft and forget the key? Queue items, personas and history stay on this device.')&&await account.forget())location.reload()
}
function watch(blob,lengths){
 const old=$('preview').querySelector('video');if(old)URL.revokeObjectURL(old.src)
 const v=document.createElement('video');v.controls=true;v.playsInline=true;v.src=URL.createObjectURL(blob);$('preview').replaceChildren(v)
 joinInspector($('preview'),v,lengths)
}
let saving=false
async function save(blob,name,copy=false){
 while(saving)await new Promise(r=>setTimeout(r,100))
 if(!window.Takechain){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);return}
 try{
 saving=true
 if(copy&&Takechain.startCopy)Takechain.startCopy(name)
 else Takechain.start(name)
 for(let i=0;i<blob.size;i+=196608){
 const r=new FileReader();await new Promise((resolve,reject)=>{r.onload=resolve;r.onerror=reject;r.readAsDataURL(blob.slice(i,i+196608))})
 Takechain.write(r.result.split(',')[1])
 }
 Takechain.finish();status(name.endsWith('.jpg')?'Saved to Pictures/Takechain':'Saved to Movies/Takechain');return true
 }catch{status('Save failed. Check free space.')}finally{saving=false}
}
function show(blob,name,box,lengths){
 const row=document.createElement('div');row.className='row'
 for(const [title,action] of [['Play '+name,()=>watch(blob,lengths)],['Save MP4',()=>save(blob,name+'.mp4')]]){
 const b=document.createElement('button');b.textContent=title;b.onclick=action;row.append(b)
 }
 $(box).append(row);watch(blob,lengths)
}
async function frame(blob,seconds,closing=false){
 // Video elements may stop decoding when the Android task is hidden.
 if(closing){
  const worker=new Worker('render.js')
  try{
   return await bounded(new Promise((ok,no)=>{
    worker.onerror=()=>no(Error('Closing frame encoder unavailable.'))
    worker.onmessage=({data})=>data.error?no(Error(data.error)):ok(data.frame)
    worker.postMessage({lastFrame:blob,seconds})
   }),90000,'Closing frame extraction timed out.')
  }finally{worker.terminate()}
 }
 return new Promise((resolve,reject)=>{
 const v=document.createElement('video'),src=URL.createObjectURL(blob)
 v.muted=true;v.playsInline=true
 v.onloadedmetadata=()=>v.currentTime=Math.max(0,Math.min(v.duration-.001,seconds))
 v.onerror=()=>{URL.revokeObjectURL(src);reject(Error('Could not read previous video'))}
 v.onseeked=()=>{const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);URL.revokeObjectURL(src);c.toBlob(x=>x?resolve(x):reject(Error('Frame failed')),'image/jpeg',.97)}
 v.src=src
 })
}
async function join(files,durations,{signal,smooth=true,offsets,continuous=false,local=false,report=status}={}){
 if(!files.length||files.length>40)throw Error('Choose 1–40 clips.')
 if(!local)for(const [i,file] of files.entries()){
 signal?.throwIfAborted()
 if(mobile&&Takechain.beginQueue){
  const {movieSeconds}=await readMetadata(file)
  if(!(movieSeconds>=durations[i]-.08&&movieSeconds<17))throw Error('A clip is too short or too long for its target duration.')
  continue
 }
 await new Promise((ok,no)=>{
 const v=document.createElement('video');v.preload='metadata';v.onloadedmetadata=()=>{URL.revokeObjectURL(v.src);if(v.duration>=durations[i]-.08&&v.duration<17)ok();else no(Error('A clip is too short or too long for its target duration.'))};v.onerror=()=>no(Error('Unsupported video'));v.src=URL.createObjectURL(file)
 })
 }
 signal?.throwIfAborted()
 report('Loading local encoder…')
 const w=new Worker('render.js')
 let stop
 try{
 const blob=await new Promise((ok,no)=>{
 stop=()=>no(signal.reason)
 signal?.addEventListener('abort',stop,{once:true})
 w.onerror=e=>no(Error(e.message||'Encoder unavailable'))
 w.onmessage=({data:d})=>d.error?no(Error(d.error)):d.status?report(d.status):ok(new Blob([d.data],{type:'video/mp4'}))
 w.postMessage({files,durations,smooth,offsets,continuous,local})
 })
 return blob
 }finally{signal?.removeEventListener('abort',stop);w.terminate()}
}
let layout
const assets=[],jobs=[],fields=[$('identity'),...document.querySelectorAll('#shots textarea')]
for(const field of [...fields,$('brief'),$('writerNotes')])highlightReferences(field)
let active=fields[1],busy=false,previous=null,paused=false,seq=0
const button=(name,fn,cls='mini')=>{const b=document.createElement('button');b.textContent=name;b.onclick=fn;b.className=cls;return b}
const node=(tag,txt='',cls='')=>{const e=document.createElement(tag);e.textContent=txt;e.className=cls;return e}
function insert(a,focus=true){
 if(!$('styleEditor').hidden)visual.prompt()
 if(active.closest('#shots > [hidden]'))active=fields[current+1]
 const t=active,end=t.selectionEnd,pre=t.value.slice(0,t.selectionStart)
 const start=pre.search(/@[a-z0-9_-]*$/i)
 t.setRangeText((start<0&&pre&&!/\s$/.test(pre)?' ':'')+a.tag+' ',start<0?t.selectionStart:start,end,'end')
 if(focus)t.focus()
 suggest()
}
const menu=node('div','','mentionMenu')
menu.id='mentionMenu'
menu.setAttribute('role','group')
menu.setAttribute('aria-label','Add a reference')
let highlight=0,mentionUpload=null
function closeMenu(){menu.replaceChildren();highlight=0}
function markOption(n){
 const items=menu.querySelectorAll('button')
 if(!items.length)return
 highlight=(n+items.length)%items.length
 items.forEach((b,i)=>b.classList.toggle('highlighted',i===highlight))
 items[highlight].scrollIntoView({block:'nearest'})
}
function suggest(){
 if(active.closest('#shots > [hidden]'))active=fields[current+1]
 const match=active.value.slice(0,active.selectionStart).match(/@[a-z0-9_-]*$/i)
 closeMenu()
 if(!match||active.selectionStart!==active.selectionEnd)return
 active.parentElement.after(menu)
 const prefix=match[0].slice(1).toLowerCase()
 for(const p of profiles().filter(p=>[p.handle,p.name,...String(p.aliases||'').split(',')].some(x=>x?.trim().toLowerCase().replace(/^@/,'').startsWith(prefix))))
  menu.append(button(personaTag(p)+' · '+p.name,()=>{if(attach(p))insert({tag:personaTag(p)})},'tag'))
 for(const a of assets.filter(x=>[x.tag.slice(1),x.role,x.file?.name].some(name=>name?.toLowerCase().startsWith(prefix))))
  menu.append(button(a.tag+' · '+a.role,()=>insert(a),'tag'))
 if(!menu.children.length)menu.append(node('small',prefix?'No matching references':'Add a reference to your prompt'))
 for(const [id,name] of [['refs','Image'],['videos','Video'],['audio','Audio']]){
  if(id!=='refs'&&imageMode())continue
  menu.append(button('+ '+name,()=>{
   mentionUpload={id,field:active,text:active.value,caret:active.selectionStart}
   $(id).click()
  },'mentionAdd'))
 }
 requestAnimationFrame(()=>{if(menu.children.length&&active===document.activeElement)markOption(0)})
}
menu.onmousedown=e=>e.preventDefault()
document.addEventListener('pointerdown',e=>{
 if(!menu.contains(e.target)&&e.target!==active&&e.target!==$('mention'))closeMenu()
})
for(const f of fields){
 f.setAttribute('aria-controls','mentionMenu')
 f.onfocus=f.oninput=f.onclick=f.oncompositionend=()=>{active=f;suggest()
 if(f!==fields[0])$('shotTabs').children[current]?.classList.toggle('written',!!f.value.trim())
 }
 f.onkeydown=e=>{
  if(e.isComposing||!menu.children.length)return
  if(e.key==='Escape')return closeMenu()
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();markOption(highlight+(e.key==='ArrowDown'?1:-1))}
  if(e.key==='Enter'&&!e.shiftKey){
   const item=menu.querySelectorAll('button')[highlight]
   if(item?.classList.contains('tag')){e.preventDefault();item.click()}
  }
 }
 f.onkeyup=e=>{if(['ArrowRight','ArrowLeft','End','Home'].includes(e.key))suggest()}
}
const control=()=>sequence()&&isControl($('model').value)
const guideSettings=()=>control()?{name:$('guide').value,strength:+$('guideStrength').value,preserveAudio:$('keepAudio').checked}:undefined
function sourceAsset(){
 return sequence()?assets.find(a=>a.kind==='video'&&(a.timeline||a.seconds>15.0001||control())):null
}
function sourceDisplay(){
 const a=sourceAsset()
 $('controlGuide').hidden=!control()
 takeMode()
 $('videos').parentElement.hidden=imageMode()
 $('audio').parentElement.hidden=control()||imageMode()
 $('refs').parentElement.parentElement.classList.toggle('imageUpload',imageMode())
 $('audio').parentElement.parentElement.classList.toggle('controlUpload',control())
 $('sourceRange').hidden=!a
 if(!a)return
 const start=a.start??0,length=+$('length').value
 const until=Math.min(86400,Math.ceil(a.seconds-.0001))
 const valid=Number.isInteger(start)&&start>=0&&start+length<=until
 $('sourceStart').max=Math.max(0,until-5)
 if(document.activeElement!==$('sourceStart'))$('sourceStart').value=start
 $('cutCount').textContent=(plan().length*(+$('copies').value||1))+' renders'
 $('cutSummary').textContent=valid?fmt(start)+' – '+fmt(start+length)+' of '+fmt(until)+' · '+plan().length+' shots per copy':'Shorten the duration or choose an earlier start.'
 $('cutSummary').classList.toggle('warning',!valid)
}
function setSourceLength(){
 const source=sourceAsset()
 if(!source)return
 const n=Math.min(600,Math.min(86400,Math.ceil(source.seconds-.0001))-(source.start??0))
 if(!Number.isInteger(n)||n<5||source.start<0)return flash('Choose a whole-second start with at least 5 seconds left.')
 current=0;setTime(n,![15,30,60,120].includes(n))
}
$('sourceStart').oninput=()=>{
 const a=sourceAsset()
 if(a){a.start=$('sourceStart').valueAsNumber;sourceDisplay()}
}
$('fitSource').onclick=setSourceLength
// Chunked copies detach Android content-provider files before requesting a
// persistent IndexedDB job. Avoid a single multi-gigabyte ArrayBuffer.
async function keepFile(file){
 if(!mobile)return file
 const pieces=[]
 for(let offset=0;offset<file.size;offset+=4*1024**2)
  pieces.push(new Blob([await file.slice(offset,offset+4*1024**2).arrayBuffer()]))
 return new File(pieces,file.name,{type:file.type})
}
function referenceDraft(){
 const source=sourceAsset()
 return assets.map(a=>({...a,timeline:a===source,start:a===source?(a.start??0):undefined}))
}

function missingNotice(){
 return missingInputs.length?' Reattach '+missingInputs.map(x=>x.tag+' '+(x.name||x.kind)).join(', ')+' below.':''
}
function showMissingInputs(){
 const box=$('missingInputs')
 box.replaceChildren()
 for(const ref of missingInputs){
  const label=node('label','Reattach '+ref.tag+' · '+(ref.name||ref.kind))
  const pick=node('input')
  pick.type='file'
  pick.accept=ref.kind==='video'?'video/mp4':ref.kind==='audio'?'audio/*':'image/png,image/jpeg,image/webp'
  pick.onchange=()=>lock(async()=>{
   const file=pick.files[0]
   if(!file)return
   if(!file.type.startsWith(ref.kind+'/'))throw Error('Choose the matching '+ref.kind+' file.')
   const stored=await keepFile(file),url=URL.createObjectURL(stored)
   try{
    const a={...ref,file:stored,name:stored.name,url,role:ref.role||({image:newImageRole(assets),video:'Motion',audio:'Audio'})[ref.kind]}
    if(ref.kind==='video')a.seconds=await duration(url)
    const n=Number(ref.tag.match(/\d+$/)[0])
    const at=assets.findIndex(x=>x.kind===a.kind&&Number(x.tag.match(/\d+$/)[0])>n)
    assets.splice(at<0?assets.length:at,0,a)
    missingInputs=missingInputs.filter(x=>x!==ref)
    if($('reattachNotice'))$('reattachNotice').textContent=missingNotice()
    flash('Restored '+ref.tag+'.')
    renderAssets()
   }catch(e){URL.revokeObjectURL(url);throw e}
  })
  label.append(pick)
  box.append(label)
 }
}
$('closePurpose').onclick=()=>$('referencePurpose').close()
$('referencePurpose').onclose=renderAssets
$('editRoles').onclick=()=>{
 const panel=$('purposeOptions')
 panel.replaceChildren()
 for(const asset of assets){
  const head=node('div','','elementHeading')
  if(asset.kind==='image'){
   const img=node('img')
   img.alt='';img.src=asset.url;head.append(img)
  }
  head.append(node('strong',asset.tag))
  const hint=node('p','','elementHint')
  const explain=()=>hint.textContent=asset.kind==='image'?imageRole(asset.role)[1]:
    asset.kind==='video'?videoRole(asset):audioRole(asset.role)
  explain()
  const group=node('div','','roleChoices')
  group.setAttribute('role','group')
  group.setAttribute('aria-label',asset.tag)
  for(const role of roles[asset.kind]){
   const choice=button(role,()=>{
    asset.role=role;explain()
    for(const item of group.children)item.setAttribute('aria-pressed',String(item===choice))
    suggest()
   })
   choice.setAttribute('aria-pressed',String(role===asset.role))
   group.append(choice)
  }
  panel.append(head,group,hint)
 }
 $('referencePurpose').showModal()
}
function renderAssets(){
 layout?.preview()
 showMissingInputs()
 sourceDisplay()
 $('refCount').textContent=assets.length?String(assets.length):''
 $('assets').replaceChildren()
 $('editRoles').hidden=!assets.length||!(sequence()&&!control()||currentImageSpec()?.field==='contextImages')
 $('elementMap').hidden=$('editRoles').hidden
 $('elementMap').textContent=assets.map(a=>a.tag+' · '+a.role).join('   /   ')
 for(const a of assets){
 const el=node('div','','asset'),thumb=node(a.kind==='image'?'img':a.kind)
 el.dataset.kind=a.kind
 thumb.src=a.url
 if(a.kind==='image')thumb.alt='Reference '+a.tag
 else{
  thumb.controls=true;thumb.preload='metadata';thumb.playsInline=true
  thumb.setAttribute('aria-label','Preview '+a.tag)
 }
 const tag=button(a.tag,()=>insert(a),'tag')
 tag.title='Insert '+a.tag+' into the prompt'
 const remove=button('×',()=>{assets.splice(assets.indexOf(a),1);URL.revokeObjectURL(a.url);renderAssets()})
 remove.ariaLabel='Remove '+a.tag
 el.append(thumb,tag,remove);$('assets').append(el)
 }
 suggest()
}
let ids={image:0,video:0,audio:0}
function duration(url){
 return new Promise((ok,no)=>{
 const v=document.createElement('video');v.preload='metadata';v.onloadedmetadata=()=>ok(v.duration);v.onerror=()=>no(Error('Cannot read this MP4.'));v.src=url
 })
}
function note(s){$('note').textContent=s}
function safe(e){return String(e.message||e).replaceAll(account?.value()||'\0','[hidden]').slice(0,250)}
async function lock(fn){
 if(busy)return
 busy=true
 const controls=[...document.querySelectorAll('input,textarea,select,button')].filter(el=>
  !el.matches('#stopJoin,#browseModel,#workflow,#models :not(#refresh),#accessPanel #stopRemote,#diagnostics *,#writerNav button,#writerTrack button,#pause,#cancelBatch,.queueThumb,.fullMovie,#queuePlayer button,#directLink,#output button,nav button,#history button,#account,#closeKey,#testKey,#backupPanel button,#backupGallery button,#reverseDialog *,#styleCaptureDialog *,#learningSettings *,.learningRating *'))
 const disabled=controls.filter(el=>el.disabled);controls.forEach(el=>el.disabled=true)
 try{await fn()}catch(e){logError(e);note(safe(e));status('Stopped · '+safe(e));flash(safe(e))}
 finally{busy=false;controls.forEach(el=>el.disabled=false);disabled.forEach(el=>el.disabled=true);$('undo').disabled=!previous;account.controls();draw()}
}
for(const [id,kind,limit] of [['refs','image',9],['videos','video',3],['audio','audio',3]]){
 $(id).oncancel=()=>{mentionUpload=null}
 $(id).onchange=()=>lock(async()=>{
 const pending=mentionUpload;mentionUpload=null
 const list=[...$(id).files];$(id).value=''
 await addReferences(id,kind,limit,list,pending)
 })
}
const research=setupResearch({$,button,node,lock,defaultRole:()=>newImageRole(assets),
 addImage:async(file,role)=>(await addReferences('refs','image',9,[file],null,role))[0]})
async function addReferences(id,kind,limit,list,pending,role,reuse=false){
 const added=[]
 try{
 const max=kind==='image'&&imageMode()?(currentImageSpec()?.max||16):limit
 if(assets.filter(a=>a.kind===kind).length+list.length>max)throw Error('Maximum '+max+' '+kind+' files.')
 let sum=assets.filter(a=>a.kind==='video').reduce((n,a)=>n+(a.seconds||0),0)
 for(const file of list){
 if(!(kind==='audio'?file.type.startsWith('audio/'):kind==='video'?file.type==='video/mp4':['image/jpeg','image/png','image/webp'].includes(file.type)))throw Error('Choose JPEG, PNG, WebP or MP4.')
 if(kind==='video'&&file.size>=(mobile?2:4)*1024**3)throw Error('Choose a source MP4 under '+(mobile?2:4)+' GiB.')
 if(mobile&&file.size>64*1024**2)$('assetmsg').textContent='Copying media into the app…'
 const stored=await keepFile(file)
 const a={file:stored,kind,url:URL.createObjectURL(stored),role:kind==='audio'?'Audio':kind==='video'?'Motion':role||newImageRole([...assets,...added])}
 added.push(a)
 if(kind==='video'){
 a.seconds=await duration(a.url);sum+=a.seconds
 if(!Number.isFinite(sum)||a.seconds<=0)throw Error('The MP4 has no readable duration.')
 if(sequence()){
  const single=list.length===1&&!assets.some(v=>v.kind==='video')
  if((control()||sum>15.0001)&&!single)throw Error('Use one source MP4 or up to three short references totaling 15 seconds.')
  if(a.seconds<(control()?5:2))throw Error(control()?'Use a video at least 5 seconds long.':'References must be at least 2 seconds.')
  if(a.seconds>15.0001||control()){a.start=0;a.role='Character and action'}
 }
 }
 }
 }catch(e){added.forEach(a=>URL.revokeObjectURL(a.url));$('assetmsg').textContent=safe(e);throw e}
 $('assetmsg').textContent=''
 if(added.length&&textVideo())switchToReference()
 if(added.length&&imageMode()&&!currentImageSpec()&&kind==='image'){
  const count=added.length+assets.filter(a=>a.kind==='image').length
  const target=catalogUI.reference(id=>imageReferenceSpec(id)?.max>=count&&coverage(catalog.find(m=>m.id===id))==='included')
  if(target){choose(target);flash('Switched to '+target.name+' for reference photos.')}
 }
 for(const a of added){a.tag='@'+kind+(++ids[kind]);assets.push(a)}
 if(kind==='video'&&sourceAsset()){
  setSourceLength()
  if(control()&&!$('s0').value.trim())$('s0').value='Recreate the source scene, matching its subject, motion, camera path and timing. Keep the same look across shots.'
  showShot(current)
 }
 note('');renderAssets();status(assets.length+' references ready')
 if(pending?.id===id&&added.length&&pending.field.value===pending.text&&!pending.field.closest('#shots > [hidden]')){
  active=pending.field
  active.setSelectionRange(pending.caret,pending.caret)
  insert({tag:added.map(a=>a.tag).join(' ')},false)
  setTimeout(()=>pending.field.focus())
 }
 if(!reuse)await vault.remember(added.map(a=>a.file),true)
 return added
}
function mentions(s){return s.match(/@[\w-]+/g)||[]}
function verify(s,refs){
 for(const t of mentions(s))if(!refs.some(a=>a.tag===t))throw Error('Unknown asset '+t+'. Select a listed tag.')
 if(/@(?!\w)/.test(s))throw Error('Finish the @mention before continuing.')
}
function promptValues(){return fields.slice(1,count()+1).map((f,i)=>whole()&&i?'':f.value)}
function texts(){return promptValues().map(s=>s.trim())}
function key(){const k=account.value();if(!k){openKey();throw Error('Enter your Sogni developer key.')};return k}
function profiles(){
 const list=[...attached]
 for(const p of library?.list()||[])if(!list.some(a=>a.id===p.id||a.handle.toLowerCase()===p.handle.toLowerCase()))list.push(p)
 return list
}
const personaTag=p=>'@'+p.handle
function canonical(text,people){
 const tags=new Map(people.map(p=>[personaTag(p).toLowerCase(),personaTag(p)]))
 for(const p of people)for(const a of String(p.aliases||'').split(',')){
  const key='@'+a.trim().replace(/^@/,'').toLowerCase()
  if(!tags.has(key)&&!/^@(image|video|audio)\d+$/i.test(key))tags.set(key,personaTag(p))
 }
 return text.replace(/@[\w-]+/g,t=>tags.get(t.toLowerCase())||t)
}
let covers=[]
// Per-draft selection never changes the library record.
let tuneUrls=[],tuning=null
function clearTuning(){
 tuning=null
 $('castFiles').replaceChildren()
 tuneUrls.forEach(url=>URL.revokeObjectURL(url))
 tuneUrls=[]
}
function tune(p){
 const panel=$('castFiles')
 clearTuning()
 const files=personaImages(p)
 const skip=()=>choices.flatMap(({check},i)=>check.checked?[]:[i])
 function apply(indices){
  if(indices.length===files.length)return flash('Choose at least one image.')
  p.skip=indices
  if(sequence()&&p.voice)p.mute=!voice.checked
  cast()
 }
 const choices=files.map((file,i)=>{
  const option=node('div'),check=node('input'),photo=node('img')
  const label=file===p.sheet?'Sheet':'View '+(i+1)
  photo.src=URL.createObjectURL(file);tuneUrls.push(photo.src);photo.alt=label
  check.type='checkbox';check.checked=!p.skip?.includes(i)
  const caption=node('label')
  caption.append(check,node('small',label))
  option.append(inspectButton(photo,label,()=>previewPersona(p,i,{skip:skip(),apply})),caption)
  return {option,check}
 })
 const row=node('div','','castGrid')
 row.append(...choices.map(c=>c.option))
 panel.append(node('h2','Files for '+personaTag(p)),node('p','Tap a photo to inspect it. Check the references to use in this draft.'),row)
 const voice=node('input')
 if(sequence()&&p.voice){
  const label=node('label','Use saved voice','spread')
  voice.type='checkbox';voice.checked=!p.mute;label.append(voice);panel.append(label)
 }
 const actions=node('div','','row')
 actions.append(button('Edit persona',()=>openPersonas(p.id)),button('Apply',()=>apply(skip()),'primary'))
 panel.append(actions)
 tuning={p,skip,apply}
 panel.scrollIntoView({block:'center'})
}
function personaOptions(){
 const select=$('personaPick')
 const list=library?.list()||[]
 select.replaceChildren(new Option('Add a persona…',''),...list.map(p=>new Option(p.name+' · '+personaTag(p),p.id)),
  new Option('Create or manage personas…','manage'))
}
$('personaPick').onchange=()=>{
 const id=$('personaPick').value
 $('personaPick').value=''
 if(id==='manage')return openPersonas()
 const person=library?.list().find(p=>p.id===id)
 if(person)usePersona(person)
}
function usePersona(p){
 if(busy||!attach(p))return
 tab('create')
 if(!mentions(active.value).includes(personaTag(p)))insert({tag:personaTag(p)},false)
 $('references').scrollIntoView({block:'center'})
 flash('Attached '+personaTag(p)+' to the draft.')
}
function cast(){
 personaOptions()
 clearTuning()
 covers.forEach(u=>URL.revokeObjectURL(u));covers=[]
 const root=$('cast');root.replaceChildren()
 for(const p of attached){
  const card=node('div'),img=node('img','','photo')
  const files=personaImages(p)
  const first=skip=>Math.max(0,files.findIndex((_,i)=>!skip?.includes(i)))
  if(!files.length){card.append(node('small','No photos available'),button('Edit persona',()=>openPersonas(p.id)));root.append(card);continue}
  img.src=URL.createObjectURL(files[first(p.skip)]);covers.push(img.src);img.alt=p.name
  const edit=inspectButton(img,p.name,()=>{
   const state=tuning?.p===p?{skip:tuning.skip(),apply:tuning.apply}:{skip:p.skip,apply:skip=>{p.skip=skip;cast()}}
   previewPersona(p,first(state.skip),state)
  })
  edit.classList.add('edit')
  const remove=button('×',()=>{
   for(const f of fields)f.value=f.value.replace(/@[\w-]+/g,t=>canonical(t,[p])===personaTag(p)?p.name:t)
   attached.splice(attached.indexOf(p),1);cast();suggest()
  },'remove')
  remove.ariaLabel='Detach '+p.name
  const selected=files.filter((_,i)=>!p.skip?.includes(i)).length
  card.append(edit,button(personaTag(p),()=>insert({tag:personaTag(p)}),'tag'),button(selected+(selected===1?' view':' views')+(p.voice&&!p.mute&&sequence()?' + voice':'')+' ›',()=>tune(p),'fileChoice'),remove)
  root.append(card)
 }
}
function switchToReference(){
 const target=catalogUI.initial()
 if(!target)throw Error('No compatible H3 reference model. Refresh Models first.')
 const shot=current,field=active
 choose(target)
 showShot(shot)
 active=field
 flash('Switched to '+target.name+' to use your references.')
}
function attach(p){
 if(textVideo())switchToReference()
 if(!sequence()&&!referenceImageModel($('pick').value)){
  const target=$('kind').value==='image'?catalogUI.edit():catalogUI.initial()
  if(!target||!confirm('Use '+(target?.name||'a reference workflow')+' to attach character photos?'))return false
  choose(target)
 }
 const i=attached.findIndex(x=>x.id===p.id||personaTag(x).toLowerCase()===personaTag(p).toLowerCase())
 if(i>=0)attached[i]={...p};else attached.push({...p})
 cast();return true
}
async function openPersonas(id){
 if(!library)return flash('Character library unavailable. Check local storage permissions.')
 try{await library.open(id);tab('personas')}catch(e){flash(safe(e))}
}
$('showPersonas').onclick=()=>openPersonas()
let makingSheet=false
async function generateSheet({photos,...profile}){
 if(makingSheet||busy&&profile.purpose!=='storyboard')throw Error('Wait for the current operation to finish.')
 const apiKey=account.value(),epoch=historyGeneration
 if(!apiKey)throw Error('Enter your Sogni key in Settings and return to this editor.')
 if(photos.reduce((sum,f)=>sum+f.size,0)>63*1024**2)throw Error('Choose smaller reference photos, up to 63 MB combined.')
 const currentAccount=()=>historyGeneration===epoch&&account.value()===apiKey
 const off=filterOff()
 makingSheet=true
 try{
  protection.controls()
  await protection.preview(apiKey)
  let blob
  if(mobile){
   Takechain.background?.(true,profile.purpose==='storyboard'?'Generating a storyboard still':'Generating a character sheet')
   blob=await createSheet(SogniClient,apiKey,profile,photos,currentAccount,off)
  }else{
   const data=new FormData()
   data.append('profile',JSON.stringify(profile))
   for(const photo of photos)data.append('photo',photo)
   const response=await fetch('/sheet',{method:'POST',headers:{'x-takechain-filter':off?'off':'on','x-takechain':'1',...protection.headers(),'api-key':apiKey},body:data,redirect:'error',cache:'no-store'})
   if(!response.ok)throw Error()
   blob=await response.blob()
  }
  if(!currentAccount())return null
  account.generation(apiKey)
  // Decode and re-encode a still image before exposing it to preview or sync.
  const image=await createImageBitmap(blob)
  try{
   if(!image.width||!image.height||image.width>3072||image.height>3072)throw Error()
   const canvas=document.createElement('canvas')
   canvas.width=image.width;canvas.height=image.height
   canvas.getContext('2d').drawImage(image,0,0)
   const data=await new Promise(ok=>canvas.toBlob(ok,'image/png'))
   if(!data?.size||data.size>40*1024**2)throw Error()
   return currentAccount()?new File([data],'character-sheet.png',{type:'image/png'}):null
  }finally{image.close()}
 }catch{
  if(!currentAccount())return null
  throw Error('Could not open the preview. Check your Sogni key, plan and History before retrying.')
 }finally{
  makingSheet=false
  protection.controls()
  if(mobile)Takechain.background?.(false,'')
 }
}
async function startLibrary(){
 try{
 library=await initPersonas({
  flash,generateSheet,onClose:()=>tab('create'),
  onUse:usePersona,
  enhance:async(profile,includePhotos)=>enhancePersona({apiKey:key(),model:$('llm').value,profile,includePhotos})
 })
 }catch(e){flash('Persona storage unavailable · '+safe(e))}
}
// Use copies for a queued job, so later library edits cannot alter it.
function prepareCast(raw,continuity,files){
 // Other Sogni clients can use literal handles. Do not silently substitute a
 // local persona with the same name when the user requeues an imported job.
 const literal=sequence()?[]:literalTags
 const all=profiles().filter(p=>attached.includes(p)||!literal.includes(personaTag(p)))
 const shots=raw.map(s=>canonical(s,all)),identity=canonical(continuity,all)
 const used=mentions([identity,...shots].join('\n'))
 const selected=all.filter(p=>attached.includes(p)||used.includes(personaTag(p)))
 const implicit=selected.filter(p=>!attached.includes(p))
 if(implicit.length){
  if(!confirm('Use the saved references for '+implicit.map(personaTag).join(', ')+' in this draft? You can choose fewer files by attaching a persona from References.'))throw Error('Select a character under Personas to customize references.')
  if(textVideo())switchToReference()
  for(const p of implicit)attached.push({...p})
  cast()
 }
 if(selected.length&&!sequence()&&!referenceImageModel($('pick').value))throw Error('Use Reference to video or Reference to image for a persona, or detach the character and remove its mentions.')
 const personas=[],lines=[]
 let im=ids.image,au=ids.audio
 for(const p of selected){
  const tag=personaTag(p)
  const {id,handle,name,aliases,relationship,description,wardrobe,personality,backstory,voiceNotes}=p
  personas.push({id,skip:p.skip,mute:p.mute,handle,name,aliases,relationship,description,wardrobe,personality,backstory,voiceNotes})
  lines.push(tag+' is '+[name,description,wardrobe&&'Wardrobe: '+wardrobe,personality,sequence()&&voiceNotes&&'Voice: '+voiceNotes].filter(Boolean).join('. '))
  const pictures=personaImages(p).filter((_,i)=>!p.skip?.includes(i))
  if(!pictures.length)throw Error('Reattach '+tag+' from your library.')
  for(const file of pictures)files.push({kind:'image',file,name:file.name,tag:'@image'+(++im),persona:tag,role:'Character '+tag,sheet:file===p.sheet})
  if(sequence()&&p.voice&&!p.mute)files.push({kind:'audio',file:p.voice,name:p.voice.name,tag:'@audio'+(++au),seconds:p.voiceSeconds,persona:tag,role:'Voice for '+tag})
 }
 verify([identity,...shots].join('\n'),[...files,...selected.map(p=>({tag:personaTag(p)})),...literal.map(tag=>({tag}))])
 return {shots,identity,personas,personaText:lines.join('\n')}
}
function writerOpen(){
 $('assistant').open=true
 $('openWriter').setAttribute('aria-expanded','true')
 $('assistant').scrollIntoView({block:'start'})
}
$('closeWriter').onclick=()=>{$('assistant').open=false;$('openWriter').focus()}
$('assistant').ontoggle=()=>$('openWriter').setAttribute('aria-expanded',String($('assistant').open))
$('openWriter').onclick=()=>{
 if($('assistant').open)$('assistant').open=false
 else writerOpen()
}
$('fill').onclick=()=>{$('style').selectedIndex=1;writerOpen();$('ai').click()}
$('mention').onclick=()=>{
 active.focus()
 const pre=active.value.slice(0,active.selectionStart)
 if(!/@[\w-]*$/.test(pre))active.setRangeText((pre&&!/\s$/.test(pre)?' ':'')+'@',active.selectionStart,active.selectionEnd,'end')
 suggest()
 menu.scrollIntoView({block:'nearest'})
}
function improve(expand=false){
 return lock(async()=>{
 const original=texts(),files=referenceDraft(),single=whole()
 if(!original[0])throw Error('Write a prompt for Screenwriter first.')
 if(expand&&(!single||count()<2))return
 if(expand&&otherDraft?.some((s,i)=>s.trim()&&(i!==0||s.trim()!==original[0]))&&
  !confirm('Replace your per-shot draft with new shot prompts? You can undo the result.'))return
 if(sourceAsset())sourceWindow({refs:files,shots:original,duration:+$('length').value,model:$('model').value,controlNet:guideSettings()},0)
 const {shots,identity,personas}=prepareCast(original,sequence()?$('identity').value:'',files)
 const task=single||!sequence()?'all':['all','extend','polish','current'][$('style').selectedIndex]
 if(task==='extend'&&shots.every(Boolean))throw Error('Leave a shot empty to extend the sequence.')
 const apiKey=key()
 $('writerStatus').textContent=expand?'Planning '+shots.length+' shots…':'Improving your prompt…'
 let writer,success=false
 const snapshot={mode:promptMode,other:otherDraft,values:fields.slice(1).map(f=>f.value),current}
 try{
  const media=sequence()?'video':$('kind').value,targetModel=picked().id
  writer=writerWorkspace.begin({key:apiKey,media,lengths:media==='video'?plan():[],studio:$('writerMode').value==='Studio',count:single&&!expand?1:shots.length,refs:files.length})
  $('writerProgress').scrollIntoView({block:'nearest'})
  await profileReady
  if(apiKey!==account.value())return
  writer.bindProfile(profile)
  const memory=await learning.context({model:targetModel,media,text:shots.join(' ')})
  if(apiKey!==account.value())return
  const keepWhole=single&&!expand
  const improved=await writeShots({writer,research:research.selected(),...studioWriter.writing(files,apiKey),apiKey,memory,model:$('llm').value,
   shots:keepWhole?[shots[0]]:shots,durations:keepWhole?[+$('length').value]:plan(),
   treatment:single?(expand?'expand':'whole'):undefined,task,continuity:identity,
   currentShot:current,visualStyle:visual.snapshot(),aspectRatio:sequence()?['16:9','9:16','1:1'][$('shape').selectedIndex]:undefined,
   includeVideoFrames:$('videoVision').checked,assets:files,personas,media,style:$('genre').value,
   targetModel,workflow:$('workflow').value,segments:sequence()?plan():undefined,continuous:continuous(),matchFrame:sequence()&&!control()&&(continuous()||$('pin').checked&&!textVideo()),instructions:$('writerNotes').value,includePhotos:$('vision').checked})
  if(apiKey!==account.value())return
  void learning.record({id:'draft/'+crypto.randomUUID(),kind:'prompt',model:targetModel,media,text:improved.join('\n')})
  account.generation(apiKey)
  links.rewritten(original,improved)
  previous=snapshot
  if(expand){
   otherDraft=snapshot.values
   promptMode='shots'
   $('style').selectedIndex=0
  }
  teaching?.suggest(targetModel,improved)
  improved.forEach((s,i)=>fields[i+1].value=s)
  showShot(expand?0:current)
  const examples=memory?Object.values(memory).flat().length:0
  $('writerStatus').textContent=(expand?'Review your '+improved.length+' shots.':'Prompt updated.')+(examples?' Used '+examples+' model example'+(examples===1?'':'s')+'.':'')
  await writer.finish(improved)
  success=true
  if(!$('create').hidden)$('writerResults').scrollIntoView({block:'center'})
 }catch(e){$('writerStatus').textContent=safe(e);throw e}
 finally{await writer?.end(success)}
 })
}
$('previewH3').onclick=()=>lock(async()=>{
 const refs=referenceDraft()
 const cast=prepareCast(texts(),$('identity').value.trim(),refs)
 if(!cast.shots[0])throw Error('Write the first action to preview H3.')
 const job={...cast,refs,board:studioWriter.snapshot(refs),model:$('model').value,duration:+$('length').value,promptMode,
  visualStyle:visual.snapshot(),continuous:continuous(),pin:(continuous()||$('pin').checked)&&!control()&&!textVideo(),controlNet:guideSettings()}
 const list=$('h3Requests'),lengths=plan(),notes=scriptChecks(job,lengths),skips=timeline(job,lengths)
 list.replaceChildren()
 let start=0
 for(const [i,seconds] of lengths.entries()){
  // No export or upload. For a timeline use the source file to inspect audio metadata.
  const p=await sequenceRequest(job,i,async file=>file)
  const section=node('details')
  section.open=i===current
  section.append(node('summary','Clip '+(i+1)+' · '+fmt(start)+'–'+fmt(start+seconds)+(notes[i].length?' · Check script':'')))
  start+=seconds
  for(const text of notes[i])section.append(node('p',text,'scriptNote'))
  if(skips[i])section.append(node('p','The export skips '+skips[i]+' opening frame'+(skips[i]===1?'':'s')+'. Timed images below include this offset.'))
  section.append(node('pre',(p.modelId!==job.model?p.modelId+' · previous frame\n':'')+p.positivePrompt))
  list.append(section)
 }
 $('h3Preview').showModal()
})
$('closeH3').onclick=()=>$('h3Preview').close()
$('h3Preview').onclose=()=>$('h3Requests').replaceChildren()
function visionStatus(){
 const kinds=[]
 if($('vision').checked)kinds.push('reference images')
 if($('videoVision').checked)kinds.push('sampled video frames')
 $('visionStatus').textContent=(kinds.length?'Sogni receives attached '+kinds.join(' and ')+'.':'Reference analysis off.')+' AI requests may use Sparks.'
 $('writerBadge').textContent=(kinds.length===2?'Auto':kinds.length?($('vision').checked?'Photos':'Frames'):'Text')+(filterOff()?' · NSFW':'')
}
for(const id of ['vision','videoVision']){
 const key='takechain.writer.'+id
 try{$(id).checked=localStorage.getItem(key)!=='off'}catch{}
 $(id).onchange=()=>{
  try{localStorage.setItem(key,$(id).checked?'on':'off')}catch{flash('Choice saved for this session only.')}
  visionStatus()
 }
}
visionStatus()
$('ai').onclick=()=>improve()
$('expandShots').onclick=()=>improve(true)
$('undo').onclick=()=>{
 if(!previous)return
 links.rewritten(texts(),previous.values)
 promptMode=previous.mode;otherDraft=previous.other
 previous.values.forEach((s,i)=>fields[i+1].value=s)
 showShot(previous.current)
 previous=null;$('undo').disabled=true;$('writerStatus').textContent='Original draft restored.'
}
const mobile=!!window.Takechain,api='https://api.sogni.ai/v1/'
const vault=setupAssets({flash,open:()=>tab('library'),use:(file,kind)=>lock(async()=>{
 const id=kind==='image'?'refs':kind==='video'?'videos':'audio'
 await addReferences(id,kind,kind==='image'?9:3,[file],null,null,true)
 tab('create')
})})
$('help').textContent=mobile?'Linked to Docker? Wait for the server to accept the batch before closing Takechain. Phone-only jobs use Android background processing.':'Wait for the running status before closing this tab. Keep Docker running. Completed files appear in the gallery.'
let catalog=[],templates=[],source='Bundled',serverBusy=false
const picked=()=>catalog.find(x=>x.id===(sequence()?$('model'):$('pick')).value)
function populate(){
 $('pick').replaceChildren(...catalog.map(m=>new Option(m.name,m.id)))
}
function describe(){
 const m=catalog.find(a=>a.id===$('pick').value)
 $('info').textContent=m?[m.id,...(m.tags||[]).filter(t=>!['standard','premium'].includes(t))].join(' · '):'No matching models'
 $('options').value=JSON.stringify(m?.mediaType==='image'?{width:1024,height:1024}:m?.mediaType==='video'&&!/vsr/.test(m.id)?{duration:m.id.startsWith('minimax-h3-')?6:5}:{},null,2)
 modelFields()
}
function choose(m){
 if(!m)return
 previous=null;$('undo').disabled=true;$('writerStatus').textContent=''
 $('options').closest('details').open=false
 $('mode').value=longModel(m.id)?'sequence':'single'
 $('kind').value=m.mediaType
 if(sequence())$('model').value=m.id
 else{$('pick').value=m.id;describe()}
 current=0
 $('mode').onchange()
}
function loadBrowser(){
 catalogUI.load(catalog,source,[...$('tool').options])
}
function catalogLoaded(list){
 const old=picked()
 catalog=list.filter(m=>m.id&&m.name&&m.mediaType)
 if(old&&!catalog.some(m=>m.id===old.id))catalog.push(old)
 protection.load(catalog)
 for(const m of catalog){
 if(m.mediaType==='text'&&![...$('llm').options].some(o=>o.value===m.id))$('llm').add(new Option(m.name,m.id))
 if(longModel(m.id)&&![...$('model').options].some(o=>o.value===m.id))$('model').add(new Option(m.name,m.id))
 }
 populate();loadBrowser()
 if(!old){catalogUI.useDefault('video');return}
 if(!sequence())$('pick').value=old.id
 headline()
}
$('refresh').onclick=async()=>{
 try{
 const r=await fetch(api+'model-catalog'),d=await r.json()
 if(!d.data?.models?.length)throw Error('No models returned')
 source='Live';catalogLoaded(d.data.models);catalogUI.open();$('catalogStatus').textContent='Catalog updated'
 }catch(e){$('catalogStatus').textContent='Refresh failed. Loaded list kept.'}
}
function selectTool(){
 const t=templates.find(x=>x.id===$('tool').value)
 const name=$('tool').value
 $('explain').textContent=t?t.description||'Fill in the template inputs.':'Use Workflow steps and inputs for advanced settings.'
 $('plan').value=JSON.stringify(t?{workflowId:t.id,inputs:{}}:{input:{title:'Takechain',steps:[{id:'step1',toolName:name,arguments:startingArgs(name,$('brief').value,catalogUI.cloudDefault(name))}]}},null,2)
 cloudFields();visual.sync();headline()
}
$('tool').onchange=selectTool
$('templates').onclick=()=>lock(async()=>{
 const apiKey=key();let offset=0;const found=[]
 do{
 const r=await fetch(api+'creative-agent/workflows/templates?visibility=own&limit=100&offset='+offset,{headers:{'api-key':apiKey},cache:'no-store'})
 const x=await r.json(),d=x.data||x
 if(!r.ok||!Array.isArray(d.templates))throw Error('Could not load templates')
 found.push(...d.templates);if(!Number.isInteger(d.next)||d.next<=offset)break
 offset=d.next
 }while(true)
 if(apiKey!==account.value())throw Error('Account changed. Reload your templates.')
 const selected=$('tool').value
 templates=found
 $('tool').replaceChildren(...templates.map(t=>new Option(t.name,t.id)),...tools.map(n=>new Option(n,n)))
 $('tool').value=selected
 $('catalogStatus').textContent=templates.length+' templates loaded'
 loadBrowser()
 if(!$('tool').value){$('tool').selectedIndex=0;selectTool()}
 else headline()
 flash(templates.length?templates.length+' templates loaded in Workflow':'No saved templates on this account.')
})
$('mode').onchange=()=>{
 const m=$('mode').value
 if(m!=='workflow'&&$('dimensions').parentElement!==$('browser'))$('timing').before($('dimensions'))
 $('browser').hidden=m!=='single';$('cloud').hidden=m!=='workflow'
 showPromptFields()
 $('h3').hidden=m!=='sequence'
 $('references').hidden=$('directFields').hidden=m==='workflow'
 $('sequenceOptions').hidden=m!=='sequence'
 $('refHint').textContent=textVideo()?'Adding a reference switches to H3 Reference.':control()?'Add your MP4 with Videos. Select one image at most. Separate audio and keyframes are unavailable.':m==='sequence'?'Use one long MP4 for a timeline up to 10 minutes, or up to 3 clips totaling 15s. Up to 9 images, 3 audio clips and 12 files total.':isEdit($('pick').value)?'Up to three image references including persona photos.':'Use exact asset tags in Advanced model options. For personas, choose Qwen Image Edit or H3 Reference.'
 if(imageMode()){
  const spec=currentImageSpec()
  $('refHint').textContent=spec?('Up to '+spec.max+' photo'+(spec.max===1?'':'s')+(spec.field==='contextImages'?' including persona photos':'')+'. '+spec.hint):'For photo references, choose Reference to image. Advanced inputs can also use exact file tags.'
 }
 if(m==='single'&&$('kind').value==='video'){
  const id=$('pick').value
  if(/vsr/.test(id))$('refHint').textContent='Add the source video. Its aspect ratio is preserved.'
  else if(/_flf/.test(id))$('refHint').textContent='Add your first and last frame images in that order.'
  else if(/_i2v/.test(id))$('refHint').textContent='Add the image to use as your opening frame.'
 }
 if(m==='single'&&isSequence($('pick').value))$('refHint').textContent='Single H3 render from History. Review frame count and tagged inputs in Advanced model options. Uploaded media fills empty input types.'
 $('shots').hidden=m==='workflow';timing();renderAssets();cast();visual.sync()
}
// Execution never iterates over mirrored jobs or unconfirmed transfers.
const linkedJobs=[],transfers=[]
let workspace,handoff,db
const deviceName=j=>j.linked?.owner==='docker'?'Docker':j.linked?'Android':mobile?'This phone':'This Docker'
const remoteId=j=>j.linked?.uid||j.uid
const visibleJobs=()=>[...jobs,...linkedJobs]
const outputName=j=>j.linked||mobile?'Takechain-'+remoteId(j)+'.'+j.ext:j.output
const onWorkspaceChange=rows=>{
 linkedJobs.splice(0,linkedJobs.length,...rows)
 if(initialized)draw()
}
// Separate, small IDB record so a pause can disarm recovery without copying video.
async function runRecord(action,value){
 const tx=db.transaction('batch',action==='get'?'readonly':'readwrite')
 const saved=tx.objectStore('batch')
 const request=action==='get'?saved.get('activeRun'):action==='put'?saved.put(value,'activeRun'):saved.delete('activeRun')
 await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=()=>no(tx.error)})
 return request.result
}
async function store(){
 const tx=db.transaction('batch','readwrite')
 tx.objectStore('batch').put([...jobs,...transfers],'queue')
 await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=()=>no(tx.error)})
 workspace?.changed()
}
async function restore(){
 db=await new Promise((ok,no)=>{const r=indexedDB.open('Takechain03',1);r.onupgradeneeded=()=>r.result.createObjectStore('batch');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
 const list=await new Promise((ok,no)=>{const r=db.transaction('batch').objectStore('batch').get('queue');r.onsuccess=()=>ok(r.result||[]);r.onerror=()=>no(r.error)})
 for(const j of list){
 if(j.handoff){transfers.push(j);seq=Math.max(seq,j.id);continue}
 if(!['Waiting','Done','Paused','Canceled','Stopped'].includes(j.state)){j.state='Interrupted';j.phase=null;j.percent=null}
 jobs.push(j);seq=Math.max(seq,j.id)
 }
 status(list.length?'Queue restored · review before resuming':'Ready for references')
}
const displayed=new Map()
function gallery(j){
 if(!j.output||displayed.has(j.uid))return displayed.get(j.uid)
 const object=j.output instanceof Blob
 const row=node('div'),url=object?URL.createObjectURL(j.output):'/gallery/'+j.output
 const entry={row,url,object,source:j.output}
 displayed.set(j.uid,entry)
 row.dataset.uid=j.uid
 const ext=j.ext,filename=outputName(j)
 if(j.mode==='sequence'){
  const duration=j.duration??j.shots.length*15
  row.append(node('strong','Full video · '+fmt(duration)+' · '+j.shots.length+(j.shots.length===1?' shot':' shots'),'movieLabel'))
 }
 const title=node('small',(j.linked?deviceName(j)+' · ':'')+(j.archiveCopy?'Sogni backup':'Job '+j.id)+' · '+filename)
 row.append(title)
 const tag=['mp4','webm','mov','m4v'].includes(ext)?'video':['jpg','jpeg','png','webp','gif','avif'].includes(ext)?'img':['mp3','wav'].includes(ext)?'audio':null
 entry.video=tag==='video';entry.image=tag==='img'
 if(tag){
  const media=node(tag)
  if(entry.image){media.alt='Image from job '+j.id;media.loading='lazy';media.decoding='async'}
  else{if(entry.video)media.muted=true;media.controls=true;media.playsInline=true;media.preload='metadata'}
  media.src=url
  row.append(media)
 }
 if(!mobile){const a=node('a','Download '+ext.toUpperCase());a.href=url;a.download=filename;row.append(a)}
 else if(ext==='mp4'||ext==='webm')row.append(button('Save another copy',()=>save(j.output,filename,true)))
 else if(['txt','json'].includes(ext))j.output.text().then(t=>row.append(node('pre',t)))
 if(j.mode==='sequence'&&entry.video){
  const durations=sequencePlan(j)
  joinInspector(row,row.querySelector('video'),durations)
  addReview(row,{...j,durations},url,writerAccess,()=>reuse(j))
 }
 if(!j.archiveCopy)rate(row,j)
 if(j.linked&&!j.archiveCopy)row.append(button('Reuse settings',event=>reuse(j,event.currentTarget),'link'))
 if(['jpg','png','webp','mp4'].includes(ext))row.append(button('Reverse engineer',async()=>{
  try{
   let blob=j.output
   if(!object){
    const response=await fetch(url,{redirect:'error'})
    if(!response.ok)throw Error('Could not open that result.')
    blob=await response.blob()
   }
   reverse.open(new File([blob],filename,{type:blob.type||({mp4:'video/mp4',jpg:'image/jpeg',png:'image/png',webp:'image/webp'})[ext]}))
  }catch(e){flash(safe(e))}
 }))
 $('output').prepend(row)
 return entry
}
const resetPlayback=setupFeedPlayback($('gallery'),$('historyList'),document.querySelector('nav'))
async function server(action,body,k){
 const r=await fetch('/'+action,{method:action==='status'?'GET':'POST',headers:{'x-takechain':'1',...protection.headers(),...(k?{'api-key':k}:{}),...(['cancel','run-selected','job-filter'].includes(action)?{'Content-Type':'application/json'}:{})},body})
 const d=await r.json()
 if(!r.ok)throw Error(d.error)
 protection.status(d)
 const prior=new Map(jobs.map(j=>[j.uid,j.completed]))
 const advanced=d.jobs.some(j=>prior.has(j.uid)&&j.completed>prior.get(j.uid))
 jobs.splice(0,jobs.length,...d.jobs)
 pendingLearning()
 if(advanced)account.generation(account.value())
 serverSelection=new Set(d.activeUids||[])
 serverBusy=d.running;status(d.message);draw()
 return d
}
async function collectWorkflow(j,action){
 protection.check(j)
 const apiKey=key(),api=workflowClient(apiKey)
 if(makingSheet||previewing||running||serverBusy)throw Error('Finish the current operation first.')
 if(action==='confirm'){
  if(!confirm('Approve '+j.approval.totalEstimatedCapacityUnits+' '+j.approval.tokenType+' capacity units for job '+j.id+'? Paid usage may apply.'))return
  await api.confirm(j.remote,j.approval)
 }else if(action==='resume'){
  const off=filterOff()
  if(!confirm('Resume this Sogni workflow with the sensitive content filter '+(off?'off':'on')+'? Remaining steps may incur charges.'))return
  await api.resume(j.remote,!off)
 }
 if(account.value()!==apiKey)throw Error('Account changed. Return to the original account to refresh this workflow.')
 // The worker polls the same remote ID. Never re-submit or start neighbors.
 if(action!=='refresh'){j.approval=null;j.waitingReason=null;if(mobile)await store()}
 await batch(true,j)
}
function progressLabel(j){
 const shot=j.shots.length>1?'Shot '+(j.completed+1)+' of '+j.shots.length+' · ':''
 return j.phase?shot+j.phase+(Number.isFinite(j.percent)?' · '+Math.round(j.percent)+'%':''):j.state
}
let activeRun,serverSelection=new Set(),canceling=false
async function cancelJobs(targets,label){
 if(canceling||!targets.length||busy&&!running)return
 const warning='Cancel '+label+'? Completed results will stay in Gallery. Sogni may still finish or charge for work already submitted.'
 if(!confirm(warning))return
 canceling=true
 try{
  if(mobile){
   const selected=targets.filter(j=>jobs.includes(j)&&canCancel(j))
   if(!selected.length)return
   for(const j of selected)markCanceled(j)
   const saved=store()
   activeRun?.stopCanceled()
   draw()
   await saved
   if(!running)status(selected.length===1?'Job '+selected[0].id+' canceled':selected.length+' jobs canceled')
  }else{
   draw()
   await server('cancel',JSON.stringify({uids:targets.map(j=>j.uid)}))
  }
 }catch(e){flash('Could not confirm cancellation. Check Queue. '+safe(e))}
 finally{canceling=false;draw()}
}
function meter(bar,items){
 items=items.filter(j=>j.state!=='Canceled')
 bar.max=items.reduce((n,j)=>n+j.shots.length,0)||1
 const value=items.reduce((n,j)=>n+j.completed+(j.phase&&Number.isFinite(j.percent)?j.percent/100:0),0)
 if(!value&&items.some(j=>j.phase)&&(running||serverBusy))bar.removeAttribute('value')
 else bar.value=value
}
function draw(){
 logQueue(jobs,running||serverBusy)
 $('queue').replaceChildren()
 const all=visibleJobs(),present=new Map(all.map(j=>[j.uid,j]))
 releaseShots(present)
 for(const [uid,entry] of displayed)if(!present.has(uid)||present.get(uid).output!==entry.source){
  closePreview(uid)
  releaseTile(entry.tile)
  entry.row.remove()
  if(entry.object)URL.revokeObjectURL(entry.url)
  displayed.delete(uid)
 }
 const waiting=jobs.filter(pendingJob)
 const canceled=jobs.filter(j=>j.state==='Canceled').length
 const active=running||serverBusy
 const scope=mobile?activeRun?.jobs||[]:waiting.filter(j=>serverSelection.has(j.uid))
 const targets=(active?scope:waiting).filter(canCancel)
 const cancel=$('cancelBatch')
 cancel.hidden=!targets.length
 cancel.disabled=canceling||busy&&!running
 cancel.textContent=(active?'Cancel batch':'Cancel all queued')+' ('+targets.length+')'
 cancel.onclick=()=>cancelJobs(targets,(active?'this batch of ':'all ')+targets.length+' pending '+(targets.length===1?'job':'jobs'))
 const groups=new Map()
 for(const j of waiting)if(j.batchId&&canCancel(j)){
  if(!groups.has(j.batchId))groups.set(j.batchId,[])
  groups.get(j.batchId).push(j)
 }
 $('summary').textContent=jobs.length?(jobs.length-waiting.length-canceled)+' of '+jobs.length+' completed · '+(canceled?canceled+' canceled · ':'')+waiting.reduce((n,j)=>n+j.shots.length-j.completed,0)+' renders left':'Add a draft or run it directly.'
 const shared=linkedJobs.filter(j=>!j.archiveCopy)
 if(shared.length){
  const done=shared.filter(j=>j.state==='Done').length
  $('summary').textContent=(jobs.length?$('summary').textContent+' · ':'')+done+' of '+shared.length+' linked jobs completed'
 }
 for(const j of transfers){
  if(linkedJobs.some(row=>row.linked.owner==='docker'&&row.linked.uid===j.uid))continue
  const pending=node('div','','job')
  pending.append(node('strong','Checking Docker · Job '+j.id),node('small','Waiting for confirmation. Reconnect to the same server.'))
  $('queue').append(pending)
 }
 for(const j of all){
 if(j.archiveCopy){gallery(j);continue}
 const row=node('div','','job')
 row.dataset.uid=j.uid
 if(j.linked)row.dataset.device=deviceName(j)
 const result=gallery(j)
 let heading=row
 const multi=j.mode==='sequence'&&j.shots.length>1
 if(!multi&&(result?.video||result?.image)&&j.state==='Done'){
  const summary=node('div','','queueVideo')
  heading=node('div')
  result.tile??=result.image?imageTile(j.id,result.url):videoTile(j.id,result.url)
  summary.append(result.tile,heading)
  row.append(summary)
 }
 heading.append(node('strong',(j.linked?deviceName(j)+' · ':'')+'Job '+j.id+(j.paid?' · PAID · ':' · ')+(j.mode==='sequence'?(j.duration??j.shots.length*15)+' s · ':'')+j.state),node('small',j.shots[0]))
 if(!j.linked&&pendingJob(j)){
  const off=j.disableNSFWFilter===true
  row.append(node('small',off?'Filter off requested':'Sensitive content filter on'))
  if(!active&&!busy&&editableFilter(j)&&off!==filterOff()){
   const requested=filterOff()
   row.append(button(requested?'Apply filter off to this job':'Apply filter on to this job',()=>lock(async()=>{
    if(activeRun||serverBusy||!editableFilter(j)||requested!==filterOff())throw Error('Review the current job and filter preference.')
    if(!mobile)return server('job-filter',JSON.stringify({uid:j.uid,disableNSFWFilter:requested}))
    j.disableNSFWFilter=requested
    try{await store()}catch(e){j.disableNSFWFilter=off;throw e}
   }),'link'))
  }
  const bar=node('progress')
  bar.setAttribute('aria-label','Job '+j.id+' progress')
  meter(bar,[j]);row.append(bar)
  if(j.error)row.append(node('p',j.error,'jobError'))
  else if(j.phase&&(running||serverBusy))row.append(node('small',progressLabel(j),'jobPhase'))
  else if(j.state==='Waiting'&&!running&&!serverBusy)row.append(node('small','Ready · Tap Run batch to start'))
 }
 if(j.linked){
  if(pendingJob(j)){
   const bar=node('progress')
   bar.setAttribute('aria-label',deviceName(j)+' job '+j.id+' progress')
   meter(bar,[j]);row.append(bar)
   row.append(node('small',j.phase?progressLabel(j):'Managed on '+deviceName(j),'jobPhase'))
  }else if(j.state==='Done'&&!j.output)row.append(node('small',j.linked.files.some(f=>f.slot==='output')?'Syncing result…':'Waiting for the original file…'))
 }
 if(multi){
  let plan
  try{plan=sequencePlan(j)}catch{plan=null}
  if(plan)row.append(shotList(j,plan,result?.url,mobile||!!j.linked,save))
  if(result)row.append(button('Watch full video · '+fmt(j.duration??j.shots.length*15),()=>{
   tab('gallery')
   result.row.scrollIntoView({block:'center'})
   result.row.querySelector('video')?.play().catch(()=>{})
  },'fullMovie'))
 }
 const info=node('details');info.append(node('summary',j.model))
 if(j.visualStyle?.name)info.append(node('p','Style · '+j.visualStyle.name))
 if(!j.linked&&j.mode==='workflow'&&j.remote&&pendingJob(j)){
  if(j.approval)row.append(node('p','Sogni estimate · '+j.approval.totalEstimatedCapacityUnits+' '+j.approval.tokenType+' capacity units'))
  else if(j.waitingReason)row.append(node('p',j.waitingReason.replaceAll('_',' ')))
  if(!busy&&!serverBusy&&!protection.enabled()){
   const action=(label,op)=>row.append(button(label,()=>lock(()=>collectWorkflow(j,op))))
   if(j.approval)action('Review and approve','confirm')
   else if(j.waitingReason&&!j.waitingReason.startsWith('cost_'))action('Resume workflow','resume')
   action('Refresh workflow','refresh')
  }
 }
 const remaining=groups.get(j.batchId)
 if(mobile&&!active&&!busy&&remaining?.[0]===j&&j.media==='video'&&
   (remaining.some(row=>row.completed||row.state!=='Waiting')||jobs.some(row=>row.batchId===j.batchId&&row.state==='Done'))){
  row.append(button('Resume remaining'+(remaining.length>1?' ('+remaining.length+')':''),()=>lock(()=>batch(true,null,remaining)),'resumeRemaining'))
 }
 if(j.projectId&&['Interrupted','Stopped'].includes(j.state))row.append(node('small','Resume checks the existing Sogni project first.'))
 if(j.remote||j.projectId)info.append(node('p','Sogni ID '+(j.remote||j.projectId)))
 if(j.screenwriterTest)heading.append(node('small','Screenwriter live test · Unlimited'))
 if(j.board?.length)info.append(node('p',j.board.length+' storyboard frames · '+j.direction?.mode))
 for(const a of j.refs)info.append(node('p',a.tag+' · '+a.role+' · '+a.name))
 j.shots.forEach((s,i)=>info.append(node('p',(i+1)+' · '+(s||'Continue'))))
 row.append(info)
 if(j.linked){
  row.append(button('Reuse settings',event=>reuse(j,event.currentTarget),'link'))
  $('queue').append(row)
  continue
 }
 if(canCancel(j)&&(!busy||running)){
  const actions=node('div','','cancelActions')
  const addCancel=(text,list,label)=>{
   const b=button(text,()=>cancelJobs(list,label),'mini cancelJob')
   b.disabled=canceling
   actions.append(b)
  }
  addCancel('Cancel job',[j],'job '+j.id)
  const group=groups.get(j.batchId)
  if(group?.length>1&&group[0]===j&&
    (group.length!==targets.length||group.some((copy,index)=>copy!==targets[index])))
   addCancel('Cancel '+group.length+' copies',group,'these '+group.length+' copies')
  row.append(actions)
 }
 if(!busy&&!serverBusy&&mobile&&j.state==='Done')row.append(button('Forget local copy',()=>lock(async()=>{
 if(!confirm('Remove this job and its synced copies? Published gallery videos stay on the phone.'))return
 jobs.splice(jobs.indexOf(j),1);await store();await workspace.forget(j.uid);draw()
 })))
 if(!busy&&!serverBusy&&!mobile&&j.state==='Done')row.append(button('Forget local copy',()=>lock(async()=>{
  if(!confirm('Remove this job, its shots and saved references from Docker? The finished export stays in the gallery folder.'))return
  await server('remove/'+j.uid)
 })))
 if(!busy&&!serverBusy&&j.state!=='Done')row.append(button('Remove',()=>lock(async()=>{
 if(mobile){jobs.splice(jobs.indexOf(j),1);await store();await workspace.forget(j.uid)}else await server('remove/'+j.uid)
 })))
 $('queue').append(row)
 }
 $('run').hidden=!waiting.length&&(shared.some(pendingJob)||!!transfers.length)
 $('run').textContent=serverBusy?'Running in Docker':!waiting.length?'Run current draft':waiting.some(j=>j.completed||j.state!=='Waiting')?'Resume batch':'Run batch'
 $('generateNow').disabled=$('run').disabled=$('add').disabled=!initialized||busy||serverBusy
 protection.controls()
 showDirectProgress()
 $('pause').hidden=mobile?!running:!serverBusy
 $('backgroundState').hidden=$('pause').hidden
 const stopping=active&&!targets.length&&!scope.some(pendingJob)
 if(!$('backgroundState').hidden)$('backgroundState').textContent=stopping?'Finishing the batch…':mobile?
  'Rendering in the background. You can leave the app.'+(account.savedKey()===account.value()?'':' Save your key before the next run for restart recovery.'):
  'Docker is rendering. You can close this tab.'
 meter($('meter'),[...jobs,...shared])
 $('statusLine').textContent=stopping?'Finishing the batch…':running||serverBusy?(directIds?$('directMessage').textContent:'●  Rendering · '+$('summary').textContent):''
 if(!$('history').hidden&&localSnapshot!==completedSnapshot())historyView()
 if(!$('output').children.length)$('emptyGallery').hidden=false;else $('emptyGallery').hidden=true
}
function draftSeeds(){
 const text=$('shotSeeds').value.trim()
 if(!text)return
 const values=text.split(',').map(v=>v.trim()?Number(v):null)
 if(values.length>count()||values.some(v=>v!==null&&(!Number.isSafeInteger(v)||v<0)))throw Error('Use one whole seed per shot, separated by commas. Leave a slot blank for a fresh seed.')
 return values
}
function validateSize(params){
 if(!params||params.sizePreset||params.width==null&&params.height==null)return
 if(![params.width,params.height].every(v=>Number.isSafeInteger(v)&&v>0))
  throw Error('Choose a resolution or enter positive whole numbers for both width and height.')
}
async function enqueue(direct=false){
 const uids=[]
 const action=direct?'Run now · ':'Queue '
 const mode=$('mode').value,n=Number($('copies').value)
 if(!Number.isInteger(n)||n<1||n>100)throw Error('Choose 1–100 copies per addition.')
 if(sequence()&&!$('durationEditor').hidden)throw Error('Apply or cancel the custom duration first.')
 const visualStyle=visual.snapshot()
 let params={},model,media='video',singlePrompt
 let refs=referenceDraft().map(({tag,file,seconds,kind,role,timeline,start})=>({tag,file,name:file.name,seconds,kind,role,...(timeline?{timeline,start}:{})}))
 const {shots,identity,personas,personaText}=mode==='workflow'?{shots:[''],identity:'',personas:[],personaText:''}:prepareCast(texts(),sequence()?$('identity').value.trim():'',refs)
 protection.check({mode,model:picked()?.id,media:picked()?.mediaType})
 if(mode==='sequence'){
 model=$('model').value
 if(picked()?.tags?.includes('premium')&&!confirm(action+(shots.length*n)+' H3 renders with subscription billing? These use plan capacity.'))return false
 if(!shots[0])throw Error(whole()?'Describe your video first.':'Describe the first shot.')
 if(!refs.length&&!textVideo())throw Error('Add an image or video, or select Text to video for a prompt alone.')
 for(const a of refs)if(a.kind==='video'&&!a.seconds)a.seconds=await duration(assets.find(x=>x.tag===a.tag).url)
 sourceWindow({refs,shots,promptMode,duration:+$('length').value,model,controlNet:guideSettings()},0)
 if((control()||sourceAsset()||shots.length>12)&&!confirm(action+(shots.length*n)+' separate Sogni renders for '+n+' video'+(n>1?'s':'')+'? Each request can use plan capacity or Spark. Longer jobs need extra storage and time.'))return false
 }else if(mode==='single'){
 const m=catalog.find(x=>x.id===$('pick').value)
 if(!m)throw Error('Choose a model')
 media=m.mediaType;model=m.id;params=JSON.parse($('options').value)
 if(!params||typeof params!=='object'||Array.isArray(params))throw Error('Enter a JSON object')
 protection.check({mode,model,media,params})
 if(coverage(m)==='premium'&&!confirm('Paid model · '+m.name+' × '+n+'. Running this job can spend Premium Spark at Sogni rates. '+(direct?'Generate now?':'Add this paid job to the queue?')))return false
 if(media==='video'&&!isSequence(model)){
  const images=refs.filter(a=>a.kind==='image'),video=refs.find(a=>a.kind==='video'),audio=refs.find(a=>a.kind==='audio')
  const last=/_(flf2v|flfa2v)(_|$)/.test(model)
  if(!params.referenceImageUrls?.length&&(last||/_(i2v|ia2v)(_|$)/.test(model))&&images[0]&&!params.referenceImage&&!params.startingImage)
   params.referenceImage=images[0].tag
  if(!params.referenceImageUrls?.length&&last&&images[1]&&!params.referenceImageEnd)params.referenceImageEnd=images[1].tag
  if(!params.referenceAudioUrls?.length&&/_(a2v|ia2v|flfa2v)(_|$)/.test(model)&&audio&&!params.referenceAudio&&!params.referenceAudioIdentity)
   params.referenceAudio=audio.tag
  if(!params.referenceVideoUrls?.length&&/vsr|_v2v_/.test(model)&&video&&!params.referenceVideo)params.referenceVideo=video.tag
  if(/vsr/.test(model)){
   if(!params.referenceVideo)throw Error('Choose a source video to upscale.')
   delete params.duration;delete params.fps
  }
 }
 if(isSequence(model)){
  // An imported H3 job is one SDK request. Preserve its full prompt, frame
  // count and explicit bindings, including any positions awaiting repair.
  for(const kind of ['image','video','audio']){
   const key=kind==='image'?'referenceImage':kind==='video'?'referenceVideo':'referenceAudio'
   const extra=kind==='image'?'contextImages':key+'s'
   const files=refs.filter(r=>r.kind===kind)
   if(files.length&&!params[key]&&!params[extra]){
    params[key]=files[0].tag
    if(files.length>1)params[extra]=files.slice(1).map(a=>a.tag)
   }
  }
  if(!isControl(model)&&!params.referenceImage&&!params.contextImages?.length&&!params.referenceVideo)
   throw Error('Reattach the original photos or video for this H3 render.')
 }
 if(media==='image'){
  validateSize(params)
  if($('workflow').value==='Reference to image'&&!refs.some(a=>a.kind==='image'))throw Error('Add a reference photo or choose Text to image.')
  const bound=bindImageReferences(model,params,refs,shots[0],personaText,personas)
  params=bound.params;singlePrompt=bound.prompt
 }
 verify(JSON.stringify(params),refs)
 refs=refs.filter(a=>JSON.stringify(params).includes('"'+a.tag+'"'))
 }else{
 params=JSON.parse($('plan').value)
 validateCloud(params,templates.find(t=>t.id===params?.workflowId))
 if(params.input?.steps?.length===1&&params.input.steps[0].toolName==='generate_image')validateSize(params.input.steps[0].arguments)
 shots[0]=params.input?.title||params.workflowId||'Workflow';model='Sogni workflow';media='artifact'
 if(!confirm(action+'this workflow with subscription billing? Starting it authorizes the selected steps. External vendors can charge Premium Spark even with a subscription. Check your plan and models before proceeding.'))return false
 refs=await cloudInputs.prepare(params)
 if(JSON.stringify(params).includes('https://takechain.invalid/'))throw Error('Replace missing workflow media before submitting.')
 }
 await indexInputs(refs)
 const board=sequence()?studioWriter.snapshot(refs):[]
 if(board.length&&plan().some((_,i)=>board.filter(p=>p.clip===i).length+(i&&(continuous()||$('pin').checked)?1:0)>2)&&
   !confirm('More than two keyframes in a clip can cost extra. Continue with this storyboard?'))return false
 const videoMode=sequence()?promptMode:undefined
 const promptIds=await links.promptIds({mode,model,media,params,shots,identity,promptMode:videoMode,duration:sequence()?+$('length').value:undefined})
 const batchId=crypto.randomUUID()
 for(let i=0;i<n;i++){
 const j={batchId,mode,model,media,direction:studioWriter.settings(),board:board.length?board:undefined,disableNSFWFilter:filterOff(),videoResolution:sequence()?videoControls.resolution():undefined,workflowName:media==='image'?$('workflow').value:undefined,promptIds,promptMode:videoMode,literalTags:mode==='single'&&literalTags.length?literalTags:undefined,seeds:sequence()?draftSeeds():undefined,controlNet:guideSettings(),personas,personaText,singlePrompt,visualStyle,duration:sequence()?+$('length').value:undefined,
 square:$('shape').selectedIndex===2,genre:$('genre').value,writerNotes:$('writerNotes').value,created:Date.now(),assistantModel:$('llm').value,assistantStyle:$('style').value,paid:mode==='single'&&coverage(catalog.find(m=>m.id===model))==='premium',params,id:++seq,uid:crypto.randomUUID(),shots,identity,refs,continuous:continuous(),smooth:mode==='sequence'?$('smooth').checked:undefined,pin:mode==='sequence'&&!control()&&!textVideo()&&(continuous()||$('pin').checked),portrait:$('shape').selectedIndex===1,files:[],completed:0,state:'Waiting'}
 protection.check(j)
 uids.push(j.uid)
 await saveJob(j)
 }
 note(direct?'':n+' saved to the queue.');draw();if(!direct&&!running)tab('queueTab');return uids
}
async function saveJob(j){
 if(mobile){jobs.push(j);try{await store()}catch(e){jobs.pop();throw e}}
 else{
 const form=new FormData();form.append('job',JSON.stringify(j,(k,v)=>k==='file'?undefined:v))
 for(const [index,asset] of j.refs.concat(j.board||[]).entries()){
  if(!asset.timeline){form.append('asset'+index,asset.file);continue}
  note('Saving the source MP4 to Docker…')
  const response=await fetch('/source/'+j.uid,{method:'POST',headers:{'x-takechain':'1'},body:asset.file})
  if(!response.ok)throw Error((await response.json()).error||'Source upload failed.')
 }
 await server('add',form)
 }
}
let running=false,directIds=null,awaitingDocker=false
// Scope immediate generation to the persisted copies just created, including
// after Docker replaces the in-memory queue with a fresh status response.
function showDirectProgress(){
 const panel=$('directProgress')
 panel.hidden=!directIds
 if(!directIds)return
 const selected=[...visibleJobs(),...transfers].filter(j=>directIds.has(remoteId(j)))
 if(selected.some(j=>j.handoff)||selected.length!==directIds.size){
  if(transfers.length||awaitingDocker){$('directMessage').textContent='Checking Docker…';$('directLink').textContent='View queue';$('directLink').onclick=()=>tab('queueTab');return}
  directIds=null;panel.hidden=true;return
 }
 awaitingDocker=false
 meter($('directMeter'),selected)
 const unfinished=selected.filter(pendingJob)
 const step=unfinished.find(j=>j.phase)
 const complete=selected.every(j=>j.state==='Done'&&(!j.linked||j.output))
 const active=running||serverBusy||unfinished.some(j=>j.linked&&['Generating','Saving','Exporting','Waiting'].includes(j.state))
 const included=selected.filter(j=>j.state!=='Canceled')
 const completed=included.reduce((n,j)=>n+j.completed,0)
 const total=included.reduce((n,j)=>n+j.shots.length,0)
 $('directMessage').textContent=complete?'Saved to Gallery':!unfinished.length&&selected.some(j=>j.linked&&j.state==='Done'&&!j.output)?'Syncing Docker result…':!unfinished.length?batchResult(selected):selected.some(j=>j.approval)?'Review the cost in Queue.':active?
  (completed===total?'Saving…':step?progressLabel(step):'Generating · '+completed+' of '+total+' renders complete'):
  $('msg').textContent||'Check the job in Queue.'
 $('directLink').textContent=complete?'View gallery':'View queue'
 $('directLink').onclick=()=>tab(complete?'gallery':'queueTab')
}
$('add').onclick=()=>lock(()=>enqueue())
$('generateNow').onclick=()=>lock(()=>batch(true))
$('pause').onclick=()=>{if(mobile){paused=true;Takechain.pauseQueue?.();void runRecord('delete').catch(()=>{})}else server('pause').catch(e=>status(safe(e)));$('pause').textContent='Pausing…'}
window.tcQueuePulse=pulseQueue
function reconnecting(){
 logEvent('reconnect')
 status('Waiting for a connection · will retry automatically')
 Takechain.progress($('msg').textContent)
}
async function batch(direct=false,collect=null,remaining=null){
 if(makingSheet||previewing)return flash('Finish the current preview first.')
 if(running||serverBusy)return
 const apiKey=key()
 // Start while the user action is still in the foreground, before preflight,
 // model checks or copying references can move us past Android's start window.
 if(mobile&&Takechain.beginQueue){
  const token=crypto.randomUUID()
  if(!Takechain.beginQueue(token))throw Error('Keep Takechain open and start the queue again. Android could not start background processing.')
  return withService(token,()=>prepareBatch(apiKey,direct,collect,token,remaining))
 }
 return prepareBatch(apiKey,direct,collect,null,remaining)
}
async function withService(token,operation){
 let result=''
 try{result=await operation()||''}
 catch(e){result='Queue needs attention. Open Takechain to review.';throw e}
 finally{
  try{await runRecord('delete')}finally{Takechain.endQueue(token,result)}
 }
}
async function prepareBatch(apiKey,direct,collect,token,remaining){
 if(remaining){
  if(!mobile||remaining.some(j=>!jobs.includes(j)||!pendingJob(j)||j.batchId!==remaining[0].batchId))throw Error('The queue changed. Check the selected jobs.')
  remaining.forEach(j=>protection.check(j))
  const warning=remaining.some(j=>j.pendingSubmission&&!j.projectId&&!j.remote)?
   'A submission has no saved ID. Check History first. Continuing could duplicate that render. ':''
  const cost=remaining.some(j=>j.paid)?' This includes paid jobs using Premium Spark.':''
  if(!confirm(warning+'Resume only these '+remaining.length+' unfinished video(s)? Completed clips stay in place.'+cost))return
 }
 else if(collect)protection.check(collect)
 else if(direct||!jobs.some(pendingJob))protection.check({mode:$('mode').value,model:picked()?.id,media:picked()?.mediaType})
 else for(const j of jobs)if(pendingJob(j))protection.check(j)
 await protection.verify(apiKey)
 let verifiedAt=Date.now()
 directIds=null;awaitingDocker=false;note('')
 if(remaining)directIds=new Set(remaining.map(j=>j.uid))
 else if(collect)directIds=new Set([collect.uid])
 else if(direct){
  const uids=await enqueue(true)
  if(!uids)return
  directIds=new Set(uids)
 }else{
  if(jobs.some(j=>j.paid&&pendingJob(j))&&!confirm('Run the marked paid jobs using Premium Spark?'))return
  if(jobs.some(j=>j.state==='Interrupted'||j.state==='Stopped')&&!confirm('Resume this batch? Saved Sogni IDs will be checked first. Check History for any jobs without an ID before retrying.'))return
  if(!jobs.some(pendingJob)&&!await enqueue())return
 }
 const work=jobs.filter(j=>pendingJob(j)&&(!direct||directIds.has(j.uid)))
 for(const j of work)if(pendingJob(j))protection.check(j)
 if(direct&&work.length!==directIds.size)throw Error('The queue changed. Review it before running.')
 await profileReady
 if(apiKey!==account.value())throw Error('Account changed. Review the queue before running.')
 pendingLearning(work)
 $('pause').textContent='Pause after current shot'
 if(!mobile){
 if(direct)await server('run-selected',JSON.stringify({uids:[...directIds]}),apiKey)
 else await server('run',null,apiKey)
 return
 }
 await pairing.ready
 const fresh=j=>j.state==='Waiting'&&!j.completed&&!j.projectId&&!j.pendingSubmission&&!j.remote
 if(pairing.renderOnDocker()&&!collect&&work.some(fresh)){
  if(!work.every(fresh))throw Error('Resume existing jobs on this phone separately or use Generate now for a new Docker render.')
  awaitingDocker=true
  try{
   const result=await handoff.send(work,apiKey,()=>pairing.renderOnDocker()&&account.value()===apiKey)
   if(!result)awaitingDocker=false
   return result
  }catch(e){awaitingDocker=false;throw e}
 }
 if(token){
  const saved=await selection(token,work,account.savedKey()===apiKey?apiKey:'',direct,protection.enabled())
  // A manually resumed, previously stopped job is now approved. Preserve
  // uncertain submissions until their explicit submission boundary.
  for(const job of work)if(['Paused','Stopped'].includes(job.state))job.state='Interrupted'
  await store()
  await runRecord('put',saved)
  if(saved.owner&&Takechain.armQueue&&!Takechain.armQueue(token))throw Error('Could not save the background run. Check storage and resume.')
  logEvent('batch_start',work.length,work.reduce((n,j)=>n+j.shots.length-j.completed,0))
 }
 return runMobile(work,apiKey,verifiedAt,direct,token)
}
async function runMobile(work,apiKey,verifiedAt,direct,token){
 if(!token)Takechain.background(true,'Preparing your batch')
 let client,current
 try{
 paused=false;running=true;activeRun=new QueueRun(work)
 current=work.find(pendingJob)
 if(current){current.phase='Connecting to Sogni';current.error=null;current.percent=null}
 draw()

 for(const j of work){
 if(!pendingJob(j))continue
 if(paused)break
 current=j
 const signal=activeRun.begin(j)
 try{
 while(j.completed<j.shots.length&&!paused){
 protection.check(j)
 if(j.mode!=='workflow'&&(!client||client.apiClient?.socket?.isConnected===false)){
  client?.dispose?.()
  client=await retryRead(async()=>{
   try{return await connected(SogniClient.createInstance({apiKey,appId:'takechain-'+crypto.randomUUID(),appSource:'takechain'}),signal)}
   catch(e){
    if(/network|did not connect|connection|socket|timeout|failed to fetch/i.test(e.message)&&![401,403].includes(e.status))e.retryable=true
    throw e
   }
  },reconnecting,signal)
 }
 if(protection.enabled()&&Date.now()-verifiedAt>=60000){
  await retryRead(()=>protection.verify(apiKey),reconnecting,signal)
  verifiedAt=Date.now()
 }
 signal.throwIfAborted()
 if(paused)break
 if(account.value()!==apiKey)throw Error('Account changed. Check Queue before resuming.')
 const i=j.completed
 j.phase=null;j.error=null;j.percent=null;j.state='Shot '+(i+1)+' of '+j.shots.length;draw();status('Job '+j.id+' · '+j.state)
 Takechain.progress($('msg').textContent)
 // Decoding the previous frame or trimming a reference is safe to repeat.
 // Mark an ambiguous submission only at the network boundary.
 const markSubmitting=async()=>{j.pendingSubmission=true;await store()}
 if(j.mode==='workflow'||j.media==='text')await markSubmitting()
 else await store()
 const previousFrame=()=>{
  const lengths=sequencePlan(j)
  return frame(j.files[i-1],lengths[i-1]+timeline(j,lengths)[i-1]/24,true)
 }
 const blob=await render(j,i,client,previousFrame,store,apiKey,cutReference,fetch,(phase,percent)=>{
  if(signal.aborted||j.phase===phase&&j.percent===percent)return
  j.phase=phase;j.percent=percent
  if(phase==='Submitting to Sogni')logEvent('shot_submit',j.id,i+1,j.shots.length)
  else if(phase==='Checking previous submission')logEvent('shot_resume',j.id,i+1,j.shots.length)
  else if(/Reconnecting|Retrying download/.test(phase))logEvent('reconnect')
  status('Job '+j.id+' · '+progressLabel(j))
  Takechain.progress($('msg').textContent)
  draw()
 },signal,markSubmitting)
 signal.throwIfAborted()
 account.generation(apiKey)
 j.pendingSubmission=false;j.phase=null;j.percent=null;j.files.push(blob);j.completed++;if(j.projectId)(j.projectIds??=[]).push(j.projectId);j.projectId=null;await store()
 logEvent('shot_saved',j.id,j.completed,j.shots.length)
 signal.throwIfAborted()
 if(j.mode==='sequence')draw()
 }
 if(j.completed<j.shots.length){j.state='Paused';await store();break}
 j.state='Exporting';draw();Takechain.progress('Saving job '+j.id)
 const result=j.mode==='sequence'?await join(j.files,sequencePlan(j),{signal,smooth:j.smooth!==false,offsets:timeline(j,sequencePlan(j)),continuous:j.continuous}):j.files[0]
 signal.throwIfAborted()
 j.state='Saving';draw()
 j.ext=extension(result.type,j.media)
 if(['mp4','webm'].includes(j.ext)&&!await save(result,'Takechain-'+j.uid+'.'+j.ext))throw Error('Gallery save failed. Free space and resume.')
 j.output=result
 if(j.mode!=='sequence'||j.shots.length===1)j.files=[]
 j.finished=Date.now();j.state='Done'
 try{await store()}catch(e){
  if(e.name!=='QuotaExceededError'||!j.files.length)throw e
  // The final movie takes priority. Queue can still play its shot ranges.
  j.files=[]
  await store()
 }
 logEvent('job_saved',j.id,j.completed,j.shots.length)
 pendingLearning();draw()
 }catch(e){if(!signal.aborted)throw e}
 }
 status(work.every(j=>j.state==='Done')?(direct?'Saved to Gallery':'Batch complete · videos saved to Movies/Takechain'):batchResult(work))
 return batchResult(work)
 }catch(e){
 if(activeRun.connection.signal.aborted){status(batchResult(work));return batchResult(work)}
 if(!current||!pendingJob(current))current=work.find(pendingJob)
 if(current){logEvent('render_error');current.state='Stopped';current.phase=null;current.percent=null;current.error=safe(e).replace(/https?:\/\/\S+/g,'[link]');await store()}throw e}
 finally{activeRun=null;running=false;if(!token)Takechain.background(false,'');client?.dispose?.()}
}
// The native service can start us after Android reclaimed the whole process,
// or reattach to a document already initializing in a newly opened Activity.
function recoverQueue(){
 if(!mobile||!initialized||!Takechain.recoverQueue)return
 const token=Takechain.recoverQueue()
 if(!token)return
 if(busy||running){Takechain.endQueue(token,'Check the queue before resuming.');return}
 return lock(()=>withService(token,async()=>{
  const saved=await runRecord('get')
  const key=account.savedKey()
  const work=await recoverSelection(saved,token,jobs,key,protection.enabled())
  directIds=saved.direct?new Set(saved.ids):null
  if(!work.some(pendingJob))return batchResult(work)
  for(const j of work)if(pendingJob(j))protection.check(j)
  logEvent('batch_recover',work.filter(pendingJob).length,work.reduce((n,j)=>n+(pendingJob(j)?j.shots.length-j.completed:0),0))
  await retryRead(()=>protection.verify(key),reconnecting)
  if(account.value()!==key||account.savedKey()!==key)throw Error('Account changed. Check the queue.')
  pendingLearning(work)
  return runMobile(work,key,Date.now(),saved.direct,token)
 }))
}
window.tcRecoverQueue=recoverQueue
$('run').onclick=()=>lock(batch)
setupLocalJoin({lock,readMetadata,join,show,save,mobile})
function showFilter(){
 const off=filterOff()
 $('contentFilter').checked=$('nsfwMode').checked=off
 visionStatus()
 $('filterState').textContent=off?'Sensitive content filter off requested':'Sensitive content filter on'
}
showFilter()
$('nsfwMode').onchange=$('contentFilter').onchange=event=>{
 if(!setFilterOff(event.target.checked))flash('Preference changed for this session only.')
 showFilter()
 draw()
}
window.addEventListener('storage',e=>{
 if(e.key===filterKey||e.key===null){showFilter();draw()}
})
async function init(){
 $('generateNow').disabled=$('add').disabled=$('run').disabled=true
 // Make Create and Models usable before restoring the queue or account.
 // Until the worker confirms its spending policy, show only included models.
 if(!mobile)catalogUI.setProtection(true)
 $('tool').replaceChildren(...tools.map(n=>new Option(n,n)))
 catalogLoaded(bundledModels)
 const initial=picked()
 await account.ready
 await profileReady
 if(!mobile){
  const state=await server('status')
  if(state.loginRequired)void accessControls(account)
  if(!protection.enabled()){
   catalogUI.setProtection(false)
   if(picked()===initial&&$('models').hidden&&!hasDraftText()&&!assets.length)catalogUI.useDefault('video')
  }
 }
 await startLibrary()
 personaOptions()
 if(mobile){await restore();pendingLearning();navigator.storage?.persist?.().catch(()=>{})}
 workspace=setupDeviceWorkspace({mobile,jobs,onChange:onWorkspaceChange,backups:phoneBackups,
  history:historyExchange(()=>({wallet:historyWallet,epoch:historyGeneration}),rows=>{
   const known=new Set(remote.map(row=>row.uid))
   const incoming=rows.map(projectRecord).filter(row=>!known.has(row.uid))
   if(incoming.length)mergeAccount(incoming)
  })})
 if(mobile)handoff=setupHandoff({workspace,jobs,transfers,store,draw,status:text=>{
  status(text);note(text)
  if(text.includes('can close'))flash(text)
 }})
 else window.addEventListener('workspaceupdated',()=>{
  // A paired phone may have started the worker since our last local action.
  if(!serverBusy&&!busy)void server('status').catch(()=>{})
 })
 pairing=setupPairing(()=>Promise.all([library?.refresh(),saved.refresh()]).then(personaOptions),vault,workspace)
 if(!mobile){
 const poll=async()=>{try{if(!busy&&serverBusy)await server('status')}catch{status('Reconnecting to Docker…')}finally{setTimeout(poll,1700)}}
 setTimeout(poll,1700)
 }
 initialized=true
 void writerWorkspace.restore(profile,account.value())
 draw()
 void recoverQueue()
}
const icons={
 upload:'M12 15V3m-5 5 5-5 5 5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
 folder:'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7ZM3 10h18',
 more:'M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2M12 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2M19 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
 focus:'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
 shield:'M12 2 3.5 5v6c0 5.3 3.8 9 8.5 11 4.7-2 8.5-5.7 8.5-11V5L12 2zM8 12l3 3 5-6',
 play:'M6 4a1 1 0 0 1 1.5-.86l13 8a1 1 0 0 1 0 1.72l-13 8A1 1 0 0 1 6 20z',
 bookmark:'M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4zM9 9h6M12 6v6',
 collection:'M4 5v14M8 5v14M12 5v14M16 6l4 12',
 backup:'M5 16a4 4 0 0 1-.5-7.97 7.5 7.5 0 0 1 14.3-.6A4.5 4.5 0 0 1 19 16M12 10v11M8 17l4 4 4-4',
 settings:'M10 2h4l.6 2.6 2 .9 2.4-1.2 2.4 3.6-1.9 1.9.2 2.2-.2 2.2 1.9 1.9-2.4 3.6-2.4-1.2-2 .9L14 22h-4l-.6-2.6-2-.9L5 19.7l-2.4-3.6 1.9-1.9-.2-2.2.2-2.2-1.9-1.9L5 4.3l2.4 1.2 2-.9zM8.6 12a3.4 3.4 0 1 0 6.8 0 3.4 3.4 0 1 0-6.8 0',

 plus:'M12 3v18M3 12h18',person:'M8 7a4 4 0 1 0 8 0 4 4 0 1 0-8 0M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
 queue:'M9 6h12M9 12h12M9 18h8M3 6h1M3 12h1M3 18h1',
 layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 film:'M3 4h18v16H3zM7 4v16M17 4v16M3 9h4m-4 6h4M17 9h4m-4 6h4',
 image:'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M14 8h.01',
 audio:'M3 10v4m4-8v12m5-16v20m5-15v10m4-7v4',
 spark:'M10 4c0 6 3 8 8 9-5 1-8 3-8 9-1-6-3-8-8-9 5-1 7-3 8-9zM19 2v6m-3-3h6',
 branch:'M3 4h6v6H3zM15 14h6v6h-6zM6 10v7h9M9 7h9v7',
 pen:'M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4',
 clock:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v6l4 2'
}
let restoring,missingInputs=[],literalTags=[]
let timer,remote=[],historyKey='',historyWallet='',historyClient,historyGeneration=0,historySync=null,mediaFilter='all',localSnapshot=''
const activePreviews=new Map()
function closePreview(uid){
 const preview=activePreviews.get(uid)
 if(!preview)return
 preview.controller.abort()
 preview.panel.remove()
 activePreviews.delete(uid)
}
function closeAllPreviews(){
 for(const uid of activePreviews.keys())closePreview(uid)
}
function flash(msg){clearTimeout(timer);$('feedback').textContent=msg;timer=setTimeout(()=>$('feedback').textContent='',4600)}
let previousTab='create'
function tab(name){
 resetPlayback()
 layout?.show(name)
 if(name!=='settings'){
  $('adminChange').open=false
  $('adminForm').reset()
 }
 if(name!=='history'){restoring?.abort();closeAllPreviews();resetHistoryPreviews()}
 if(name==='settings'){
  const from=document.querySelector('main>section:not([hidden])')?.id
  if(from&&from!=='settings')previousTab=from
 }
 for(const section of document.querySelectorAll('main>section'))section.hidden=section.id!==name
 for(const b of document.querySelectorAll('[data-tab]')){b.classList.toggle('selected',b.dataset.tab===name);b.setAttribute('aria-current',b.dataset.tab===name?'page':'false')}
 if(['history','queueTab','gallery'].includes(name)&&workspace?.active())workspace.changed()
 if(name==='history'){
  historyView()
  if(account.value())void syncHistory()
 }
 if(name==='create')personaOptions()
 if(name==='models')catalogUI.open()
 if(name==='gallery'&&$('assetLibrary').open)void vault.refresh()
 if(name!=='settings')pairing?.hide()
 backup?.visible(name)
 window.scrollTo(0,0)
}
function openKey(){tab('settings');$('key').focus()}
function headline(){
 sourceDisplay()
 const mode=$('mode').value
 const m=picked()
 if(catalogUI&&(m||mode==='workflow'))catalogUI.sync(m,mode==='workflow'?$('tool').value:'')
 const count=+$('copies').value||1
 $('batchHint').textContent=count>1?count+' copies':''
 const renders=count*plan().length
 $('draftSummary').textContent=count+' '+(mode==='workflow'?'workflow':m?.mediaType||'video')+(count>1?'s':'')+(sequence()?' · '+fmt(+$('length').value)+(renders>1?' · '+renders+' renders':''):'')
}
function modelFields(){
 const type=catalog.find(m=>m.id===$('pick').value)?.mediaType
 $('dimensions').hidden=type!=='image';$('timing').hidden=!['audio','video'].includes(type)||/vsr/.test($('pick').value)
 let v;try{v=JSON.parse($('options').value)}catch{return}
 for(const id of ['width','height'])$(id).value=v?.[id]??''
 const seconds=type==='video'?videoSeconds($('pick').value,v):v?.duration
 $('seconds').value=seconds??''
 const hint=$('frameHint')
 hint.hidden=type!=='video'||!v?.frames||!!v?.duration
 if(!hint.hidden)hint.textContent=seconds?'Using '+v.frames+' frames. Edit seconds to change the length.':'The original frame rate is unknown. The saved frame count will be used.'
 if(type==='image')syncImageSize()
 videoControls?.sync()
}
// A model selector and an editable prompt are independent. Some cloud
// tools accept only a source, others only text, and templates own their fields.
function syncHostedSize(plan){
 const steps=plan?.input?.steps
 const sizing=steps?.length===1&&steps[0]?.toolName==='generate_image'&&steps[0]?.arguments
 if(!sizing){
  if($('dimensions').parentElement!==$('browser'))$('timing').before($('dimensions'))
  return
 }
 $('cloudInputs').before($('dimensions'))
 $('dimensions').hidden=false
 for(const name of ['width','height'])$(name).value=sizing[name]??''
 syncImageSize()
}
function writeHostedSize(changes,quick=true){
 try{
  const plan=JSON.parse($('plan').value),args=plan.input.steps[0].arguments
  Object.assign(args,changes)
  delete args.sizePreset
  $('plan').value=JSON.stringify(plan,null,2)
  if(quick)syncHostedSize(plan)
 }catch{flash('Correct the workflow JSON first.')}
}
let hostedText=false
function showPromptFields(){
 const hosted=$('mode').value==='workflow'
 $('hostedPrompt').hidden=!hosted||!hostedText
 $('director').hidden=hosted&&!hostedText
 $('promptTitle').textContent=hosted?'Instructions':'Prompt'
}
function cloudFields(){
 let p;try{p=JSON.parse($('plan').value)}catch{return}
 if(!p||typeof p!=='object')return
 const {step,args,key}=workflowTarget(p)
 const name=step?.toolName,template=templates.find(t=>t.id===p.workflowId)
 const options=cloudOptions[name]||[]
 const m=args?.[cloudModelKey(name)]||args?.model||''
 hostedText=!!args&&!template&&typeof args[key]==='string'
 $('cloudFields').hidden=!args||(!options.length&&!m)
 showPromptFields()
 $('cloudModel').replaceChildren(new Option('Workflow default',''),...[...new Set([...options,...(m?[m]:[])])].map(x=>new Option(x,x)))
 $('cloudModel').value=m
 showCloudCost()
 $('cloudModel').disabled=!options.length&&!m
 $('brief').value=hostedText?args[key]:''
 syncHostedSize(p)
 const timed=timedStep(p)
 $('cloudTiming').hidden=!timed
 $('cloudTiming').querySelector('label').textContent=timed?.toolName==='extend_video'?'Seconds to add':'Seconds'
 $('cloudSeconds').value=timed?videoSeconds(timed.arguments.videoModel,timed.arguments)??'':''
 cloudInputs(p,template)
 videoControls?.sync()
 $('advancedPlan').open=!!(p.input?.steps?.length>1||!template&&(!step||!options.length&&!$('cloudInputs').childElementCount))
}
function showCloudCost(){
 catalogUI.cloudStatus($('tool').value)
 const id=$('cloudModel').value
 $('cloudCost').textContent=id?'Selected model · '+badgeText(hostedCoverage(id),'')+'. Other steps may cost extra.':'Check the workflow estimate before approving charges.'
}
function editPlan(event){
 showCloudCost()
 try{
  const p=JSON.parse($('plan').value),{step,args:a,key}=workflowTarget(p)
  if(event?.target===$('cloudModel')){
   videoControls?.cloudChange(p,step,$('cloudModel').value)
   selectCloudModel(p,step,$('cloudModel').value)
   syncHostedSize(p)
   cloudInputs(p)
  }else if(hostedText)a[key]=$('brief').value
  $('plan').value=JSON.stringify(p,null,2)
  if(event?.target===$('cloudModel'))videoControls?.sync()
 }catch{flash('Correct the workflow JSON first.')}
}
// Saved prompts carry editable text, not the rendered SDK request or references.
function promptDraft(){
 const mode=$('mode').value
 let style
 try{style=visual.snapshot()}catch{} // Invalid style notes do not prevent saving the scene.
 if(mode==='workflow')return {media:'workflow',shots:[$('brief').value],active:0,style}
 if(!sequence())return {media:$('kind').value||'text',shots:[$('s0').value],active:0,style}
 return {media:'video',shots:promptValues(),promptMode:whole()?'whole':undefined,
  duration:+$('length').value,identity:$('identity').value,active:current,style}
}
function applySavedStyle(payload,name,fromEditor=false){
 let prior
 try{prior=visual.snapshot()}catch{}
 if(!fromEditor&&($('visualNotes').value.trim()||prior)&&
   (prior?.basePrompt!==payload.basePrompt||prior?.preset!==payload.preset||prior?.strength!==payload.strength||prior?.notes!==payload.notes)&&
   !confirm('Replace the current style with “'+name+'”? Your prompt will stay the same.'))return false
 visual.restore({...payload,customName:name})
}
function applySavedPrompt(p,append,entry){
 const workflow=$('mode').value==='workflow'
 const full=Number.isInteger(p.duration)
 const target=workflow?$('brief'):fields[current+1]
 const withStyle=!append&&!!p.style
 const changeLook=withStyle&&($('visualNotes').value.trim()||$('looks').querySelector('[aria-pressed=true]')?.dataset.look!=='none')
 if(withStyle&&!full&&$('visualStyle').hidden)throw Error('This prompt includes a visual style. Use an image or video workflow, or append just the text.')
 if(full){
  if(shotPlan(p.duration).length!==p.shots.length)throw Error('The saved shots no longer match the sequence length.')
  const model=catalog.find(x=>x.id===$('model').value&&longModel(x.id))||catalogUI.text()||catalogUI.initial()
  if(!model||!longModel(model.id))throw Error('No H3 video model is available in the current catalog.')
  if((!sequence()||changeLook||hasDraftText())&&
   !confirm((sequence()?'Replace the current sequence':'Switch to H3 and replace the current draft')+' with the saved shots, timing and continuity notes'+(withStyle?' and style':'')+'? Attached references stay in place.'))return false
  if(!sequence())choose(model)
  restoreMode(p.promptMode)
  $('shotSeeds').value=''
  fields.slice(1).forEach((field,i)=>field.value=p.shots[i]||'')
  $('identity').value=p.identity||''
  current=0
  setTime(p.duration,![15,30,60,120].includes(p.duration))
 }else{
  if(workflow){
   let plan
   try{plan=JSON.parse($('plan').value)}catch{}
   if(!workflowTarget(plan).args)throw Error('Select a workflow with editable instructions first.')
  }
  if(!append&&(target.value.trim()||changeLook)&&
   !confirm('Replace the current prompt'+(withStyle?' and style':'')+'? Other shots and references will stay in place.'))return false
  target.value=append&&target.value.trim()?target.value+'\n'+p.shots[0]:p.shots[0]
  if(workflow)editPlan()
  else showShot(current)
 }
 links.applied(entry,p,append)
 if(withStyle)visual.restore(p.style)
 previous=null;$('undo').disabled=true
 $('writerStatus').textContent=''
 $('notice').textContent=''
 note('')
 const field=full?fields[1]:target
 requestAnimationFrame(()=>field.scrollIntoView({block:'center'}))
}
async function saveHistoryPrompt(j){
 if(busy)return flash('Wait for the current operation to finish.')
 const epoch=historyGeneration
 try{
  const job=j.origin?visibleJobs().find(x=>!x.archiveCopy&&(x.remote===j.id||x.projectIds?.includes(j.id)))||await remoteSettings(j,undefined,false):j
  if(epoch!==historyGeneration||busy)return
  const cloud=job.mode==='workflow'
  const shots=cloud?[workflowText(job.params)]:job.shots
  if(!shots?.some(s=>typeof s==='string'&&s.trim()))return flash('No prompt text is available for this generation.')
  const p={media:cloud?'workflow':job.media||catalog.find(m=>m.id===job.model)?.mediaType||'text',
   shots:[...shots],style:job.visualStyle}
  if(job.mode==='sequence'){
   if(job.promptMode==='whole')p.promptMode='whole'
   p.duration=job.duration??shots.length*15
   p.identity=job.identity||''
  }
  const info=details({...job,origin:undefined})
  const render=j.origin==='remote'?renderIndex(j.record)[0]:undefined
  const resultId=job.origin?j.uid+(render?'/'+render:''):job.uid
  links.remember(j,{...info,id:resultId})
  saved.savePrompt(p,{resultId,model:info.model,media:info.media})
 }catch(e){if(epoch===historyGeneration)flash(safe(e))}
}
let capture,previewing=false
async function analyzeCapture(options){
 const apiKey=account.value()
 if(!apiKey)throw Error('Enter your Sogni key in Settings before matching a style.')
 try{
  const notes=await analyzeStyle({...options,apiKey,model:$('llm').value})
  options.signal.throwIfAborted()
  return notes
 }catch(err){throw Error(safe(err))}
 finally{account.generation(apiKey)}
}
async function testCapture({notes,direction,signal}){
 const apiKey=account.value(),epoch=historyGeneration
 const current=()=>historyGeneration===epoch&&account.value()===apiKey&&!signal.aborted
 if(!apiKey)throw Error('Enter your Sogni key in Settings before testing a style.')
 if(previewing||busy||makingSheet)throw Error('Wait for the current operation to finish.')
 signal.throwIfAborted()
 const off=filterOff()
 previewing=true
 try{
  protection.controls()
  await protection.preview(apiKey)
  let preview
  if(mobile){
   Takechain.background?.(true,'Testing your style')
   const res=await fetch('style-stock.webp',{signal,redirect:'error'})
   if(!res.ok)throw Error()
   preview=await createStyleTest(SogniClient,apiKey,direction?{direction}:notes,await res.blob(),current,off)
  }else{
   const res=await fetch('/style-test',{method:'POST',headers:{'x-takechain-filter':off?'off':'on','x-takechain':'1',...protection.headers(),'api-key':apiKey,'Content-Type':'application/json'},
    body:JSON.stringify(direction?{direction}:{notes}),redirect:'error',cache:'no-store',signal})
   if(!res.ok)throw Error()
   preview=await res.blob()
  }
  if(!current())throw Error()
  return preview
 }catch{
  signal.throwIfAborted()
  throw Error('Style test unavailable. Check your plan and Sogni History before retrying.')
 }finally{
  previewing=false
  protection.controls()
  account.generation(apiKey)
  if(mobile)Takechain.background?.(false,'')
 }
}
async function saveCapture(options,image){
 const {style}=await saveCapturedStyle(options)
 await bikes.remember(style.payload,image).catch(()=>{})
 visual.restore({...style.payload,customName:style.name})
 await saved.refresh()
 visual.prompt()
}

let learning,links,reverse,teaching,profile='device',profileReady=Promise.resolve()

// Store only a domain-separated fingerprint in the local learning database.
// Invalidate the previous identity synchronously, even on rapid key edits.
async function changeProfile(){
 const epoch=historyGeneration,k=account.value()
 profile=''
 writerWorkspace.reset()
 void learning.refresh()
 links.changeAccount()
 reverse.cancel()
 teaching?.clear()
 capture?.cancel()
 if($('savedDialog').open)$('savedClose').click()
 let next='device'
 if(k){
  try{
   const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('Takechain learning v1\0'+k))
   next=Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
  }catch{next=''}
 }
 if(epoch!==historyGeneration)return
 profile=next
 if(initialized)void writerWorkspace.restore(profile,k)
 await learning.refresh()
 if(epoch!==historyGeneration)return
 pendingLearning()
 for(const row of $('output').querySelectorAll('[data-uid]')){
  row.querySelector('.learningRating')?.remove()
  const j=jobs.find(x=>x.uid===row.dataset.uid)
  if(j)rate(row,j)
 }
 if(!$('history').hidden)historyView()
}
function selectedModel(media){
 if($('mode').value==='workflow'||picked()?.mediaType!==media)return
 return picked()?.id
}
function reverseTarget(media,attach,remake=false){
 let model=picked()
 if(media==='video'){
  if(!model||!isSequence(model.id))model=catalogUI.initial()
  if(remake&&(!model||isControl(model.id)))model=catalog.find(m=>m.id==='minimax-h3-ref2va-fp8_r2v_turbo')||catalog.find(m=>isSequence(m.id)&&!isControl(m.id))
 }else if(attach){
  if(!model||!isEdit(model.id))model=catalog.find(m=>m.id==='qwen_image_edit_2511_fp8')||catalog.find(m=>isEdit(m.id))
 }else if(!model||flow(model)!=='Text to image'){
  model=catalog.find(m=>m.id==='z_image_turbo_bf16')||catalog.find(m=>flow(m)==='Text to image')
 }
 if(!model)throw Error('Refresh the model catalog and try again.')
 return {id:model.id,name:model.name,requiresAttach:media==='video'}
}
async function runReverse(options){
 const apiKey=account.value()
 if(!apiKey)throw Error('Enter your Sogni key in Settings before analyzing.')
 const {targetModel,file,direction,signal}=options
 if(file.size>=(mobile?2:4)*1024**3)throw Error('Use a source under '+(mobile?2:4)+' GiB.')
 const media=file.type==='video/mp4'?'video':'image'
 await profileReady
 const memory=await learning.context({model:targetModel,media,text:direction})
 signal.throwIfAborted()
 try{
  const result=await reverseEngineer({...options,apiKey,model:$('llm').value,memory})
  signal.throwIfAborted()
  await learning.record({id:'reverse/'+crypto.randomUUID(),kind:'reverse',model:targetModel,
   media,text:result.shots.join('\n'),notes:result.identity||result.notes})
  return result
 }finally{account.generation(apiKey)}
}
async function applyReverse(result,options){
 const {media,shots,identity,duration,seconds,width,height}=result
 const video=media==='video',model=options.targetModel,refs=[],warnings=[]
 const board=options.board?.length?options.board:undefined
 if(video&&seconds<2)warnings.push('Attach a photo or a video of at least 2 seconds to generate.')
 else if(options.attach){
  const epoch=historyGeneration,file=await keepFile(options.file)
  if(epoch!==historyGeneration)return false
  const timeline=video&&seconds>4.0001
  refs.push({file,kind:media,name:file.name,tag:'@'+media+'1',role:video?'Character and action':'Composition',
   seconds,timeline,start:timeline?options.start:undefined})
 }
 if(options.look){
  const file=options.look
  refs.push({file,kind:'image',name:'style-reference.jpg',tag:video?'@image1':'@image2',role:'Visual style'})
 }
 if(board)warnings.push(board.length+' edited frame'+(board.length===1?'':'s')+' in Storyboard. Check keyframe costs before rendering.')
 // Preserve the source proportions within practical image-model dimensions.
 const scale=width&&height?Math.min(1536/Math.max(width,height),1024/Math.sqrt(width*height)):0
 const side=n=>scale?Math.max(512,Math.round(n*scale/16)*16):1024
 const params=video?{}:{width:side(width),height:side(height)}
 if(!video&&width&&height&&Math.abs(params.width/params.height/(width/height)-1)>.03)
  warnings.push('The source needs a wider aspect range. Check the custom dimensions before rendering.')
 const item={mode:video?'sequence':'single',fromReverse:true,media,model,shots,identity,duration,board,
  continuous:video&&shots.length>1,pin:video&&shots.length>1&&!isControl(model),
  portrait:height>width*1.1,square:Math.abs(height-width)<=width*.1,params,refs,warnings}
 return !!await reuse(item)
}
function saveReverse({media,shots,identity,duration},options){
 saved.savePrompt({media,shots,...(duration?{duration,identity}:{})},{model:options.targetModel,media})
}
function rate(container,j,file){
 const local=j.origin&&jobs.find(x=>x.state==='Done'&&(x.remote===j.id||x.projectIds?.includes(j.id)))
 const mirror=local&&j.mode!=='workflow'&&local.projectIds?.length===1&&(j.record?.jobs?.length||0)<=1
 const info=mirror?details(local):details(j,file?.id||file?.key)
 if(file)info.media=file.kind
 if(!['video','image'].includes(info.media))return
 if(j.origin&&!mirror&&(!info.model||!info.text)){
  const epoch=historyGeneration
  info.resolve=async()=>{
   const item=await remoteSettings({...j,onlyRender:file?.id},undefined,false)
   if(epoch!==historyGeneration)return
   const learned={...details({...item,origin:undefined}),id:info.id,media:info.media}
   links.remember(j,learned)
   return learned
  }
 }
 learning.mount(container,info)
}
async function loadResult(j,panel,signal){
 const c=await accountClient()
 if(signal.aborted)return
 await showMedia(c,j,panel,signal,
  (id,kind)=>getArchivedResult(j.id,id,signal,c.account?.currentAccount?.walletAddress||historyWallet,j.mode==='workflow',kind),
  (container,file,index)=>{
   rate(container,j,file)
   if(file.id&&j.record?.jobs?.length>1)container.append(button('Reuse result '+(index+1),e=>reuse({...j,onlyRender:file.id},e.currentTarget),'link'))
  })
}
function mountResult(container,j){
 if(j.origin){
  const controller=new AbortController()
  container.append(button('View result',async()=>{
   container.textContent='Loading result…'
   try{await loadResult(j,container,controller.signal)}
   catch{if(!controller.signal.aborted)container.textContent='Could not load result. Refresh History and try again.'}
  }))
  return ()=>controller.abort()
 }
 const info=details(j)
 if(!j.output||!['image','video'].includes(info.media))return
 const el=node(info.media==='image'?'img':'video')
 const url=mobile||j.linked?URL.createObjectURL(j.output):'/gallery/'+j.output
 el.src=url;el.controls=el.playsInline=true;el.preload='metadata';el.loading='lazy'
 container.append(el);rate(container,j)
 return ()=>{el.pause?.();el.removeAttribute('src');if(mobile||j.linked)URL.revokeObjectURL(url)}
}
// Remember new completions even when Docker finishes while the tab is closed.
// The queue never receives a learning profile or any feedback.
function pendingLearning(jobsToRun=[]){
 if(!profile)return
 const name='takechain.pending.'+profile
 try{
  const pending=new Set(JSON.parse(localStorage.getItem(name)||'[]'))
  for(const j of jobsToRun)if(pendingJob(j))pending.add(j.uid)
  if(!pending.size)return
  for(const j of jobs)if(j.state==='Done'&&pending.delete(j.uid))void learning.record(details(j))
  localStorage.setItem(name,JSON.stringify([...pending].slice(-1000)))
 }catch{} // Optional device storage must never prevent a render.
}

// Reset the active medium in place. Reloading the WebView would interrupt
// active work and discard session-only credentials.
function resetCreate(){
 writerWorkspace.dismiss()
 teaching?.clear()
 studioWriter.restore()
 const medium=$('choices').querySelector('.selected')?.dataset.medium||'video'
 links.reset()
 research.clear()
 for(const a of assets)URL.revokeObjectURL(a.url)
 assets.length=attached.length=0
 ids={image:0,video:0,audio:0}
 missingInputs=[];literalTags=[]
 // Detach the hosted file bindings and release any thumbnail URLs.
 cloudInputs.restore({},[])
 cloudInputs({})
 hostedText=false
 for(const id of ['refs','videos','audio','shotSeeds','writerNotes','brief','plan','cloudSeconds'])$(id).value=''
 for(const f of fields)f.value=''
 for(const el of $('create').querySelectorAll('details'))el.open=false
 for(const id of ['pin','smooth','keepAudio','continuous'])$(id).checked=$(id).defaultChecked
 for(const id of ['guide','guideStrength','genre','llm','style','shape'])$(id).selectedIndex=0
 for(const id of ['copies','sourceStart','seconds','width','height','options'])$(id).value=$(id).defaultValue
 for(const id of ['assetmsg','writerStatus','notice','note','timeHint','cutSummary'])$(id).textContent=''
 $('frameHint').hidden=true
 current=0;previous=null;$('undo').disabled=true
 restoreMode('whole')
 $('length').value=30;customDuration=false
 $('minutes').value=0;$('sec').value=30
 videoControls.restore()
 visual.restore()
 directIds=null;showDirectProgress()
 // Rebuild only after clearing references so saved defaults take priority
 // over automatic edit and reference modes.
 catalogUI.useDefault(medium)
 window.scrollTo(0,0)
 flash('Create form reset.')
}
function installUI(){
 setupUpdates()
 layout=studioLayout({$,mobile,assets,tab,flash,lock,addReferences,vault})
 setupDiagnostics()
 observeRequests(logEvent)
 $('create').addEventListener('click',e=>{
  const button=e.target.closest('.hintButton')
  if(!button)return
  const hint=$(button.getAttribute('aria-controls'))
  hint.hidden=!hint.hidden
  button.setAttribute('aria-expanded',String(!hint.hidden))
 })
 setupCreateReset({reset:resetCreate,flash,locked:()=>!initialized||busy||running||serverBusy||makingSheet||previewing||!!restoring})
 for(const el of document.querySelectorAll('[data-icon]'))el.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[el.dataset.icon]+'"/></svg>')
 for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>tab(b.dataset.tab)
 catalogUI=modelBrowser({flash,imageCount:()=>assets.filter(a=>a.kind==='image').length+
  attached.reduce((n,p)=>n+personaImages(p).filter((_,i)=>!p.skip?.includes(i)).length,0),hasCast:()=>attached.length>0,hasReferences:()=>!!(assets.length||attached.length),choose,chooseTool:v=>{$('mode').value='workflow';$('tool').value=v;selectTool();$('mode').onchange()},back:()=>tab('create'),locked:()=>busy})
 setupWorkflowIcons()
 setupImageSize(flash,writeHostedSize)
 videoControls=setupVideoControls(flash,id=>catalog.find(m=>m.id===id&&coverage(m)==='included'),choose)
 $('clearCopies').onclick=async()=>{
  if(!confirm('Clear the temporary reference cache for all accounts on this device? Private background backups stay in place.'))return
  try{await clearCopies();flash('Cleared the temporary reference cache.')}catch{flash('Could not clear recovered references.')}
 }
 protection=spendingProtection({mobile,catalogUI,redraw:draw,account:()=>account,flash,locked:()=>busy||serverBusy||makingSheet||previewing||running})
 $('protectedMode').onclick=()=>{tab('settings');$('spendingPanel').scrollIntoView({block:'center'})}
 $('browseModel').onclick=()=>tab('models')
 $('activeModel').onclick=e=>{
  if(e.target===$('activeModel'))$('browseModel').click()
 }
 $('viewIncluded').onclick=()=>{
  $('includedOnly').checked=true
  tab('models')
  $('allModels').click()
 }
 $('account').onclick=()=>tab('settings')
 $('closeKey').onclick=()=>tab(previousTab)
 account=setupAccount(()=>{
  $('mcpStatus').textContent=$('mcpScript').textContent=''
  backup?.updateControls()
  historyGeneration++
  profileReady=changeProfile()
  closeAllPreviews()
  restoring?.abort()
  historySync?.abort()
  historySync=null
  remote=[]
  historyKey=historyWallet=''
  historyClient?.then(c=>c.dispose?.()).catch(()=>{})
  historyClient=null
  $('sync').disabled=false
  $('historyState').textContent='Enter your key in Settings to load Sogni history automatically.'
  $('query').value=$('lookup').value=''
  $('scope').value='all'
  selectMedia('all')
  if(!$('history').hidden){
   historyView()
   if(account.value())void syncHistory()
  }else{
   $('historyList').replaceChildren()
   resetHistoryPreviews()
  }
 },{onPlan:sub=>{
  catalogUI.updatePlan(sub)
 },stopBackup:()=>backup.stopForKeyChange(),onStored:()=>backup.refresh()})
 setupLiveTest({account,protection,lock,blocked:()=>running||serverBusy||makingSheet||previewing,
  submit:async(j,apiKey)=>{
   j.id=++seq
   protection.check(j)
   await saveJob(j)
   draw()
   tab('queueTab')
   if(account.savedKey()!==apiKey||!protection.enabled())throw Error('Settings changed. Test saved to Queue without starting.')
   await batch(true,j)
  }})
 cloudInputs=setupCloudInputs({key,lock,flash,protection,account,keepFile})
 backup=setupBackup({account,tab,flash,onSaved:()=>{
  if(!$('history').hidden&&account.value()){
   for(const [uid,p] of activePreviews)if(p.signature&&!p.panel.querySelector('video,img'))closePreview(uid)
   historyView()
   void syncHistory()
  }
 }})
 learning=setupLearning({scope:()=>profile,flash})
 teaching=setupTeaching({learning,read:()=>({
  model:picked()?.id,name:picked()?.name,media:sequence()?'video':$('kind').value,
  text:texts()[current]||'',query:texts().join(' '),index:current
 })})
 links=generationLinks({jobs,linked:()=>linkedJobs,remote:()=>remote,learning,scope:()=>profile,mount:mountResult,reuse,label:labelOf,selected:selectedModel})
 reverse=setupReverse({
  connectShot:tools=>setupShotEdit({...tools,request:shotRequest,cut:cutReference,limited:()=>protection.enabled(),save}),
  run:runReverse,apply:applyReverse,save:saveReverse,target:reverseTarget,generate:generateSheet,frame,saveFrame:save,teach:info=>learning.teach(info),locked:()=>busy||makingSheet,flash})
 $('reverseOpen').onclick=()=>reverse.open()
 capture=setupStyleCapture({analyze:analyzeCapture,test:testCapture,save:saveCapture,locked:()=>busy||makingSheet||previewing,flash})
 $('captureStyle').onclick=()=>capture.open()
 saved=savedLibrary({bikes,refreshDefault:visual.refreshDefault,results:links.results,onSave:links.onSave,readPrompt:promptDraft,readStyle:visual.snapshot,
  applyStyle:applySavedStyle,applyPrompt:applySavedPrompt,flash,locked:()=>busy})
 for(const filter of document.querySelectorAll('.historyKinds button'))filter.onclick=()=>{
  selectMedia(filter.dataset.media)
  historyView()
 }
 $('query').oninput=$('scope').onchange=historyView
 $('model').onchange=()=>$('mode').onchange();$('length').addEventListener('change',headline)
 $('options').oninput=modelFields
 for(const [id,k] of [['width','width'],['height','height'],['seconds','duration']])$(id).oninput=()=>{
 if($('mode').value==='workflow'&&id!=='seconds')return writeHostedSize({[k]:$(id).value?+$(id).value:undefined},false)
 try{
  const obj=JSON.parse($('options').value)
  if(id!=='seconds')delete obj.sizePreset
  else if($('kind').value==='video'){delete obj.frames;$('frameHint').hidden=true}
  if($(id).value)obj[k]=+$(id).value;else delete obj[k]
  $('options').value=JSON.stringify(obj,null,2)
 }catch{flash('Correct the advanced options first.')}
 }
 $('cloudSeconds').oninput=()=>{
  try{
   const plan=JSON.parse($('plan').value),args=timedStep(plan)?.arguments
   if(!args)return
   if($('cloudSeconds').value)args.duration=$('cloudSeconds').valueAsNumber
   else delete args.duration
   delete args.frames
   $('plan').value=JSON.stringify(plan,null,2)
  }catch{flash('Correct the workflow JSON first.')}
 }
 $('cloudModel').onchange=$('brief').oninput=editPlan;$('plan').onchange=cloudFields
 $('sync').onclick=()=>{
  if(!account.value())return openKey()
  for(const [uid,p] of activePreviews)if(p.signature&&!p.panel.querySelector('img:not([src])')&&![...p.panel.querySelectorAll('video')].some(v=>!v.paused))closePreview(uid)
  historyView()
  void syncHistory()
  void backup.checkHistory(true)
 }
 $('look').onclick=()=>findById()
 $('mode').onchange();tab('create')
}
const labelOf=j=>j.modelName||catalog.find(m=>m.id===j.model)?.name||j.model||'Sogni project'
function selectMedia(media){
 mediaFilter=media
 for(const b of document.querySelectorAll('.historyKinds button')){
  b.classList.toggle('selected',b.dataset.media===media)
  b.setAttribute('aria-pressed',String(b.dataset.media===media))
 }
}
function accountClient(){
 const k=key()
 if(historyKey!==k||!historyClient){
  historyKey=k
  const pending=SogniClient.createInstance({disableSocket:true,apiKey:k,appSource:'takechain'})
  historyClient=pending
  pending.catch(()=>{if(historyClient===pending)historyClient=null})
 }
 return historyClient
}
function projectRecord(x){
 if(Array.isArray(x.renderIds)&&!x.jobs)x={...x,jobs:x.renderIds.map(id=>({id,status:'jobCompleted'}))}
 const media=mediaKind(catalog.find(m=>m.id===x.modelId)?.mediaType,x.model?.mediaType,x.model?.media_type,x.model?.type,x.mediaType,x.type)||jobKind(x)
    ||(Array.isArray(x.jobs)?x.jobs.map(jobKind).find(Boolean):undefined)||(x.modelId?.startsWith?.('minimax-h3-')?'video':undefined)
 const count=x.renderCount||x.jobs?.length||1
 const desc=count+(count===1?' render':' renders')+' · '+(x.appSource||'Sogni')+(x.renderCount?' · Saved record':'')
 return {record:x,uid:'remote-'+x.id,origin:'remote',id:x.id,model:x.modelId,modelName:x.modelName,finished:x.finishedAt,media,state:x.status||'Completed',shots:[desc],mode:'single',refs:[]}
}
function workflowRecord(x){
 const params=workflowPlan(x),plan=params?.input
 const seconds=Number(x.createTime)
 const finished=seconds>0?(seconds<1e11?seconds*1000:seconds):Date.parse(x.createdAt)||0
 const artifacts=Array.isArray(x.artifacts)?x.artifacts.map((f,index)=>f&&({...f,index:f.index??index})).filter(Boolean):[]
 const kinds=artifacts.map(jobKind)
 const lastTool=plan?.steps?.at(-1)?.toolName||''
 const media=kinds.find(m=>['image','video'].includes(m))||mediaKind(x.mediaType,x.media_type)||
  (/video|animate_photo/i.test(lastTool)?'video':/image/i.test(lastTool)?'image':undefined)
 return {withheld:!!restricted(x),uid:'workflow-'+x.workflowId,id:x.workflowId,origin:'workflow',model:x.title||plan?.title||'Cloud workflow',state:x.status,shots:[workflowText(params)||x.workflowId],finished,refs:[],params,mode:'workflow',media,artifacts}
}
function mergeAccount(rows){
 const map=new Map(remote.map(j=>[j.uid,j]))
 for(const row of rows){
  const merged=reconcile(map.get(row.uid),row)
  if(merged.mode!=='workflow'){
   const prompt=listedPrompt(merged.record)
   if(prompt)merged.shots=[prompt]
  }
  map.set(row.uid,merged)
 }
 remote=Array.from(map.values())
 if(!$('history').hidden)historyView()
}
async function loadProjects(epoch,signal){
 const client=await accountClient()
 if(epoch!==historyGeneration)return
 const profile=client.account.currentAccount?.walletAddress?client.account.currentAccount:await client.account.me()
 let address=profile?.walletAddress||profile?.account?.walletAddress
 if(!address&&epoch===historyGeneration){
  const res=await fetch('https://api.sogni.ai/v2/account/me',{headers:{'api-key':account.value()},signal,cache:'no-store',redirect:'error'})
  if(res.ok){
   const {data}=await res.json()
   address=data?.walletAddress||data?.account?.walletAddress
  }
 }
 if(!address||epoch!==historyGeneration)return 'Could not verify the account for project history.'
 historyWallet=address
 const warnings=[]
 let index
 if(backup?.hasRecipes()){
  try{
   const records=await snapshots(address,signal)
   if(epoch!==historyGeneration)return
   mergeAccount(recipeRows(records,projectRecord))
  }catch{if(!signal.aborted)warnings.push('Saved settings unavailable.')}
 }
 // A job can leave Sogni's recent list while this UI is closed. The
 // background worker retains minimal records for backed-up input sets.
 if(backup?.hasReferences()){
  const saved=await referenceProjects(address,signal)
  if(epoch!==historyGeneration)return
  const known=new Set(remote.map(j=>j.uid))
  const rows=saved.map(projectRecord).filter(row=>!known.has(row.uid))
  if(rows.length)mergeAccount(rows)
 }
 // Read this wallet's saved IDs independently of the recent-jobs request.
 // Refreshes must not overwrite a richer in-memory project with an index row.
 try{
  index=await projectIndex(address)
  const saved=await index.list()
  if(epoch!==historyGeneration)return
  const known=new Set(remote.map(j=>j.uid))
  const rows=saved.map(projectRecord).filter(row=>!known.has(row.uid))
  if(rows.length)mergeAccount(rows)
 }catch{warnings.push('Device index unavailable.')}
 if(epoch!==historyGeneration)return
 try{
  const {recent,shortened}=await recentRecords(address,api,account.value(),signal)
  if(epoch!==historyGeneration)return
  if(shortened)warnings.push('Showing six days of recent results plus saved records.')
  const rows=recent.map(projectRecord)
  mergeAccount(rows)
  if(index&&recent.length)try{
   await index.remember(recent.map((x,i)=>({...x,mediaType:rows[i].media})))
  }catch{warnings.push('Could not update the device index.')}
 }catch(error){
  if(signal.aborted)return
  const reason=[401,403].includes(error.status)?'Check the key in Settings.':
    error.status===429?'Sogni limited requests. Try again later.':'Try Refresh history again.'
  warnings.push('Recent projects unavailable. '+reason)
 }
 return warnings.join(' ')
}
async function loadWorkflows(k,signal){
 // The SDK array omits the server's next offset, so use the paged REST response.
 let offset=0
 const seen=new Set()
 for(;;){
  if(signal.aborted)return
  const response=await fetch(api+'creative-agent/workflows?limit=100&offset='+offset,{
   headers:{'api-key':k},signal,redirect:'error',cache:'no-store'
  })
  if(!response.ok)throw Error()
  const {data,status}=await response.json()
  if(signal.aborted)return
  if(status!=='success'||!Array.isArray(data?.workflows))throw Error()
  const rows=data.workflows.filter(x=>x?.workflowId&&!seen.has(x.workflowId)).map(workflowRecord)
  for(const row of rows)seen.add(row.id)
  if(data.next==null)remote=remote.filter(j=>j.origin!=='workflow'||j.backed||seen.has(j.id))
  mergeAccount(rows)
  if(data.next==null)return
  if(!Number.isSafeInteger(data.next)||data.next<=offset||!rows.length)throw Error()
  offset=data.next
  $('historyState').textContent='Loading older workflows… '+seen.size+' found.'
 }
}
async function syncHistory(){
 if(historySync||!account.value())return
 const epoch=historyGeneration,request=new AbortController()
 historySync=request
 logEvent('history_sync')
 $('sync').disabled=true
 $('historyState').textContent='Checking recent projects and workflows…'
 try{
  const [projects,flows]=await Promise.allSettled([loadProjects(epoch,request.signal),loadWorkflows(account.value(),request.signal)])
  if(epoch!==historyGeneration)return
  const warnings=[]
  if([projects,flows].some(x=>x.status==='rejected'))logEvent('history_error')
  if(projects.status==='rejected')warnings.push('Recent projects unavailable.')
  else if(projects.value)warnings.push(projects.value)
  if(flows.status==='rejected')warnings.push('Workflow sync incomplete.')
  const count=remote.filter(x=>x.origin==='remote').length
  const describe=(n,noun)=>n+' '+noun+(n===1?'':'s')
  $('historyState').textContent=[describe(count,'project')+' · '+describe(remote.length-count,'workflow'),...warnings,
   flows.status==='rejected'?'Refresh history to retry.':''].join(' ').trim()
 }finally{
  if(historySync===request){
   if(historyWallet)workspace?.changed()
   historySync=null
   $('sync').disabled=false
  }
 }
}
async function findById(){
 try{
 const id=$('lookup').value.trim(),epoch=historyGeneration
 if(!/^[\w-]{1,150}$/.test(id))throw Error('Enter a Sogni project ID.')
 const c=await accountClient(),x=await c.projects.getStatus(id)
 if(epoch!==historyGeneration)return
 const item={id,modelId:x.model?.id||x.modelId,modelName:x.model?.name||x.modelName,status:x.status,
  mediaType:mediaKind(x.model?.mediaType,x.model?.type,x.mediaType),mediaEncrypted:x.mediaEncrypted,jobs:x.completedWorkerJobs,finishedAt:x.endTime}
 const rec={...projectRecord(item),statusRecord:x}
 if(item.jobs?.length)projectIndex(c.account?.currentAccount?.walletAddress).then(index=>index.remember([item])).catch(()=>{})
 selectMedia('all')
 remote=[rec,...remote.filter(v=>v.uid!==rec.uid)];$('scope').value='remote';$('query').value=id;$('historyState').textContent='Showing the matching project.';historyView()
 }catch(e){flash(safe(e))}
}
async function remoteSettings(j,signal,withReferences=true){
 const c=await accountClient()
 const wallet=c.account?.currentAccount?.walletAddress
 const archive=withReferences?await privateInputs(wallet,j.mode==='workflow'?'workflow':'project',j.id,signal):undefined
 if(j.mode==='workflow'){
  let live
  try{live=workflowRecord(await c.workflows.get(j.id))}catch{}
  if(live?.params){
   live.params.mediaReferences??=j.params?.mediaReferences
   return attachHosted(live,archive)
  }
  if(j.params)return attachHosted(j,archive)
  throw Error('Sogni did not return a reusable plan for this workflow.')
 }
 return importProject({client:c,j,signal,archive,withReferences,renderId:j.onlyRender,
  recoverInput:remoteCopies(c.account?.currentAccount?.walletAddress,signal),
  getSourceResult:(projectId,renderId)=>getArchivedResult(projectId,renderId,signal,c.account?.currentAccount?.walletAddress),
  getArchivedResult:jobId=>getArchivedResult(j.id,jobId,signal,c.account?.currentAccount?.walletAddress)})
}
async function restoredJob(j,signal){
 let local=j.origin&&j.onlyRender&&j.record?.jobs?.length>1?null:j.origin?visibleJobs().find(x=>!x.archiveCopy&&(x.remote===j.id||x.projectId===j.id||x.projectIds?.includes(j.id))):j
 if(local?.linked){
  const source=local
  local={...source,refs:[],board:[]}
  for(const [kind,list] of [['ref','refs'],['board','board']]){
   for(const [index,ref] of (source[list]||[]).entries()){
    signal.throwIfAborted()
    const slot=kind+index
    let file
    if(source.linked.files.some(f=>f.slot===slot))file=await workspace.read(source,slot)
    local[list].push({...ref,file})
   }
  }
 }
 if(!local)return remoteSettings(j,signal)
 const item=await originalFiles(local,mobile,signal,sameInput)
 if(local.board?.length){
  const full={...local,refs:local.refs.concat(local.board)}
  item.board=[]
  for(const [i,p] of local.board.entries()){
   const file=await readOriginal(full,local.refs.length+i,mobile,signal)
   if(!file)throw Error('A saved storyboard image is missing. Original draft retained.')
   item.board.push({...p,file})
  }
 }
 if(item.refs.some(a=>!a.file)){
  await findCopies(item,jobs,library?.list()||[],(job,i)=>readOriginal(job,i,mobile,signal),signal)
 }
 if(account.value()&&item.mode==='workflow'&&item.remote&&item.params&&(!item.refs.length||item.refs.some(a=>!a.file))){
  try{
   const c=await accountClient()
   const saved=await privateInputs(c.account?.currentAccount?.walletAddress,'workflow',item.remote,signal)
   return await attachHosted(item,saved)
  }catch{signal.throwIfAborted()}
 }
 // Each shot has its own Sogni project. Never replace a long timeline
 // with a short excerpt, or shift a later input into an earlier gap.
 if(account.value()&&item.mode!=='workflow'){
  const ids=new Set([...(item.projectIds||[]),item.projectId].filter(Boolean))
  for(const id of ids){
   signal.throwIfAborted()
   if(!item.refs.some(a=>!a.file&&!a.timeline))break
   const summary=remote.find(x=>x.origin==='remote'&&x.id===id)||{id,model:item.model,media:item.media}
   try{
    const recovered=await remoteSettings(summary,signal)
    await restoreShotFiles(item,recovered)
   }catch(e){
    signal.throwIfAborted()
    if([401,403,429].includes(e?.status))break
   }
  }
 }
 return item
}
async function reuse(j,trigger){
 if(busy)return flash('Wait for the current operation to finish before replacing the draft.')
 restoring?.abort()
 const request=restoring=new AbortController(),epoch=historyGeneration
 if(trigger){trigger.disabled=true;trigger.textContent='Finding originals…'}
 try{
 const item=await restoredJob(j,request.signal)
 if(epoch!==historyGeneration||busy||request.signal.aborted)return
 const m=item.mode||'sequence'
 const {people,assets:files,warnings,missing}=splitReferences(m==='workflow'?{...item,refs:[]}:item,library?.list()||[])
 let model=catalog.find(x=>x.id===item.model)
 if(m==='single'&&!model){
  model=catalog.find(x=>x.name===item.modelName||x.name===item.model)
  if(!model){
   const type=item.media==='video'?'video':'image'
   model=catalog.find(x=>x.id===(type==='image'?files.length?'qwen_image_edit_2511_fp8':'z_image_turbo_bf16':'minimax-h3-fastvideo-omni-int8_t2v_turbo'))||
         catalog.find(x=>x.mediaType===type&&!isSequence(x.id))
   if(!model)throw Error('Refresh the model catalog and try again.')
   warnings.push('Original model '+(item.model||'ID')+' unavailable. Review the selected '+model.name+' before running.')
  }
 }
 if(m==='sequence'){
  if(![...$('model').options].some(o=>o.value===item.model))throw Error('This sequence model is unavailable.')
  sequencePlan(item)
 }
 if(m==='workflow'&&!item.params)throw Error('No workflow plan was retained.')
 if(m==='single'&&!item.shots[0]&&!files.length&&!item.personas?.length&&!Object.keys(item.params||{}).length){
  throw Error('No reusable settings returned. Try the original file under Recover settings from a saved file.')
 }
 if((hasDraftText()||assets.length||attached.length||$('brief').value.trim()||$('visualNotes').value.trim())&&
 !confirm('Replace the current draft with these settings? Queued jobs are unchanged.'))return
 links.reset()
 teaching?.clear()
 research.clear()
 for(const a of assets)URL.revokeObjectURL(a.url)
 attached.splice(0,attached.length,...people);assets.splice(0);ids={image:0,video:0,audio:0}
 missingInputs=missing
 literalTags=item.literalTags||((item.origin==='remote'||item.fromFile)?mentions(item.shots[0]||'').filter(t=>!/^@(image|video|audio)\d+$/i.test(t)):[])
 for(const a of [...files,...missing]){
  if(a.file)assets.push({...a,url:URL.createObjectURL(a.file)})
  ids[a.kind]=Math.max(ids[a.kind],Number(a.tag.match(/\d+$/)?.[0]||0))
 }
 $('assetmsg').textContent='';$('brief').value=''
 $('shotSeeds').value=m==='sequence'?(item.seeds||[]).join(', '):''
 restoreMode(m==='sequence'?item.promptMode:'whole')
 $('mode').value=m;current=0;$('length').value=m==='sequence'?(item.duration??item.shots.length*15):30;customDuration=![15,30,60,120].includes(+$('length').value)
 $('shape').selectedIndex=item.square?2:item.portrait?1:0
 videoControls.restore(item.videoResolution)
 $('genre').value=item.genre||'Follow my prompt';$('writerNotes').value=item.writerNotes||'';$('writerStatus').textContent=''
 $('guide').value=item.controlNet?.name??'depth'
 $('guideStrength').value=String(item.controlNet?.strength??1).replace(/^0\./,'.')
 $('keepAudio').checked=item.controlNet?.preserveAudio??true
 $('continuous').checked=item.shots.length<2||item.continuous===true
 $('pin').checked=!!item.pin
 studioWriter.restore(item)
 $('smooth').checked=item.smooth!==false
 $('identity').value=item.identity||'';$('copies').value='1'
 fields.slice(1).forEach((f,i)=>f.value=item.shots[i]||'')
 if(item.assistantModel)$('llm').value=item.assistantModel
 if(item.assistantStyle)$('style').value=item.assistantStyle
 visual.restore(item.visualStyle)
 previous=null;$('undo').disabled=true;active=fields[1]
 if(m==='sequence'){$('kind').value='video';$('model').value=item.model}
 if(m==='single'){
 catalogUI.restoreFlow(model,item.workflowName)
 $('find').value='';$('kind').value=model.mediaType;populate();$('pick').value=model.id;describe()
 const params={...item.params}
 // Older local single renders may have kept seconds on the job itself.
 if(model.mediaType==='video'&&!params.frames&&!params.duration){
  const seconds=videoSeconds(model.id,item)
  if(seconds)params.duration=seconds
 }
 if(Number.isSafeInteger(item.seeds?.[0]))params.seed=item.seeds[0]
 $('options').closest('details').open=!!(item.origin||item.fromFile)&&Object.keys(params).length>0
 $('options').value=JSON.stringify(params,null,2)
 modelFields()
 }
 if(m==='workflow'){
 cloudInputs.restore(item.params,item.refs||[])
 const tool=item.params.workflowId||item.params.input?.steps?.[0]?.toolName
 if(tool&&![...$('tool').options].some(x=>x.value===tool))$('tool').add(new Option(tool,tool))
 loadBrowser();$('tool').value=tool||'';$('plan').value=JSON.stringify(item.params,null,2);$('explain').textContent='Review the restored workflow before submitting.';cloudFields()
 }
 $('mode').onchange();renderAssets();note('');tab('create')

 if(m==='workflow'&&item.params?.mediaReferences&&!item.refs?.length)warnings.push('Check hosted reference links before running.')
 const restored=item.refs?.filter(a=>a.file?.size).length||0
 if(restored)warnings.unshift(restored+' reference'+(restored===1?'':'s')+' reattached.')
 const pending=node('span',missingNotice())
 pending.id='reattachNotice'
 $('notice').replaceChildren([item.fromReverse?'Reverse-engineered draft ready.':'Settings restored as a draft.',...new Set(warnings)].join(' '),pending,' Nothing has been submitted.')
 return true
 }catch(e){if(!request.signal.aborted)flash(safe(e))}
 finally{
  if(trigger){trigger.disabled=false;trigger.textContent='Reuse settings'}
  if(restoring===request)restoring=null
 }
}
$('importResult').onchange=async event=>{
 const file=event.target.files[0]
 event.target.value=''
 if(!file)return
 const epoch=historyGeneration
 try{
  const item=await importFile(file)
  if(epoch!==historyGeneration)return
  item.fromFile=true
  item.warnings.unshift('Read locally from the original file.')
  await reuse(item)
 }catch(e){flash(safe(e))}
}
function completedSnapshot(){return visibleJobs().filter(j=>j.state==='Done').map(j=>j.uid+!!j.output).join(',')}
let previewList=new AbortController()
// Only resolve signed URLs near the viewport. Keep at most two visible
// project lookups in flight and drop work queued for a previous list.
let previewObserver,loadingPreviews=0
const previewQueue=new Set()
function pumpPreviews(){
 while(loadingPreviews<2&&previewQueue.size){
  const body=previewQueue.values().next().value
  previewQueue.delete(body)
  if(!body.isConnected||!body.openMedia)continue
  loadingPreviews++
  body.openMedia().finally(()=>{loadingPreviews--;pumpPreviews()})
 }
}
function inlinePreview(body,j){
 const uid=j.uid,signal=previewList.signal
 const prior=activePreviews.get(uid)
 // An updated batch, retry or new restriction must replace a stale preview.
 const signature=JSON.stringify([j.state,j.media,j.ext,j.backed,j.withheld,renderIndex(j.record),restricted(j.record),
  j.artifacts?.map(f=>[f?.id,restricted(f),restricted(f?.result)])])
 if(prior?.signature!==signature)closePreview(uid)
 if(activePreviews.has(uid))body.append(activePreviews.get(uid).panel)
 body.className='historyMedia'
 body.openMedia=async()=>{
  if(signal.aborted||activePreviews.has(uid))return
  const controller=new AbortController(),panel=node('div','Loading preview…')
  activePreviews.set(uid,{panel,controller,signature})
  body.append(panel)
  if(!j.origin){
   const url=displayed.get(uid)?.url
   if(!url){panel.textContent='This file is missing from Gallery.';return}
   const image=isImage(j),el=node(image?'img':'video')
   if(image){el.alt='Image from job '+j.id;el.decoding='async'}
   else{el.muted=el.playsInline=el.controls=true;el.preload='metadata'}
   el.onerror=()=>{panel.textContent='Could not read this file from Gallery.'}
   el.src=url
   panel.replaceChildren(el)
   controller.signal.addEventListener('abort',()=>{
    el.onerror=null
    el.removeAttribute('src')
    if(!image)el.load()
   },{once:true})
   return
  }
  try{await loadResult(j,panel,controller.signal)}
  catch{if(!controller.signal.aborted)panel.textContent='Could not load this preview. Try Refresh history.'}
 }
 body.queueMedia=()=>{
  if(activePreviews.has(uid))return
  clearTimeout(body.delay)
  body.delay=setTimeout(()=>{
   if(!signal.aborted&&body.isConnected){previewQueue.add(body);pumpPreviews()}
  },150)
 }
 body.releaseMedia=()=>{
  clearTimeout(body.delay)
  previewQueue.delete(body)
  if(signal.aborted||!body.firstChild||body.contains(document.fullscreenElement))return
  // Keep the scroll position stable when releasing a tall image or batch.
  body.style.minHeight=body.offsetHeight+'px'
  closePreview(uid)
 }
 if(!window.IntersectionObserver)return body.queueMedia()
 previewObserver??=new IntersectionObserver(entries=>{
  for(const row of entries)row.isIntersecting?row.target.queueMedia():row.target.releaseMedia()
 },{rootMargin:'360px'})
 previewObserver.observe(body)
}
function isImage(j){
 return j.origin?j.media==='image'||j.artifacts?.some(a=>jobKind(a)==='image'):
  !!j.output&&['jpg','jpeg','png','webp','gif','avif'].includes(j.ext)
}
function isVideo(j){
 return j.origin?j.media==='video'||j.artifacts?.some(a=>jobKind(a)==='video'):
  !!j.output&&['mp4','webm','mov','m4v'].includes(j.ext)
}
function resetHistoryPreviews(){
 previewObserver?.disconnect();previewObserver=null
 previewQueue.clear()
 previewList.abort();previewList=new AbortController()
}
function historyView(){
 const list=$('historyList'),q=$('query').value.trim().toLowerCase(),scope=$('scope').value
 list.replaceChildren()
 resetHistoryPreviews()
 localSnapshot=completedSnapshot()
 const rows=[...visibleJobs().filter(j=>j.state==='Done').reverse(),...remote].filter(j=>{
 if(mediaFilter!=='all'&&(j.mode==='sequence'||!j.origin&&isVideo(j)?'video':!j.origin&&isImage(j)?'image':j.media)!==mediaFilter&&
    !j.artifacts?.some(a=>jobKind(a)===mediaFilter))return false
 if(scope==='local'&&(j.origin||j.linked)||scope==='linked'&&!j.linked||scope==='remote'&&!j.origin||scope==='workflow'&&j.mode!=='workflow')return false
 return [labelOf(j),j.id,j.model,j.identity,j.personaText,j.record?.appSource,...j.shots,...(j.projectIds||[])].join(' ').toLowerCase().includes(q)
 }).sort((a,b)=>(b.finished||b.created||0)-(a.finished||a.created||0))
 const visible=new Set(rows.map(j=>j.uid))
 for(const uid of activePreviews.keys())if(!visible.has(uid))closePreview(uid)
 if(!rows.length)list.append(node('p',q||scope!=='all'||mediaFilter!=='all'?'No matching generations.':'No generations to show yet.'))
 for(const j of rows){
 const card=node('article','','record'),head=node('div','','row'),meta=node('div','','meta'),body=node('div'),foot=node('div','','row')
 const local=!j.origin,time=j.finished||j.created
 meta.append(node('small',(j.linked?deviceName(j):local?'Takechain':j.origin==='workflow'?'Workflow':'Sogni')+' · '+j.state+(j.mode==='sequence'?' · '+(j.duration??j.shots.length*15)+'s':''),'stamp'),node('h3',labelOf(j)),node('p',j.shots[0]||'No prompt'),node('small',time?new Date(time).toLocaleString():'Earlier generation','stamp'))
 if(j.visualStyle?.name)meta.append(node('small','Style · '+j.visualStyle.name,'stamp'))
 if(j.origin==='remote')meta.append(node('small',(j.media?j.media.toUpperCase()+' · ':'')+j.id,'stamp'))
 head.append(meta);card.append(head,body,foot)
 // A second history page may arrive while a preview is loading. Retain its
 // panel and abort controller across merges, scoped to the current account.
 if(isVideo(j)||isImage(j)){
  card.prepend(body)
  inlinePreview(body,j)
  if(local){
   const url=displayed.get(j.uid)?.url
   if(mobile&&['mp4','webm'].includes(j.ext))foot.append(button('Save another copy',()=>save(j.output,'Takechain-'+j.uid+'.'+j.ext,true)))
   else if(!mobile&&url){
    const download=node('a',isImage(j)?'Download image':'Download video')
    download.href=url;download.download=outputName(j);foot.append(download)
   }
  }
 }else if(j.linked&&!j.output){
  body.textContent=j.linked.files.some(f=>f.slot==='output')?'Syncing result…':'Waiting for the original file…'
 }else{
  if(activePreviews.get(j.uid)?.signature)closePreview(j.uid)
  if(activePreviews.has(j.uid))body.append(activePreviews.get(j.uid).panel)
  const view=button(activePreviews.has(j.uid)?'Close':'View',async()=>{
   if(local){
    const output=[...$('output').children].find(e=>e.dataset.uid===j.uid)
    if(output){tab('gallery');output.scrollIntoView({block:'center'})}
    return
   }
   if(activePreviews.has(j.uid)){closePreview(j.uid);view.textContent='View';return}
   const controller=new AbortController(),signal=controller.signal
   const panel=node('div','Loading result…')
   activePreviews.set(j.uid,{panel,controller})
   body.append(panel)
   view.textContent='Close'
   try{
    await loadResult(j,panel,signal)
   }catch{if(!signal.aborted)panel.textContent='Could not load this result. Try Refresh history.'}
  })
  foot.append(view)
 }
 if(j.archiveCopy){
  const original=remote.find(row=>j.remote===row.id||j.projectIds?.includes(row.id))
  if(original)foot.append(button('Reuse settings',event=>reuse(original,event.currentTarget),'primary'))
  list.append(card)
  continue
 }
 foot.append(button('Reuse settings',event=>reuse(j,event.currentTarget),'primary'))
 const saveActions=node('div','','savedHistory')
 saveActions.append(button('Save prompt',()=>saveHistoryPrompt(j),'link'))
 if(j.visualStyle?.direction)saveActions.append(button('Save style',()=>saved.saveStyle(j.visualStyle),'link'))
 card.append(saveActions)
 if(local)rate(card,j)
 list.append(card)
 }
}
installUI();init().catch(e=>{status('Could not restore queue · '+safe(e));flash(safe(e))})
