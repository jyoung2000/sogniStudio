import {coverage,activePlan,badgeText} from './coverage.mjs'
import {cloudOptions,cloudModelKey} from './cloud-models.mjs'
import {referenceImageModel} from './image-flow.mjs'
import {imageReferenceSpec} from './image-references.mjs'
import {isControl,isTextSequence} from './engine.mjs'
// Workflow suggestions for the bundled catalog. Direct model IDs remain searchable.
export const isSequence = id => isControl(id)||/^minimax-h3-.*_r2v/.test(id)
export const isEdit = id => /^qwen_image_edit_2511/.test(id)
export function flow(m) {
 const id=m.id
 if(m.mediaType==='video'){
  if(isControl(id))return 'Recreate video · H3 Control'
  if(isSequence(id))return 'Reference to video'
  if(/_t2v/.test(id))return 'Text to video'
  if(/_i2v/.test(id))return 'Image to video'
  if(/_flf/.test(id))return 'First and last frame'
  if(/_ia2v/.test(id))return 'Image and audio to video'
  if(/_[as]2v/.test(id))return 'Sound to video'
  if(/_v2v/.test(id))return 'Video to video'
  if(/vsr/.test(id))return 'Upscale video'
  if(/animate/.test(id))return 'Animate character'
  if(/wan3|seedance|happywan/.test(id))return 'Multi-input video'
  return 'Other video tools'
 }
 if(m.mediaType==='image'){
  if(/upscal|esrgan|imagesr|vsr/.test(id))return 'Upscale image'
  if(/rembg|background_removal/.test(id))return 'Remove background'
  if(/edit|kontext|inpaint/.test(id))return 'Edit image'
  if(/segment|depth|layer|matting/.test(id))return 'Other image tools'
  return 'Text to image'
 }
 return {audio:'Generate audio',model:'3D generation',text:'Text generation'}[m.mediaType]||m.mediaType
}
const $=id=>document.getElementById(id)
const el=(tag,text='',cls='')=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e}
const family=m=>isSequence(m.id)||isTextSequence(m.id)?'H3':m.name.split(/[ .-]/)[0].slice(0,3).toUpperCase()
const factory={video:'Reference to video',image:'Text to image'}
const photos='Reference to image'
const acceptsPhotos=m=>m.mediaType==='image'&&referenceImageModel(m.id)
const inFlow=(m,name)=>name===photos?acceptsPhotos(m):flow(m)===name
// Only named visual tools are available before sign-in. Account templates
// and utility steps still belong in the full Workflow dropdown.
const cloudWorkflows={
 video:new Set(['generate_video','upscale_video','animate_photo','video_to_video','stitch_video','orbit_video','dance_montage','sound_to_video','extend_video','replace_video_segment','overlay_video','add_subtitles']),
 image:new Set(['generate_image','edit_image','remove_background','segment_image','apply_style','restore_photo','upscale_image','change_angle'])
}
export function modelBrowser({hasCast,hasReferences,imageCount,choose,chooseTool,back,locked,flash}){
 let items=[],hosted=[],active,source,medium='video',createType='video',category=factory.video,filtered=true,tool=''
 let plan='',protectedMode=false,priorFilter=false
 const allowed=m=>!protectedMode||coverage(m)==='included'
 const modelKey='takechain.defaultModels'
 let choices={}
 try{
  const value=JSON.parse(localStorage.getItem(modelKey))
  if(value&&typeof value==='object'&&!Array.isArray(value))choices=value
 }catch{}
 // Some image models also accept a plain prompt. Keep the two preferences
 // independent even when the same model is available in both workflows.
 let photoModel=''
 const activeFlow=m=>photoModel===m.id&&acceptsPhotos(m)?photos:flow(m)
 const choiceKey=(m,name)=>m.mediaType+':'+name
 // Setting a default never replaces an open draft. It applies the next time
 // this workflow is selected, including automatic reference-mode switches.
 function defaultButton(button,key,id,name,compact=false){
  const selected=choices[key]===id
  const label=(selected?'Clear default':'Set default')+' · '+name
  button.setAttribute('aria-pressed',String(selected))
  button.setAttribute('aria-label',label)
  button.title=label
  button.innerHTML='<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" fill="'+(selected?'currentColor':'none')+'"><path d="m12 2 3.05 6.42 7.05.91-5.16 4.9 1.32 7-6.26-3.45-6.26 3.45 1.32-7L1.9 9.33l7.05-.91z"/></svg>'
  if(!compact)button.append(selected?'Default':'Set default')
  button.onclick=()=>{
   if(locked())return
   if(selected)delete choices[key]
   else choices[key]=id
   try{localStorage.setItem(modelKey,JSON.stringify(choices))}
   catch{flash('Storage unavailable. Model defaults only apply until you close or reload this app.')}
   paintDefault()
   if(!$('models').hidden){
    list()
    const target=[...$('modelList').children].find(row=>row.firstElementChild?.title===id)
    target?.querySelector('.modelDefault')?.focus({preventScroll:true})
   }
  }
 }
 function cloudDefault(name){
  const model=choices['cloud:'+name]
  if(protectedMode||!Array.isArray(cloudOptions[name])||!cloudOptions[name].includes(model))return {}
  return {[cloudModelKey(name)]:model}
 }
 function cloudStatus(name){
  const button=$('setDefaultCloud'),id=$('cloudModel').value
  button.hidden=protectedMode||!Array.isArray(cloudOptions[name])||!cloudOptions[name].includes(id)
  if(!button.hidden)defaultButton(button,'cloud:'+name,id,id)
 }
 function paintDefault(){
  const button=$('setDefaultModel')
  button.hidden=!active||!allowed(active)
  if(!button.hidden)defaultButton(button,choiceKey(active,activeFlow(active)),active.id,active.name)
  if(tool)cloudStatus(tool)
 }
 function mark(badge,m){
  const kind=coverage(m)
  badge.dataset.coverage=kind
  badge.textContent=badgeText(kind,plan)
 }
 function updatePlan(sub){
  plan=activePlan(sub)
  $('includedLabel').textContent=plan?'Included in my plan only':'Unlimited models only'
  $('planHint').textContent=plan?plan+' is active. Fair-use and capacity limits apply.':
    sub?.active===false?'No active subscription. Eligibility shows which models Unlimited covers.':
    'Check your key in Settings to verify plan access. Eligibility follows the catalog.'
  $('viewIncluded').textContent=plan?'View models in '+plan:'View Unlimited models'
  if(active&&!tool)mark($('modelPlan'),active)
  if(items.length&&!$('models').hidden)list()
  return !!plan
 }
 const defaults=['minimax-h3-fastvideo-int8_t2v_turbo','minimax-h3-fastvideo-omni-int8_r2v_turbo','z_image_turbo_bf16','qwen_image_edit_2511_fp8_lightning']
 function preferred(type,name,accepts,automatic=false){
  const matches=m=>m.mediaType===type&&allowed(m)&&(!automatic||coverage(m)==='included')&&
    (!name||inFlow(m,name))&&(!accepts||accepts(m.id))
  const savedId=name&&choices[type+':'+name]
  const fallback=name===photos?['flux3_image_klein_sd_int8_convrot',...defaults]:defaults
  return (savedId&&items.find(m=>m.id===savedId&&matches(m)))||
    fallback.map(id=>items.find(m=>m.id===id)).find(m=>m&&matches(m))||
    items.find(m=>matches(m)&&coverage(m)==='included')||items.find(matches)
 }
 function groups(id,type,includeCloud=false,defaultsOnly=false){
  const input=$(id),names=[...new Set(items.filter(m=>m.mediaType===type&&allowed(m)).map(flow))]
  if(type==='image'&&items.some(m=>allowed(m)&&acceptsPhotos(m)))names.splice(names.indexOf(factory.image)+1,0,photos)
  input.replaceChildren(...names.map(name=>new Option(name,name)))
  if(includeCloud&&!protectedMode){
   const group=el('optgroup');group.label='Sogni cloud workflows'
   for(const t of hosted){
    if(defaultsOnly&&!cloudWorkflows[type].has(t.value))continue
    group.append(new Option(t.text.replaceAll('_',' '),'tool:'+t.value))
   }
   if(group.childElementCount)input.append(group)
  }
 }
 const controls={video:'defaultVideoWorkflow',image:'defaultImageWorkflow'}
 const storageKey='takechain.defaultWorkflows'
 let saved={}
 try{saved=JSON.parse(localStorage.getItem(storageKey))||{}}catch{}
 function loadDefaults(){
  for(const [type,id] of Object.entries(controls)){
   groups(id,type,true,true)
   const input=$(id)
   const has=value=>[...input.options].some(o=>o.value===value)
   input.value=[saved[type],factory[type],input.options[0]?.value].find(has)||''
  }
 }
 function saveDefaults(values){
  saved=values
  try{localStorage.setItem(storageKey,JSON.stringify(values))}
  catch{flash('Storage unavailable. Workflow defaults only apply until you close or reload this app.')}
 }
 for(const [type,id] of Object.entries(controls)){
  $(id).onchange=()=>saveDefaults({...saved,[type]:$(id).value})
 }
 $('resetWorkflows').onclick=()=>{saveDefaults({});loadDefaults()}
 function selectModel(m,name){
  if(!m||!allowed(m))return
  photoModel=name===photos&&acceptsPhotos(m)?m.id:''
  choose(m)
 }
 function selectWorkflow(type,value){
  if(!value||protectedMode&&value.startsWith('tool:'))return
  createType=type
  if(value.startsWith('tool:'))chooseTool(value.slice(5))
  else selectModel(preferred(type,value)||preferred(type),value)
 }
 function useDefault(type){
  const value=$(controls[type]).value
  // Keep inputs usable on a tab switch without implicitly choosing a paid
  // model just because it was saved for a different workflow.
  if(type==='image'&&value==='Text to image'){
   const count=imageCount()
   if(hasCast()){
    const m=preferred(type,'Edit image',id=>imageReferenceSpec(id)?.field==='contextImages'&&imageReferenceSpec(id).max>=count,true)
    if(m)return selectModel(m,'Edit image')
   }
   if(count){
    const m=preferred(type,photos,id=>imageReferenceSpec(id)?.max>=count,true)
    if(m)return selectModel(m,photos)
   }
  }
  if(type==='video'&&value==='Text to video'&&hasReferences?.()){
   const m=preferred(type,factory.video,isSequence,true)
   if(m)return selectModel(m,factory.video)
  }
  selectWorkflow(type,value)
 }
 function sync(m,cloud){
  active=cloud?undefined:m;tool=cloud||''
  if(photoModel!==active?.id)photoModel=''
  if(!m&&!tool)return
  // For cloud requests the catalog picker still points at the last local
  // model, which can belong to a different media type.
  const type=cloud?(Object.keys(cloudWorkflows).find(key=>cloudWorkflows[key].has(cloud))||createType):m.mediaType
  createType=type
  document.querySelectorAll('#choices button').forEach(b=>b.classList.toggle('selected',type===b.dataset.medium))
  groups('workflow',type,true)
  const workflow=$('workflow')
  workflow.value=tool?'tool:'+tool:activeFlow(m)
  if(protectedMode&&(!workflow.value||tool||!allowed(m))){
   // Keep the draft for review. Never silently replace it with another model.
   const blocked=new Option('Choose an included workflow','',false,true)
   blocked.disabled=true
   workflow.prepend(blocked)
   workflow.value=''
  }
  $('activeModel').hidden=!!tool
  paintDefault()
  if(m&&!tool){
   $('currentModel').textContent=m.name
   mark($('modelPlan'),m)
   $('family').textContent=family(m)
  }
 }
 function list(){
  const query=$('find').value.trim().toLowerCase()
  const matches=items.filter(m=>m.mediaType===medium&&allowed(m)&&(!$('includedOnly').checked||coverage(m)==='included')&&(!filtered||inFlow(m,category))&&(m.name+' '+m.id).toLowerCase().includes(query))
  matches.sort((a,b)=>(b.id===active?.id)-(a.id===active?.id))
  $('total').textContent=matches.length+' models · '+source+' catalog · Suggested workflows'
  $('allModels').classList.toggle('selected',!filtered)
  $('matching').classList.toggle('selected',filtered)
  $('allModels').textContent='All '+medium+' models'
  const root=$('modelList');root.replaceChildren()
  for(const m of matches){
   const name=category===photos&&acceptsPhotos(m)?photos:flow(m)
   const sel=m.id===active?.id&&!tool&&activeFlow(active)===name
   const row=el('button','','modelEntry'+(sel?' selected':''))
   row.title=m.id
   const body=el('span')
   const badge=el('span','','planBadge')
   mark(badge,m)
   body.append(el('b',m.name),el('small',name+(acceptsPhotos(m)?' · Accepts photos':'')+(sel?' · Selected':'')),badge)
   row.append(el('span',family(m),'family'),body,el('span',sel?'✓':'›'))
   row.onclick=()=>{
    if(locked()&&!sel)return flash('Finish the current operation before switching models.')
    if(allowed(m)){if(!sel)selectModel(m,name);back()}
   }
   const entry=el('div','','modelChoice'),pin=el('button','','modelDefault')
   defaultButton(pin,choiceKey(m,name),m.id,m.name,true)
   entry.append(row,pin)
   root.append(entry)
  }
  if(!matches.length)root.append(el('p',protectedMode?'No included models match. Change the workflow or search.':$('includedOnly').checked?'No included models match. Change the workflow or turn off the plan filter.':'Try another search or show all models.'))
 }
 function browse(type,selected){
  medium=type
  groups('modelWorkflow',type)
  const available=preferred(type,selected)||preferred(type)
  category=available?(selected&&inFlow(available,selected)?selected:flow(available)):''
  $('modelWorkflow').value=category
  document.querySelectorAll('#models [data-medium]').forEach(b=>b.classList.toggle('selected',type===b.dataset.medium))
  $('find').value='';filtered=!!selected&&selected===category
  list()
 }
 function setProtection(enabled){
  if(protectedMode===!!enabled)return protectedMode
  const filter=$('includedOnly')
  if(enabled)priorFilter=filter.checked
  protectedMode=!!enabled
  filter.checked=protectedMode||priorFilter
  filter.disabled=protectedMode
  if(items.length){
   loadDefaults()
   sync(active,tool)
   if(!$('models').hidden)browse(medium,filtered?category:undefined)
  }
  return protectedMode
 }
 document.querySelectorAll('[data-medium]').forEach(b=>b.onclick=()=>{
  const type=b.dataset.medium
  if(!preferred(type))return
  if(b.closest('#models'))browse(type)
  else if(!locked()&&createType!==type)useDefault(type)
 })
 $('workflow').onchange=()=>{
  if(locked()){
   sync(active,tool)
   return flash('Finish the current operation before switching workflows.')
  }
  selectWorkflow(createType,$('workflow').value)
 }
 $('modelWorkflow').onchange=()=>{category=$('modelWorkflow').value;filtered=true;list()}
 $('matching').onclick=()=>{filtered=true;list()}
 $('allModels').onclick=()=>{filtered=false;list()}
 $('includedOnly').onchange=list
 $('find').oninput=list
 $('backCreate').onclick=back
 return {
  sync,useDefault,updatePlan,setProtection,cloudDefault,cloudStatus,
  restoreFlow(m,name){photoModel=name===photos&&acceptsPhotos(m)?m.id:''},
  load(models,label,tools){items=models;source=label;hosted=tools;loadDefaults()},
  open(){if(items.length)browse(createType,active&&activeFlow(active))},
  text(){return preferred('video','Text to video',isTextSequence,true)},
  edit(accepts=isEdit){return preferred('image','Edit image',accepts,true)},
  reference(accepts){
   const m=preferred('image',photos,accepts,true)
   if(m)photoModel=m.id
   return m
  },
  initial(){return preferred('video','Reference to video',isSequence,true)}
 }
}
