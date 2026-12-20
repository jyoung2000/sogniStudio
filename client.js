import {inspectButton,personaImages,previewPersona} from './persona-preview.js'
import {setupPairing} from './pairing.js'
import {savedLibrary} from './saved.js'
import {setupBackup} from './media-backup.js'
import {projectIndex} from './local-data.js'
import {setupAccount} from './account.js'
import {cutReference} from './sourcecuts.js'
import {render,extension,shotPlan,sequencePlan,sourceWindow,isControl} from './engine.mjs'
import {modelBrowser,isSequence,isEdit} from './catalog.js'
import {writeShots,enhancePersona} from './screenwriter.js'
import {initPersonas} from './personas.js'
import {styleControls} from './styles.js'
import './transport.js'
import {SogniClient} from '@sogni-ai/sogni-client'
const $=id=>document.getElementById(id), status=t=>$('msg').textContent=t
const sequence=()=>$('mode').value==='sequence'
const plan=()=>sequence()?shotPlan(+$('length').value):[+$('seconds').value||0]
const count=()=>plan().length
const fmt=s=>Math.floor(s/60)+':'+String(s%60).padStart(2,'0')
let current=0,customDuration=false,library,catalogUI,account,backup,saved,pairing
const attached=[]
const visual=styleControls(selection=>{
 $('saveStyle').disabled=!selection
 $('activeStyleTitle').textContent=selection?.customName||'Visual style'
})
for(let i=0;i<40;i++)$('shots').insertAdjacentHTML('beforeend','<div hidden><label for=s'+i+'></label><textarea rows=3 id=s'+i+' placeholder="'+(i?'Continue the previous action or use Screenwriter':'Describe the scene. Type @ to add a reference…')+'"></textarea></div>')
function showShot(i){
 const durations=plan()
 current=i>=durations.length?0:i
 const start=durations.slice(0,current).reduce((a,b)=>a+b,0)
 $('shotTitle').textContent=sequence()?'Shot '+(current+1)+' of '+durations.length:'Prompt'
 Array.from($('shots').children).forEach((e,k)=>e.hidden=k!==current)
 $('s'+current).previousElementSibling.textContent=sequence()?fmt(start)+' – '+fmt(start+durations[current])+' · '+durations[current]+' seconds':'Describe the result'
 active=$('s'+current)
 menu.replaceChildren()
 $('shotTabs').replaceChildren()
 $('fill').hidden=durations.length<2
 if(durations.length<2&&$('style').selectedIndex===1)$('style').selectedIndex=0
 $('style').options[1].disabled=durations.length<2
 if(durations.length>1){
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
function watch(blob){
 const old=$('preview').querySelector('video');if(old)URL.revokeObjectURL(old.src)
 const v=document.createElement('video');v.controls=true;v.playsInline=true;v.src=URL.createObjectURL(blob);$('preview').replaceChildren(v)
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
 Takechain.finish();status('Saved to Movies/Takechain');return true
 }catch{status('Save failed. Check free space.')}finally{saving=false}
}
function show(blob,name,box){
 const row=document.createElement('div');row.className='row'
 for(const [title,action] of [['Play '+name,()=>watch(blob)],['Save MP4',()=>save(blob,name+'.mp4')]]){
 const b=document.createElement('button');b.textContent=title;b.onclick=action;row.append(b)
 }
 $(box).append(row);watch(blob)
}
function frame(blob,seconds){
 return new Promise((resolve,reject)=>{
 const v=document.createElement('video'),src=URL.createObjectURL(blob)
 v.muted=true;v.playsInline=true
 v.onloadedmetadata=()=>v.currentTime=Math.max(0,Math.min(v.duration,seconds)-1/24)
 v.onerror=()=>{URL.revokeObjectURL(src);reject(Error('Could not read previous video'))}
 v.onseeked=()=>{const c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;c.getContext('2d').drawImage(v,0,0);URL.revokeObjectURL(src);c.toBlob(x=>x?resolve(x):reject(Error('Frame failed')),'image/jpeg',.97)}
 v.src=src
 })
}
async function join(files,durations=files.map(()=>15)){
 if(!files.length||files.length>40)throw Error('Choose 1–40 clips.')
 for(const [i,file] of files.entries())await new Promise((ok,no)=>{
 const v=document.createElement('video');v.preload='metadata';v.onloadedmetadata=()=>{URL.revokeObjectURL(v.src);if(v.duration>=durations[i]-.08&&v.duration<17)ok();else no(Error('A clip is too short or too long for its target duration.'))};v.onerror=()=>no(Error('Unsupported video'));v.src=URL.createObjectURL(file)
 })
 status('Loading local encoder…')
 const w=new Worker('render.js')
 try{
 const blob=await new Promise((ok,no)=>{
 w.onerror=e=>no(Error(e.message||'Encoder unavailable'))
 w.onmessage=({data:d})=>d.error?no(Error(d.error)):d.status?status(d.status):ok(new Blob([d.data],{type:'video/mp4'}))
 w.postMessage({files,durations})
 })
 return blob
 }finally{w.terminate()}
}
const assets=[],jobs=[],fields=[$('identity'),...document.querySelectorAll('#shots textarea')]
let active=fields[1],busy=false,previous=null,paused=false,seq=0
const button=(name,fn,cls='mini')=>{const b=document.createElement('button');b.textContent=name;b.onclick=fn;b.className=cls;return b}
const node=(tag,txt='',cls='')=>{const e=document.createElement(tag);e.textContent=txt;e.className=cls;return e}
function insert(a){
 if(!$('styleEditor').hidden)visual.prompt()
 if(active.parentElement.hidden)active=fields[current+1]
 const t=active,end=t.selectionEnd,pre=t.value.slice(0,t.selectionStart)
 const start=pre.search(/@[a-z0-9_-]*$/i)
 t.setRangeText((start<0&&pre&&!/\s$/.test(pre)?' ':'')+a.tag+' ',start<0?t.selectionStart:start,end,'end')
 t.focus();suggest()
}
const menu=node('div')
function suggest(){
 if(active.parentElement.hidden)active=fields[current+1]
 const match=active.value.slice(0,active.selectionStart).match(/@[a-z0-9_-]*$/i)
 menu.replaceChildren()
 if(!match)return
 active.after(menu)
 for(const p of profiles().filter(p=>personaTag(p).toLowerCase().startsWith(match[0].toLowerCase())))menu.append(button(personaTag(p)+' · '+p.name,()=>{if(attach(p))insert({tag:personaTag(p)})},'tag'))
 for(const a of assets.filter(x=>x.tag.startsWith(match[0].toLowerCase())))menu.append(button(a.tag+' · '+a.role,()=>insert(a),'tag'))
}
for(const f of fields){
 f.onfocus=f.oninput=f.onclick=()=>{active=f;suggest()
 if(f!==fields[0])$('shotTabs').children[current]?.classList.toggle('written',!!f.value.trim())
 }
 f.onkeydown=e=>{if(e.key==='Escape')menu.replaceChildren();if(e.key==='Enter'&&menu.firstChild){e.preventDefault();menu.firstChild.click()}}
}
const control=()=>sequence()&&isControl($('model').value)
const guideSettings=()=>control()?{name:$('guide').value,strength:+$('guideStrength').value,preserveAudio:$('keepAudio').checked}:undefined
function sourceAsset(){
 return sequence()?assets.find(a=>a.kind==='video'&&(a.seconds>15.0001||control())):null
}
function sourceDisplay(){
 const a=sourceAsset()
 $('controlGuide').hidden=!control()
 $('pin').parentElement.hidden=control()
 $('audio').parentElement.hidden=control()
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

function renderAssets(){
 sourceDisplay()
 $('refCount').textContent=assets.length+' added'
 $('assets').replaceChildren()
 for(const a of assets){
 const el=node('div','','asset'),thumb=node(a.kind==='image'?'img':a.kind)
 thumb.src=a.url
 if(a.kind!=='image'){thumb.controls=true;thumb.muted=true;thumb.playsInline=true}
 const body=node('div'),role=node('select')
 role.setAttribute('aria-label',a.tag+' role')
 for(const x of a.kind==='audio'?['Audio']:a.kind==='image'?['Character A','Character B','Character C','Separate subject','Wardrobe','Setting','Visual style']:['Motion','Camera movement','Character and action','Scene structure'])role.add(new Option(x,x))
 role.value=a.role;role.onchange=()=>{a.role=role.value;suggest()}
 body.append(button(a.tag,()=>insert(a),'tag'),node('small',a.file.name+(a.seconds?' · '+a.seconds.toFixed(2)+'s':'')),role)
 const remove=button('×',()=>{assets.splice(assets.indexOf(a),1);URL.revokeObjectURL(a.url);renderAssets()})
 remove.ariaLabel='Remove '+a.tag
 el.append(thumb,body,remove);$('assets').append(el)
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
  !el.matches('#pause,#clips button,#output button,nav button,#history button,#account,#closeKey,#testKey,#backupPanel button,#backupGallery button'))
 const disabled=controls.filter(el=>el.disabled);controls.forEach(el=>el.disabled=true)
 try{await fn()}catch(e){note(safe(e));status('Stopped · '+safe(e));flash(safe(e))}
 finally{busy=false;controls.forEach(el=>el.disabled=false);disabled.forEach(el=>el.disabled=true);$('undo').disabled=!previous;account.controls();draw()}
}
for(const [id,kind,max] of [['refs','image',9],['videos','video',3],['audio','audio',3]]){
 $(id).onchange=()=>lock(async()=>{
 const list=[...$(id).files];$(id).value=''
 const added=[]
 try{
 if(assets.filter(a=>a.kind===kind).length+list.length>max)throw Error('Maximum '+max+' '+kind+' files.')
 let sum=assets.filter(a=>a.kind==='video').reduce((n,a)=>n+(a.seconds||0),0)
 for(const file of list){
 if(!(kind==='audio'?file.type.startsWith('audio/'):kind==='video'?file.type==='video/mp4':['image/jpeg','image/png'].includes(file.type)))throw Error('Choose JPEG, PNG or MP4.')
 if(kind==='video'&&file.size>=(mobile?2:4)*1024**3)throw Error('Choose a source MP4 under '+(mobile?2:4)+' GiB.')
 if(mobile&&file.size>64*1024**2)$('assetmsg').textContent='Copying media into the app…'
 const stored=await keepFile(file)
 const a={file:stored,kind,url:URL.createObjectURL(stored),role:kind==='audio'?'Audio':kind==='video'?'Motion':'Character A'}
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
 for(const a of added){a.tag='@'+kind+(++ids[kind]);assets.push(a)}
 if(kind==='video'&&sourceAsset()){
  setSourceLength()
  if(control()&&!$('s0').value.trim())$('s0').value='Recreate the source scene, matching its subject, motion, camera path and timing. Keep the same look across shots.'
  showShot(current)
 }
 note('');renderAssets();status(assets.length+' references ready')
 })
}
function mentions(s){return s.match(/@[\w-]+/g)||[]}
function verify(s,refs){
 for(const t of mentions(s))if(!refs.some(a=>a.tag===t))throw Error('Unknown asset '+t+'. Select a listed tag.')
 if(/@(?!\w)/.test(s))throw Error('Finish the @mention before continuing.')
}
function texts(){return fields.slice(1,count()+1).map(f=>f.value.trim())}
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
function cast(){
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
function attach(p){
 if(!sequence()&&!isEdit($('pick').value)){
  const target=$('kind').value==='image'?catalog.find(m=>m.id==='qwen_image_edit_2511_fp8_lightning'):catalogUI.initial()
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
async function startLibrary(){
 try{
 library=await initPersonas({
  flash,onClose:()=>tab('create'),
  onUse:p=>{
   if(busy||!attach(p))return
   tab('create')
   if(!mentions(active.value).includes(personaTag(p)))insert({tag:personaTag(p)})
   flash('Attached '+personaTag(p)+' to the draft.')
  },
  enhance:async(profile,includePhotos)=>enhancePersona({apiKey:key(),model:$('llm').value,profile,includePhotos})
 })
 }catch(e){flash('Persona storage unavailable · '+safe(e))}
}
// Use copies for a queued job, so later library edits cannot alter it.
function prepareCast(raw,continuity,files){
 const all=profiles(),shots=raw.map(s=>canonical(s,all)),identity=canonical(continuity,all)
 const used=mentions([identity,...shots].join('\n'))
 const selected=all.filter(p=>attached.includes(p)||used.includes(personaTag(p)))
 const implicit=selected.filter(p=>!attached.includes(p))
 if(implicit.length){
  if(!confirm('Use the saved references for '+implicit.map(personaTag).join(', ')+' in this draft? You can choose fewer files by attaching a persona from References.'))throw Error('Select a character under Personas to customize references.')
  for(const p of implicit)attached.push({...p})
  cast()
 }
 if(selected.length&&!sequence()&&!isEdit($('pick').value))throw Error('Use Reference to video or Qwen Image Edit for a persona, or detach the character and remove its mentions.')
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
 verify([identity,...shots].join('\n'),[...files,...selected.map(p=>({tag:personaTag(p)}))])
 return {shots,identity,personas,personaText:lines.join('\n')}
}
function writerOpen(){
 $('assistant').open=true;$('assistant').scrollIntoView({block:'center'})
}
$('openWriter').onclick=writerOpen
$('fill').onclick=()=>{$('style').selectedIndex=1;writerOpen();$('ai').click()}
$('mention').onclick=()=>{
 active.focus()
 const pre=active.value.slice(0,active.selectionStart)
 if(!/@[\w-]*$/.test(pre))active.setRangeText((pre&&!/\s$/.test(pre)?' ':'')+'@',active.selectionStart,active.selectionEnd,'end')
 suggest()
 if(!menu.children.length){active.setRangeText('',active.selectionStart-1,active.selectionStart,'end');flash('Upload a file or create a persona first.')}
}
$('ai').onclick=()=>lock(async()=>{
 const original=texts(),files=referenceDraft()
 if(!original[0])throw Error('Write a first prompt for Screenwriter.')
 if(sourceAsset())sourceWindow({refs:files,shots:original,duration:+$('length').value,model:$('model').value,controlNet:guideSettings()},0)
 const {shots,identity,personas}=prepareCast(original,sequence()?$('identity').value:'',files)
 const task=['all','extend','polish','current'][$('style').selectedIndex]
 if(task==='extend'&&shots.every(Boolean))throw Error('Leave a shot empty to extend the sequence.')
 const apiKey=key()
 $('writerStatus').textContent='Drafting with Sogni Intelligence…'
 try{
  const improved=await writeShots({apiKey,model:$('llm').value,shots,durations:plan(),task,continuity:identity,
   currentShot:current,visualStyle:visual.snapshot(),aspectRatio:sequence()?['16:9','9:16','1:1'][$('shape').selectedIndex]:undefined,
   includeVideoFrames:$('videoVision').checked,assets:files,personas,media:sequence()?'video':$('kind').value,style:$('genre').value,
   targetModel:sequence()?$('model').value:$('pick').value,instructions:$('writerNotes').value,includePhotos:$('vision').checked})
  previous=original;improved.forEach((s,i)=>fields[i+1].value=s)
  showShot(current)
  $('writerStatus').textContent='Draft applied. Review each shot or undo before queuing.'
  $('shotTitle').scrollIntoView({block:'start'})
 }catch(e){$('writerStatus').textContent=safe(e);throw e}
})
$('undo').onclick=()=>{if(!previous)return;previous.forEach((s,i)=>fields[i+1].value=s);previous=null;$('undo').disabled=true;showShot(current);$('writerStatus').textContent='Original prompts restored.'}
const mobile=!!window.Takechain,api='https://api.sogni.ai/v1/'
$('help').textContent=mobile?'The queue stays on this phone. Start a batch, then leave the screen. Finished videos go to Movies/Takechain.':'Wait for the running status before closing this tab. Keep Docker running. Completed files appear in the gallery.'
let catalog=[],templates=[],tools=[],source='Bundled',serverBusy=false
const picked=()=>catalog.find(x=>x.id===(sequence()?$('model'):$('pick')).value)
function populate(){
 $('pick').replaceChildren(...catalog.map(m=>new Option(m.name,m.id)))
}
function describe(){
 const m=catalog.find(a=>a.id===$('pick').value)
 $('info').textContent=m?m.id+' · '+(m.tags||[]).join(', '):'No matching models'
 $('options').value=JSON.stringify(m?.mediaType==='image'?{width:1024,height:1024}:m?.mediaType==='video'?{duration:5}:{},null,2)
 modelFields()
}
function choose(m){
 if(!m)return
 previous=null;$('undo').disabled=true;$('writerStatus').textContent=''
 $('mode').value=isSequence(m.id)?'sequence':'single'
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
 for(const m of catalog){
 if(m.mediaType==='text'&&![...$('llm').options].some(o=>o.value===m.id))$('llm').add(new Option(m.name,m.id))
 if(isSequence(m.id)&&![...$('model').options].some(o=>o.value===m.id))$('model').add(new Option(m.name,m.id))
 }
 populate();loadBrowser()
 if(!old){choose(catalogUI.initial());return}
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
 $('explain').textContent=t?[t.description,JSON.stringify(t.inputs)].join(' '):'Edit the tool arguments or paste a multi-step request.'
 $('plan').value=JSON.stringify(t?{workflowId:t.id,inputs:{}}:{input:{title:'Takechain',steps:[{id:'step1',toolName:name,arguments:{prompt:$('brief').value}}]}},null,2)
 cloudFields();visual.sync();headline()
}
$('tool').onchange=selectTool
$('templates').onclick=()=>lock(async()=>{
 let offset=0;const found=[]
 do{
 const r=await fetch(api+'creative-agent/workflows/templates?limit=100&offset='+offset,{headers:{'api-key':key()}})
 const x=await r.json(),d=x.data||x
 if(!r.ok||!Array.isArray(d.templates))throw Error('Could not load templates')
 found.push(...d.templates);if(!Number.isInteger(d.next)||d.next<=offset)break
 offset=d.next
 }while(true)
 templates=found
 $('tool').replaceChildren(...templates.map(t=>new Option(t.name,t.id)),...tools.map(n=>new Option(n,n)))
 $('catalogStatus').textContent=templates.length+' templates loaded';loadBrowser();selectTool();flash(templates.length+' templates loaded in Workflow')
})
$('mode').onchange=()=>{
 const m=$('mode').value
 $('browser').hidden=m!=='single';$('cloud').hidden=m!=='workflow'
 $('h3').hidden=m!=='sequence'
 $('references').hidden=$('directFields').hidden=m==='workflow'
 $('sequenceOptions').hidden=m!=='sequence'
 $('refHint').textContent=control()?'Add your MP4 with Videos. Select one image at most. Separate audio and keyframes are unavailable.':m==='sequence'?'Use one long MP4 for a timeline up to 10 minutes, or up to 3 clips totaling 15s. Up to 9 images, 3 audio clips and 12 files total.':isEdit($('pick').value)?'Up to three image references including persona photos.':'Use exact asset tags in Advanced model options. For personas, choose Qwen Image Edit or H3 Reference.'
 $('shots').hidden=m==='workflow';timing();renderAssets();cast();visual.sync()
}
let db
async function store(){
 const tx=db.transaction('batch','readwrite')
 tx.objectStore('batch').put(jobs,'queue')
 await new Promise((ok,no)=>{tx.oncomplete=ok;tx.onabort=()=>no(tx.error)})
}
async function restore(){
 db=await new Promise((ok,no)=>{const r=indexedDB.open('Takechain03',1);r.onupgradeneeded=()=>r.result.createObjectStore('batch');r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})
 const list=await new Promise((ok,no)=>{const r=db.transaction('batch').objectStore('batch').get('queue');r.onsuccess=()=>ok(r.result||[]);r.onerror=()=>no(r.error)})
 for(const j of list){
 if(!['Waiting','Done','Paused'].includes(j.state))j.state='Interrupted'
 jobs.push(j);seq=Math.max(seq,j.id)
 if(j.mode==='sequence')for(const [i,b] of j.files.entries())show(b,'Job-'+j.id+'-Shot-'+(i+1),'clips')
 }
 status(list.length?'Queue restored · review before resuming':'Ready for references')
}
const displayed=new Set()
function gallery(j){
 if(displayed.has(j.uid)||!j.output)return
 displayed.add(j.uid)
 const row=node('div'),url=mobile?URL.createObjectURL(j.output):'/gallery/'+j.output
 row.dataset.uid=j.uid
 const ext=j.ext,filename=mobile?'Takechain-'+j.uid+'.'+ext:j.output
 const title=node('small','Job '+j.id+' · '+filename);row.append(title)
 const tag=['mp4','webm'].includes(ext)?'video':['jpg','png','webp'].includes(ext)?'img':['mp3','wav'].includes(ext)?'audio':null
 if(tag){const media=node(tag);media.controls=true;media.src=url;media.preload='metadata';row.append(media)}
 if(!mobile){const a=node('a','Download '+ext.toUpperCase());a.href=url;a.download=filename;row.append(a)}
 else if(ext==='mp4')row.append(button('Save another copy',()=>save(j.output,filename,true)))
 else if(['txt','json'].includes(ext))j.output.text().then(t=>row.append(node('pre',t)))
 $('output').prepend(row)
}
async function server(action,body,k){
 const r=await fetch('/'+action,{method:action==='status'?'GET':'POST',headers:{'x-takechain':'1',...(k?{'api-key':k}:{})},body})
 const d=await r.json()
 if(!r.ok)throw Error(d.error)
 const prior=new Map(jobs.map(j=>[j.uid,j.completed]))
 const advanced=d.jobs.some(j=>prior.has(j.uid)&&j.completed>prior.get(j.uid))
 jobs.splice(0,jobs.length,...d.jobs)
 if(advanced)account.generation(account.value())
 serverBusy=d.running;status(d.message);draw()
 return d
}
function draw(){
 $('queue').replaceChildren()
 const waiting=jobs.filter(j=>j.state!=='Done')
 $('summary').textContent=jobs.length?(jobs.length-waiting.length)+' of '+jobs.length+' completed · '+waiting.reduce((n,j)=>n+j.shots.length-j.completed,0)+' renders left':'Add a draft or run it directly.'
 for(const j of jobs){
 const row=node('div','','job')
 row.append(node('strong','Job '+j.id+(j.paid?' · PAID · ':' · ')+(j.mode==='sequence'?(j.duration??j.shots.length*15)+' s · ':'')+j.state),node('small',j.shots[0]))
 const info=node('details');info.append(node('summary',j.model))
 if(j.visualStyle?.name)info.append(node('p','Style · '+j.visualStyle.name))
 if(j.approval){
 row.append(node('p','Sogni estimate · '+JSON.stringify(j.approval)))
 if(!busy&&!serverBusy)row.append(button('Review and approve',()=>lock(async()=>{
 if(!confirm('Approve '+j.approval.totalEstimatedCapacityUnits+' '+j.approval.tokenType+' capacity units for job '+j.id+'? Paid usage may apply.'))return
 const r=await fetch(api+'creative-agent/workflows/'+encodeURIComponent(j.remote)+'/confirm-cost',{method:'POST',headers:{'Content-Type':'application/json','api-key':key()},body:JSON.stringify({decision:'confirm',acceptedCostPreview:j.approval})})
 if(!r.ok)throw Error('Approval failed. Resume to refresh the estimate.')
 j.approval=null;if(mobile)await store()
 status('Approved. Resume the batch to collect results.')
 })))
 }
 if(j.remote||j.projectId)info.append(node('p','Sogni ID '+(j.remote||j.projectId)))
 for(const a of j.refs)info.append(node('p',a.tag+' · '+a.role+' · '+a.name))
 j.shots.forEach((s,i)=>info.append(node('p',(i+1)+' · '+(s||'Continue'))))
 row.append(info)
 if(!busy&&!serverBusy&&mobile&&j.state==='Done')row.append(button('Forget local copy',()=>lock(async()=>{
 if(!confirm('Remove this result and queue record from Takechain? Published gallery videos stay on the phone.'))return
 jobs.splice(jobs.indexOf(j),1);await store();location.reload()
 })))
 if(!busy&&!serverBusy&&j.state!=='Done')row.append(button('Remove',()=>lock(async()=>{
 if(mobile){jobs.splice(jobs.indexOf(j),1);await store()}else await server('remove/'+j.uid)
 })))
 $('queue').append(row);gallery(j)
 }
 $('run').textContent=serverBusy?'Running in Docker':!waiting.length?'Run current draft':waiting.some(j=>j.completed||j.state!=='Waiting')?'Resume batch':'Run batch'
 $('run').disabled=$('add').disabled=busy||serverBusy
 $('pause').hidden=mobile?!running:!serverBusy
 $('meter').max=jobs.reduce((n,j)=>n+j.shots.length,0)||1
 $('meter').value=jobs.reduce((n,j)=>n+j.completed,0)
 $('statusLine').textContent=running||serverBusy?'●  Rendering · '+$('summary').textContent:''
 if(!$('history').hidden&&localSnapshot!==completedSnapshot())historyView()
 if(!$('output').children.length)$('emptyGallery').hidden=false;else $('emptyGallery').hidden=true
}
async function enqueue(){
 const mode=$('mode').value,n=Number($('copies').value)
 if(!Number.isInteger(n)||n<1||n>100)throw Error('Choose 1–100 copies per addition.')
 if(sequence()&&!$('durationEditor').hidden)throw Error('Apply or cancel the custom duration first.')
 const visualStyle=visual.snapshot()
 let params={},model=$('model').value,media='video',singlePrompt
 let refs=referenceDraft().map(({tag,file,seconds,kind,role,timeline,start})=>({tag,file,name:file.name,seconds,kind,role,...(timeline?{timeline,start}:{})}))
 const {shots,identity,personas,personaText}=mode==='workflow'?{shots:[''],identity:'',personas:[],personaText:''}:prepareCast(texts(),sequence()?$('identity').value.trim():'',refs)
 if(mode==='sequence'){
 if(picked()?.tags?.includes('premium')&&!confirm('This H3 model is marked Premium. Queue '+(shots.length*n)+' renders with subscription billing? Check your plan before running.'))return false
 if(!refs.length||!shots[0])throw Error('Choose a visual reference and describe the first shot.')
 for(const a of refs)if(a.kind==='video'&&!a.seconds)a.seconds=await duration(assets.find(x=>x.tag===a.tag).url)
 sourceWindow({refs,shots,duration:+$('length').value,model,controlNet:guideSettings()},0)
 if((control()||sourceAsset()||shots.length>12)&&!confirm('Queue '+(shots.length*n)+' separate Sogni renders for '+n+' video'+(n>1?'s':'')+'? Each request can use plan capacity or Spark. Longer jobs need extra storage and time.'))return false
 }else if(mode==='single'){
 const m=catalog.find(x=>x.id===$('pick').value)
 if(!m)throw Error('Choose a model')
 media=m.mediaType;model=m.id;params=JSON.parse($('options').value)
 if(!params||typeof params!=='object'||Array.isArray(params))throw Error('Enter a JSON object')
 if(m.tags?.includes('premium')&&!confirm('Paid model · '+m.name+' × '+n+'. Running this job can spend Premium Spark at Sogni rates. Add this paid job to the queue?'))return false
 if(isEdit(model)){
 const pictures=refs.filter(r=>r.kind==='image')
 if(pictures.length>3)throw Error('Qwen Image Edit supports up to three photos. Tap a character portrait to select fewer views.')
 if(pictures.length&&(!params.contextImages||personas.length))params.contextImages=pictures.map(r=>r.tag)
 if(personas.length){
 const names=new Map(personas.map(p=>['@'+p.handle,p.name+' (reference '+pictures.flatMap((a,i)=>a.persona==='@'+p.handle?[i+1]:[]).join(', ')+')']))
 singlePrompt=[shots[0],personaText].join('\n').replace(/@[\w-]+/g,t=>names.get(t)||t)
 }
 }
 verify(JSON.stringify(params),refs)
 refs=refs.filter(a=>JSON.stringify(params).includes('"'+a.tag+'"'))
 }else{
 params=JSON.parse($('plan').value)
 if(!params.input?.steps?.length&&!params.workflowId)throw Error('Select a workflow or enter steps.')
 shots[0]=params.input?.title||params.workflowId||'Workflow';model='Sogni workflow';media='artifact';refs=[]
 if(!confirm('Queue this workflow with subscription billing? Starting it authorizes the selected steps. External vendors can charge Premium Spark even with a subscription. Check your plan and models before proceeding.'))return false
 }
 for(let i=0;i<n;i++){
 const j={mode,model,media,controlNet:guideSettings(),personas,personaText,singlePrompt,visualStyle,duration:sequence()?+$('length').value:undefined,
 square:$('shape').selectedIndex===2,genre:$('genre').value,writerNotes:$('writerNotes').value,created:Date.now(),assistantModel:$('llm').value,assistantStyle:$('style').value,paid:mode==='single'&&catalog.find(m=>m.id===model)?.tags?.includes('premium'),params,id:++seq,uid:crypto.randomUUID(),shots,identity,refs,pin:mode==='sequence'&&!control()&&$('pin').checked,portrait:$('shape').selectedIndex===1,files:[],completed:0,state:'Waiting'}
 if(mobile){jobs.push(j);try{await store()}catch(e){jobs.pop();throw e}}
 else{
 const form=new FormData();form.append('job',JSON.stringify(j,(k,v)=>k==='file'?undefined:v))
 for(const [index,asset] of refs.entries()){
  if(!asset.timeline){form.append('asset'+index,asset.file);continue}
  note('Saving the source MP4 to Docker…')
  const response=await fetch('/source/'+j.uid,{method:'POST',headers:{'x-takechain':'1'},body:asset.file})
  if(!response.ok)throw Error((await response.json()).error||'Source upload failed.')
 }
 await server('add',form)
 }
 }
 note(n+' saved to the queue.');draw();if(!running)tab('queueTab');return true
}
let running=false
$('add').onclick=()=>lock(enqueue)
$('pause').onclick=()=>{if(mobile)paused=true;else server('pause').catch(e=>status(safe(e)));$('pause').textContent='Pausing…'}
async function batch(){
 const apiKey=key()
 if(jobs.some(j=>j.paid&&j.state!=='Done')&&!confirm('Run the marked paid jobs using Premium Spark?'))return
 if(jobs.some(j=>j.state==='Interrupted'||j.state==='Stopped')&&!confirm('Check Sogni first. An interrupted render may have finished remotely. Retry missing work?'))return
 $('pause').textContent='Pause after current shot'
 if(!mobile){
 if(!jobs.some(j=>j.state!=='Done')&&!await enqueue())return
 await server('run',null,apiKey)
 return
 }
 Takechain.background(true,'Preparing your batch')
 let client,current
 try{
 if(!jobs.some(j=>j.state!=='Done')&&!await enqueue())return
 paused=false;running=true;draw()
 client=await SogniClient.createInstance({apiKey,appId:'takechain-'+crypto.randomUUID(),appSource:'takechain'})
 for(const j of jobs){
 if(j.state==='Done')continue
 if(paused)break
 current=j
 while(j.completed<j.shots.length&&!paused){
 const i=j.completed
 j.state='Shot '+(i+1)+' of '+j.shots.length;draw();status('Job '+j.id+' · '+j.state)
 Takechain.progress($('msg').textContent)
 await store()
 const blob=await render(j,i,client,()=>frame(j.files[i-1],sequencePlan(j)[i-1]),store,apiKey,cutReference)
 account.generation(apiKey)
 j.files.push(blob);j.completed++;if(j.projectId)(j.projectIds??=[]).push(j.projectId);j.projectId=null;await store()
 if(j.mode==='sequence')show(blob,'Job-'+j.id+'-Shot-'+(i+1),'clips')
 }
 if(j.completed<j.shots.length){j.state='Paused';await store();break}
 j.state='Exporting';draw();Takechain.progress('Saving job '+j.id)
 const result=j.mode==='sequence'?await join(j.files,sequencePlan(j)):j.files[0]
 j.ext=extension(result.type,j.media)
 if(['mp4','webm'].includes(j.ext)&&!await save(result,'Takechain-'+j.uid+'.'+j.ext))throw Error('Gallery save failed. Free space and resume.')
 j.output=result;j.files=[];j.finished=Date.now();j.state='Done'
 await store();draw()
 }
 status(jobs.every(j=>j.state==='Done')?'Batch complete · videos saved to Movies/Takechain':'Paused · resume when ready')
 }catch(e){if(current){current.state='Stopped';await store()}throw e}
 finally{running=false;Takechain.background(false,'');client?.dispose?.()}
}
$('run').onclick=()=>lock(batch)
$('join').onclick=()=>lock(async()=>{
 const blob=await join([...$('local').files].sort((a,b)=>a.name.localeCompare(b.name)))
 show(blob,'Local','output');if(mobile)await save(blob,'Local-'+Date.now()+'.mp4')
})
async function init(){
 $('add').disabled=$('run').disabled=true
 await account.ready
 const models=await (await fetch('models.json')).json()
 tools=await (await fetch('tools.json')).json()
 $('tool').replaceChildren(...tools.map(n=>new Option(n,n)));catalogLoaded(models);await startLibrary()
 pairing=setupPairing(()=>Promise.all([library?.refresh(),saved.refresh()]))
 if(mobile){await restore();navigator.storage?.persist?.().catch(()=>{})}
 else{
 await server('status')
 const poll=async()=>{try{if(!busy&&serverBusy)await server('status')}catch{status('Reconnecting to Docker…')}finally{setTimeout(poll,1700)}}
 setTimeout(poll,1700)
 }
 draw()
}
const icons={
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
let timer,remote=[],historyKey='',historyClient,historyGeneration=0,historySync=null,mediaFilter='all',localSnapshot=''
const historyUrls=new Map()
function flash(msg){clearTimeout(timer);$('feedback').textContent=msg;timer=setTimeout(()=>$('feedback').textContent='',4600)}
let previousTab='create'
function tab(name){
 if(name==='settings'){
  const from=document.querySelector('main>section:not([hidden])')?.id
  if(from&&from!=='settings')previousTab=from
 }
 for(const section of document.querySelectorAll('main>section'))section.hidden=section.id!==name
 for(const b of document.querySelectorAll('[data-tab]')){b.classList.toggle('selected',b.dataset.tab===name);b.setAttribute('aria-current',b.dataset.tab===name?'page':'false')}
 if(name==='history'){
  historyView()
  if(account.value())void syncHistory()
 }
 if(name==='models')catalogUI.open()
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
 $('add').textContent='＋ Add to queue · '+count+' '+(mode==='workflow'?'workflow':m?.mediaType||'video')+(count>1?'s':'')+(sequence()?' · '+fmt(+$('length').value):'')
}
function modelFields(){
 const type=catalog.find(m=>m.id===$('pick').value)?.mediaType
 $('dimensions').hidden=type!=='image';$('timing').hidden=!['audio','video'].includes(type)
 let v;try{v=JSON.parse($('options').value)}catch{return}
 for(const [id,k] of [['width','width'],['height','height'],['seconds','duration']])$(id).value=v?.[k]??''
}
const cloudOptions={generate_image:['krea-2-turbo','z-turbo','ming-image-design','flux-3-klein','qwen-2512','gpt-image-2','seedream-5-5'],generate_video:['ltx25','ltx23','wan22','minimax-h3-t2v','minimax-h3-fasth3-t2v-turbo','minimax-h3-r2v-turbo','seedance2','seedance2-5','happywan','wan3.0-video']}
function cloudFields(){
 let p;try{p=JSON.parse($('plan').value)}catch{return}
 const step=p?.input?.steps?.[0],args=step?.arguments
 $('cloudFields').hidden=!args
 const options=cloudOptions[step?.toolName]||[]
 const m=args?.model||''
 $('cloudModel').replaceChildren(new Option('Workflow default',''),...[...new Set([...options,...(m?[m]:[])])].map(x=>new Option(x,x)))
 $('cloudModel').value=m
 $('cloudModel').disabled=!options.length&&!m
 $('brief').value=args?.prompt||''
 $('advancedPlan').open=!options.length||!!p.workflowId||p.input?.steps?.length>1
}
function editPlan(){
 try{
 const p=JSON.parse($('plan').value),a=p.input.steps[0].arguments
 if($('cloudModel').value)a.model=$('cloudModel').value;else delete a.model
 if($('brief').value)a.prompt=$('brief').value;else delete a.prompt
 $('plan').value=JSON.stringify(p,null,2)
 }catch{flash('Correct the workflow JSON first.')}
}
// Saved prompts carry editable text, not the rendered SDK request or references.
function promptDraft(){
 const mode=$('mode').value
 let style
 try{style=visual.snapshot()}catch{} // Invalid style notes do not prevent saving the scene.
 if(mode==='workflow')return {media:'workflow',shots:[$('brief').value],active:0,style}
 if(!sequence())return {media:$('kind').value||'text',shots:[$('s0').value],active:0,style}
 return {media:'video',shots:fields.slice(1,count()+1).map(f=>f.value),
  duration:+$('length').value,identity:$('identity').value,active:current,style}
}
function applySavedStyle(payload,name,fromEditor=false){
 let prior
 try{prior=visual.snapshot()}catch{}
 if(!fromEditor&&($('visualNotes').value.trim()||prior)&&
   (prior?.preset!==payload.preset||prior?.strength!==payload.strength||prior?.notes!==payload.notes)&&
   !confirm('Replace the current style with “'+name+'”? Your prompt will stay the same.'))return false
 visual.restore({...payload,customName:name})
}
function applySavedPrompt(p,append){
 const workflow=$('mode').value==='workflow'
 const full=Number.isInteger(p.duration)
 const target=workflow?$('brief'):fields[current+1]
 const withStyle=!append&&!!p.style
 const changeLook=withStyle&&($('visualNotes').value.trim()||$('looks').querySelector('[aria-pressed=true]')?.dataset.look!=='none')
 if(withStyle&&!full&&$('visualStyle').hidden)throw Error('This prompt includes a visual style. Use an image or video workflow, or append just the text.')
 if(full){
  if(shotPlan(p.duration).length!==p.shots.length)throw Error('The saved shots no longer match the sequence length.')
  const model=catalog.find(x=>x.id===$('model').value&&isSequence(x.id))||catalogUI.initial()
  if(!model||!isSequence(model.id))throw Error('No H3 reference model is available in the current catalog.')
  if((!sequence()||changeLook||fields.some(f=>f.value.trim()))&&
   !confirm((sequence()?'Replace the current sequence':'Switch to H3 Reference and replace the current draft')+' with the saved shots, timing and continuity notes'+(withStyle?' and style':'')+'? Attached references stay in place.'))return false
  if(!sequence())choose(model)
  fields.slice(1).forEach((field,i)=>field.value=p.shots[i]||'')
  $('identity').value=p.identity||''
  current=0
  setTime(p.duration,![15,30,60,120].includes(p.duration))
 }else{
  if(workflow){
   let plan
   try{plan=JSON.parse($('plan').value)}catch{}
   if(!plan?.input?.steps?.[0]?.arguments)throw Error('Select a workflow with editable instructions first.')
  }
  if(!append&&(target.value.trim()||changeLook)&&
   !confirm('Replace the current prompt'+(withStyle?' and style':'')+'? Other shots and references will stay in place.'))return false
  target.value=append&&target.value.trim()?target.value+'\n'+p.shots[0]:p.shots[0]
  if(workflow)editPlan()
  else showShot(current)
 }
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
  const job=j.origin?jobs.find(x=>x.remote===j.id||x.projectIds?.includes(j.id))||await remoteSettings(j):j
  if(epoch!==historyGeneration||busy)return
  const cloud=job.mode==='workflow'
  const shots=cloud?[job.params?.input?.steps?.[0]?.arguments?.prompt]:job.shots
  if(!shots?.some(s=>typeof s==='string'&&s.trim()))return flash('No prompt text is available for this generation.')
  const p={media:cloud?'workflow':job.media||catalog.find(m=>m.id===job.model)?.mediaType||'text',
   shots:[...shots],style:job.visualStyle}
  if(job.mode==='sequence'){
   p.duration=job.duration??shots.length*15
   p.identity=job.identity||''
  }
  saved.savePrompt(p)
 }catch(e){if(epoch===historyGeneration)flash(safe(e))}
}
function installUI(){
 for(const el of document.querySelectorAll('[data-icon]'))el.insertAdjacentHTML('afterbegin','<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[el.dataset.icon]+'"/></svg>')
 for(const b of document.querySelectorAll('[data-tab]'))b.onclick=()=>tab(b.dataset.tab)
 catalogUI=modelBrowser({hasCast:()=>attached.length>0,choose,chooseTool:v=>{$('mode').value='workflow';$('tool').value=v;selectTool();$('mode').onchange()},back:()=>tab('create'),locked:()=>busy})
 $('browseModel').onclick=()=>tab('models')
 $('account').onclick=()=>tab('settings')
 $('closeKey').onclick=()=>tab(previousTab)
 account=setupAccount(()=>{
  backup?.updateControls()
  historyGeneration++
  historySync?.abort()
  historySync=null
  remote=[]
  historyKey=''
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
   releaseHistoryUrls()
  }
 },{stopBackup:()=>backup.stopForKeyChange(),onStored:()=>backup.refresh()})
 backup=setupBackup({account,tab,flash})
 saved=savedLibrary({readPrompt:promptDraft,readStyle:visual.snapshot,
  applyStyle:applySavedStyle,applyPrompt:applySavedPrompt,flash,locked:()=>busy})
 for(const filter of document.querySelectorAll('.historyKinds button'))filter.onclick=()=>{
  selectMedia(filter.dataset.media)
  historyView()
 }
 $('query').oninput=$('scope').onchange=historyView
 $('model').onchange=headline;$('length').addEventListener('change',headline)
 $('options').oninput=modelFields
 for(const [id,k] of [['width','width'],['height','height'],['seconds','duration']])$(id).oninput=()=>{
 try{const obj=JSON.parse($('options').value);if($(id).value)obj[k]=+$(id).value;else delete obj[k];$('options').value=JSON.stringify(obj,null,2)}catch{flash('Correct the advanced options first.')}
 }
 $('cloudModel').onchange=$('brief').oninput=editPlan;$('plan').onchange=cloudFields
 $('sync').onclick=()=>account.value()?syncHistory():openKey()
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
 const media=catalog.find(m=>m.id===x.modelId)?.mediaType
 const count=x.renderCount||x.jobs?.length||1
 const desc=count+(count===1?' render':' renders')+' · '+(x.appSource||'Sogni')+(x.renderCount?' · Saved record':'')
 return {uid:'remote-'+x.id,origin:'remote',id:x.id,model:x.modelId,modelName:x.modelName,finished:x.finishedAt,media,state:x.status||'Completed',shots:[desc],mode:'single',refs:[]}
}
function workflowRecord(x){
 const plan=x.input?.steps?x.input:x.plan?.steps?x.plan:null
 const seconds=Number(x.createTime)
 const finished=seconds>0?(seconds<1e11?seconds*1000:seconds):Date.parse(x.createdAt)||0
 const kinds=(x.artifacts||[]).map(a=>a.mediaType||a.mimeType?.split('/')[0]||a.type)
 const lastTool=plan?.steps?.at(-1)?.toolName||''
 const media=kinds.find(m=>['image','video'].includes(m))||(/video/i.test(lastTool)?'video':/image/i.test(lastTool)?'image':undefined)
 return {uid:'workflow-'+x.workflowId,id:x.workflowId,origin:'workflow',model:x.title||plan?.title||'Cloud workflow',state:x.status,shots:[plan?.steps?.[0]?.arguments?.prompt||x.workflowId],finished,refs:[],params:plan?{input:plan,mediaReferences:x.mediaReferences}:null,mode:'workflow',media,artifacts:x.artifacts||[]}
}
function mergeAccount(rows){
 const map=new Map(remote.map(j=>[j.uid,j]))
 for(const row of rows)map.set(row.uid,row)
 remote=Array.from(map.values())
 if(!$('history').hidden)historyView()
}
async function loadProjects(epoch){
 const client=await accountClient()
 if(epoch!==historyGeneration)return
 const recent=await client.projects.listRecent({since:Date.now()-7*86400000,limit:100})
 if(epoch!==historyGeneration)return
 let saved=[],warning=''
 try{
  const index=await projectIndex(client.account.currentAccount.walletAddress)
  saved=await index.list()
  if(epoch!==historyGeneration)return
  if(recent.length)await index.remember(recent)
 }catch{warning='Device index unavailable.'}
 if(epoch===historyGeneration)mergeAccount([...saved,...recent].map(projectRecord))
 return warning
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
  if(data.next==null)remote=remote.filter(j=>j.origin!=='workflow'||seen.has(j.id))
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
 $('sync').disabled=true
 $('historyState').textContent='Checking recent projects and workflows…'
 try{
  const [projects,flows]=await Promise.allSettled([loadProjects(epoch),loadWorkflows(account.value(),request.signal)])
  if(epoch!==historyGeneration)return
  const warnings=[]
  if(projects.status==='rejected')warnings.push('Recent projects unavailable.')
  else if(projects.value)warnings.push(projects.value)
  if(flows.status==='rejected')warnings.push('Workflow sync incomplete.')
  const count=remote.filter(x=>x.origin==='remote').length
  const describe=(n,noun)=>n+' '+noun+(n===1?'':'s')
  $('historyState').textContent=[describe(count,'project')+' · '+describe(remote.length-count,'workflow'),...warnings,
   warnings.length?'Check Settings or refresh to retry.':''].join(' ').trim()
 }finally{
  if(historySync===request){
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
 const item={id,modelId:x.model?.id,modelName:x.model?.name,status:x.status,jobs:x.completedWorkerJobs,finishedAt:x.endTime}
 const rec=projectRecord(item)
 if(item.jobs?.length)projectIndex(c.account?.currentAccount?.walletAddress).then(index=>index.remember([item])).catch(()=>{})
 selectMedia('all')
 remote=[rec,...remote.filter(v=>v.uid!==rec.uid)];$('scope').value='remote';$('query').value=id;$('historyState').textContent='Showing the matching project.';historyView()
 }catch(e){flash(safe(e))}
}
async function remoteSettings(j){
 const c=await accountClient()
 if(j.mode==='workflow'){
 const w=workflowRecord(await c.workflows.get(j.id))
 if(!w.params)throw Error('Sogni did not return a reusable plan for this workflow.')
 return w
 }
 const x=await c.projects.getStatus(j.id)
 const m=x.model?.id||j.model
 const p=x.params||x.parameters||x.settings||x.request?.params||x
 const params={}
 for(const k of ['width','height','steps','guidance','seed','frames','fps','duration','scheduler','sampler','negativePrompt','strength','sizePreset','network'])if(['number','string','boolean'].includes(typeof p[k]))params[k]=p[k]
 const seed=x.completedWorkerJobs?.[0]?.seedUsed
 if(!('seed' in params)&&seed>=0)params.seed=seed
 const prompt=p.positivePrompt||p.prompt||x.positivePrompt||x.prompt
 return {...j,model:m,shots:[typeof prompt==='string'?prompt:''],params}
}
async function reuse(j){
 if(busy)return flash('Wait for the current operation to finish before replacing the draft.')
 const epoch=historyGeneration
 try{
 let item=j
 if(j.origin){
 const local=jobs.find(x=>x.remote===j.id||x.projectIds?.includes(j.id))
 item=local||await remoteSettings(j)
 }
 if(epoch!==historyGeneration||busy)return
 const m=item.mode||'sequence'
 if(m==='single'&&!catalog.some(x=>x.id===item.model))throw Error('This model is missing from the catalog. Refresh the catalog and try again.')
 if(m==='sequence'&&![...$('model').options].some(o=>o.value===item.model))throw Error('This sequence model is unavailable.')
 if(m==='workflow'&&!item.params)throw Error('No workflow plan was retained.')
 if((fields.some(f=>f.value.trim())||assets.length||$('brief').value.trim())&&!confirm('Replace the current draft with these settings? Queued jobs are unchanged.'))return
 for(const a of assets)URL.revokeObjectURL(a.url)
 attached.splice(0);assets.splice(0);ids={image:0,video:0,audio:0}
 const missing=[]
 for(const p of item.personas||[]){
 const refs=(item.refs||[]).filter(a=>a.persona===personaTag(p))
 const voice=refs.find(a=>a.kind==='audio')
 if(refs.some(a=>a.kind==='image'&&a.file)){
 attached.push({...p,skip:[],photos:refs.filter(a=>a.kind==='image'&&!a.sheet).map(a=>a.file),sheet:refs.find(a=>a.sheet)?.file,voice:voice?.file,voiceSeconds:voice?.seconds})
 }else{
 const found=library?.list().find(a=>a.id===p.id&&a.handle===p.handle)
 if(found)attached.push({...found,skip:p.skip,mute:p.mute})
 else missing.push(personaTag(p))
 }
 }
 for(const a of item.refs||[]){
 if(a.persona)continue
 if(!a.file){missing.push(a.tag+' '+a.name);continue}
 assets.push({...a,url:URL.createObjectURL(a.file)});ids[a.kind]=Math.max(ids[a.kind],Number(a.tag.match(/\d+$/)?.[0]||0))
 }
 $('mode').value=m;current=0;$('length').value=m==='sequence'?(item.duration??item.shots.length*15):30;customDuration=![15,30,60,120].includes(+$('length').value)
 $('shape').selectedIndex=item.square?2:item.portrait?1:0;
 $('genre').value=item.genre||'Follow my prompt';$('writerNotes').value=item.writerNotes||'';$('vision').checked=false;$('videoVision').checked=false;$('writerStatus').textContent=''
 $('guide').value=item.controlNet?.name??'depth'
 $('guideStrength').value=String(item.controlNet?.strength??1).replace(/^0\./,'.')
 $('keepAudio').checked=item.controlNet?.preserveAudio??true
 $('pin').checked=!!item.pin
 $('identity').value=item.identity||'';$('copies').value='1'
 fields.slice(1).forEach((f,i)=>f.value=item.shots[i]||'')
 if(item.assistantModel)$('llm').value=item.assistantModel
 if(item.assistantStyle)$('style').value=item.assistantStyle
 visual.restore(item.visualStyle)
 previous=null;$('undo').disabled=true;active=fields[1]
 if(m==='sequence'){$('kind').value='video';$('model').value=item.model}
 if(m==='single'){
 $('find').value='';$('kind').value=catalog.find(x=>x.id===item.model).mediaType;populate();$('pick').value=item.model;describe()
 if(item.params)$('options').value=JSON.stringify(item.params,null,2)
 modelFields()
 }
 if(m==='workflow'){
 const tool=item.params.workflowId||item.params.input?.steps?.[0]?.toolName
 if(tool&&![...$('tool').options].some(x=>x.value===tool))$('tool').add(new Option(tool,tool))
 loadBrowser();$('tool').value=tool||'';$('plan').value=JSON.stringify(item.params,null,2);$('explain').textContent='Review the restored workflow before submitting.';cloudFields()
 }
 $('mode').onchange();renderAssets();note('');tab('create')
 $('notice').textContent='Settings restored as a draft.'+(missing.length?' Reattach '+missing.join(', ')+'.':'')+(item.origin?' Only available account fields were restored. Check the prompt, references and model inputs.':'')+' Nothing has been submitted.'
 }catch(e){flash(safe(e))}
}
function completedSnapshot(){return jobs.filter(j=>j.state==='Done').map(j=>j.uid).join(',')}
function releaseHistoryUrls(){
 for(const url of historyUrls.values())URL.revokeObjectURL(url)
 historyUrls.clear()
}
function historyView(){
 const list=$('historyList'),q=$('query').value.trim().toLowerCase(),scope=$('scope').value
 list.replaceChildren()
 releaseHistoryUrls()
 localSnapshot=completedSnapshot()
 const rows=[...jobs.filter(j=>j.state==='Done').reverse(),...remote].filter(j=>{
 if(mediaFilter!=='all'&&(j.mode==='sequence'?'video':j.media)!==mediaFilter&&
    !j.artifacts?.some(a=>[a.mediaType,a.type,a.mimeType?.split('/')[0]].includes(mediaFilter)))return false
 if(scope==='local'&&j.origin||scope==='remote'&&!j.origin||scope==='workflow'&&j.mode!=='workflow')return false
 return [labelOf(j),j.id,j.model,j.identity,j.personaText,...j.shots,...(j.projectIds||[])].join(' ').toLowerCase().includes(q)
 }).sort((a,b)=>(b.finished||b.created||0)-(a.finished||a.created||0))
 if(!rows.length)list.append(node('p',q||scope!=='all'||mediaFilter!=='all'?'No matching generations.':'No generations to show yet.'))
 for(const j of rows){
 const card=node('article','','record'),head=node('div','','row'),meta=node('div','','meta'),body=node('div'),foot=node('div','','row')
 const local=!j.origin,time=j.finished||j.created
 meta.append(node('small',(local?'Takechain':j.origin==='workflow'?'Workflow':'Sogni')+' · '+j.state+(j.mode==='sequence'?' · '+(j.duration??j.shots.length*15)+'s':''),'stamp'),node('h3',labelOf(j)),node('p',j.shots[0]||'No prompt'),node('small',time?new Date(time).toLocaleString():'Earlier generation','stamp'))
 if(local&&j.output&&['mp4','webm','jpg','webp','png'].includes(j.ext)){
 const el=node(['mp4','webm'].includes(j.ext)?'video':'img','','thumb')
 el.muted=true;el.playsInline=true;el.preload='metadata';el.loading='lazy'
 const src=mobile?URL.createObjectURL(j.output):'/gallery/'+j.output
 if(mobile)historyUrls.set(j.uid,src)
 el.src=src;head.append(el)
 }
 if(j.visualStyle?.name)meta.append(node('small','Style · '+j.visualStyle.name,'stamp'))
 if(j.origin==='remote')meta.append(node('small',(j.media?j.media.toUpperCase()+' · ':'')+j.id,'stamp'))
 head.append(meta);card.append(head,body,foot)
 foot.append(button('View',async()=>{
 if(body.childNodes.length){body.replaceChildren();return}
 try{
 if(local){
 const output=[...$('output').children].find(e=>e.dataset.uid===j.uid)
 if(output){tab('gallery');output.scrollIntoView({block:'center'});return}
 }else{
 const epoch=historyGeneration,c=await accountClient()
 const files=j.mode==='workflow'?(await c.workflows.get(j.id)).artifacts:(await c.projects.getResult(j.id,{kind:j.media})).jobs
 if(epoch!==historyGeneration||!card.isConnected)return
 for(const f of files||[]){
 if(f.sensitiveContentWithheld||f.urlUnavailable==='sensitiveContent')continue
 if(!/^https:\/\//i.test(f.url||''))continue
 const type=f.kind||f.mediaType||f.mimeType?.split('/')[0]||f.type||j.media
 if(!['video','image','audio'].includes(type))continue
 const el=node(type==='image'?'img':type);el.controls=true;el.playsInline=true;el.referrerPolicy='no-referrer'
 el.onerror=()=>el.replaceWith(node('p','This media is no longer available.'))
 el.src=f.url;body.append(el)
 }
 }
 if(!body.childNodes.length)body.append(node('p','No playable result available from Sogni. The file may have expired.'))
 }catch(e){body.append(node('p',safe(e)))}
 }),button('Reuse settings',()=>reuse(j),'primary'))
 const saveActions=node('div','','savedHistory')
 saveActions.append(button('Save prompt',()=>saveHistoryPrompt(j),'link'))
 if(j.visualStyle?.direction)saveActions.append(button('Save style',()=>saved.saveStyle(j.visualStyle),'link'))
 card.append(saveActions)
 list.append(card)
 }
}
installUI();init().catch(e=>{status('Could not restore queue · '+safe(e));flash(safe(e))})
