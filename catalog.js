import {coverage,activePlan,badgeText} from './coverage.mjs'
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
// Only named visual tools are available before sign-in. Account templates
// and utility steps still belong in the full Workflow dropdown.
const cloudWorkflows={
 video:new Set(['generate_video','upscale_video','animate_photo','video_to_video','stitch_video','orbit_video','dance_montage','sound_to_video','extend_video','replace_video_segment','overlay_video','add_subtitles']),
 image:new Set(['generate_image','edit_image','remove_background','segment_image','apply_style','restore_photo','upscale_image','change_angle'])
}
export function modelBrowser({hasCast,hasReferences,choose,chooseTool,back,locked,flash}){
 let items=[],hosted=[],active,source,medium='video',createType='video',category=factory.video,filtered=true,tool=''
 let plan=''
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
 }
 const defaults=['minimax-h3-fastvideo-int8_t2v_turbo','minimax-h3-fastvideo-omni-int8_r2v_turbo','z_image_turbo_bf16','qwen_image_edit_2511_fp8_lightning']
 function preferred(type,name){
  const matches=m=>m.mediaType===type&&(!name||flow(m)===name)
  return defaults.map(id=>items.find(m=>m.id===id)).find(m=>m&&matches(m))||items.find(matches)
 }
 function groups(id,type,includeCloud=false,defaultsOnly=false){
  const input=$(id),names=new Set(items.filter(m=>m.mediaType===type).map(flow))
  input.replaceChildren(...[...names].map(name=>new Option(name,name)))
  if(includeCloud){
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
 function selectWorkflow(type,value){
  createType=type
  if(value.startsWith('tool:'))chooseTool(value.slice(5))
  else choose(preferred(type,value)||preferred(type))
 }
 function useDefault(type){
  let value=$(controls[type]).value
  // Keep existing character and reference inputs usable on a tab switch.
  if(type==='image'&&value==='Text to image'&&hasCast())value='Edit image'
  if(type==='video'&&value==='Text to video'&&hasReferences?.())value='Reference to video'
  selectWorkflow(type,value)
 }
 function sync(m,cloud){
  active=cloud?undefined:m;tool=cloud||''
  if(!m&&!tool)return
  // For cloud requests the catalog picker still points at the last local
  // model, which can belong to a different media type.
  const type=cloud?(Object.keys(cloudWorkflows).find(key=>cloudWorkflows[key].has(cloud))||createType):m.mediaType
  createType=type
  document.querySelectorAll('#choices button').forEach(b=>b.classList.toggle('selected',type===b.dataset.medium))
  groups('workflow',type,true)
  $('workflow').value=tool?'tool:'+tool:flow(m)
  $('activeModel').hidden=!!tool
  if(m&&!tool){
   $('currentModel').textContent=m.name
   mark($('modelPlan'),m)
   $('family').textContent=family(m)
  }
 }
 function list(){
  const query=$('find').value.trim().toLowerCase()
  const matches=items.filter(m=>m.mediaType===medium&&(!$('includedOnly').checked||coverage(m)==='included')&&(!filtered||flow(m)===category)&&(m.name+' '+m.id).toLowerCase().includes(query))
  matches.sort((a,b)=>(b.id===active?.id)-(a.id===active?.id))
  $('total').textContent=matches.length+' models · '+source+' catalog · Suggested workflows'
  $('allModels').classList.toggle('selected',!filtered)
  $('matching').classList.toggle('selected',filtered)
  $('allModels').textContent='All '+medium+' models'
  const root=$('modelList');root.replaceChildren()
  for(const m of matches){
   const sel=m.id===active?.id&&!tool
   const row=el('button','','modelEntry'+(sel?' selected':''))
   row.title=m.id
   const body=el('span')
   const badge=el('span','','planBadge')
   mark(badge,m)
   body.append(el('b',m.name),el('small',flow(m)+(sel?' · Selected':'')),badge)
   row.append(el('span',family(m),'family'),body,el('span',sel?'✓':'›'))
   row.onclick=()=>{if(!locked()){if(!sel)choose(m);back()}}
   root.append(row)
  }
  if(!matches.length)root.append(el('p',$('includedOnly').checked?'No included models match. Change the workflow or turn off the plan filter.':'Try another search or show all models.'))
 }
 function browse(type,selected){
  medium=type
  category=selected||flow(preferred(type))
  groups('modelWorkflow',type)
  $('modelWorkflow').value=category
  document.querySelectorAll('#models [data-medium]').forEach(b=>b.classList.toggle('selected',type===b.dataset.medium))
  $('find').value='';filtered=!!selected
  list()
 }
 document.querySelectorAll('[data-medium]').forEach(b=>b.onclick=()=>{
  const type=b.dataset.medium
  if(!preferred(type))return
  if(b.closest('#models'))browse(type)
  else if(!locked()&&createType!==type)useDefault(type)
 })
 $('workflow').onchange=()=>selectWorkflow(createType,$('workflow').value)
 $('modelWorkflow').onchange=()=>{category=$('modelWorkflow').value;filtered=true;list()}
 $('matching').onclick=()=>{filtered=true;list()}
 $('allModels').onclick=()=>{filtered=false;list()}
 $('includedOnly').onchange=list
 $('find').oninput=list
 $('backCreate').onclick=back
 return {
  sync,useDefault,updatePlan,load(models,label,tools){items=models;source=label;hosted=tools;loadDefaults()},
  open(){if(items.length)browse(createType,active&&flow(active))},
  text(){return items.find(m=>m.id===defaults[0])||items.find(m=>isTextSequence(m.id))},
  initial(){return preferred('video','Reference to video')}
 }
}
