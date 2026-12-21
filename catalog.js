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
export function modelBrowser({hasCast,hasReferences,choose,chooseTool,back,locked}){
 let items=[],hosted=[],active,source,medium='video',category='Reference to video',filtered=true,tool=''
 const defaults=['minimax-h3-fastvideo-int8_t2v_turbo','minimax-h3-fastvideo-omni-int8_r2v_turbo','z_image_turbo_bf16','qwen_image_edit_2511_fp8_lightning']
 function preferred(type,name){
  const matches=m=>m.mediaType===type&&(!name||flow(m)===name)
  return defaults.map(id=>items.find(m=>m.id===id)).find(m=>m&&matches(m))||items.find(matches)
 }
 function groups(id,type,includeCloud=false){
  const input=$(id),names=new Set(items.filter(m=>m.mediaType===type).map(flow))
  input.replaceChildren(...[...names].map(name=>new Option(name,name)))
  if(includeCloud){
   const group=el('optgroup');group.label='Sogni cloud workflows'
   hosted.forEach(t=>group.append(new Option(t.text.replaceAll('_',' '),'tool:'+t.value)))
   input.append(group)
  }
 }
 function sync(m,cloud){
  active=m;tool=cloud||''
  const type=m?.mediaType||medium
  if(!m&&!tool)return
  document.querySelectorAll('#choices button').forEach(b=>b.classList.toggle('selected',type===b.dataset.medium))
  groups('workflow',type,true)
  $('workflow').value=tool?'tool:'+tool:flow(m)
  $('activeModel').hidden=!!tool
  if(m&&!tool){
   $('currentModel').textContent=m.name
   $('modelCaption').textContent=(m.tags?.includes('premium')?'Premium · ':'')+'Browse models'
   $('family').textContent=family(m)
  }
 }
 function list(){
  const query=$('find').value.trim().toLowerCase()
  const matches=items.filter(m=>m.mediaType===medium&&(!filtered||flow(m)===category)&&(m.name+' '+m.id).toLowerCase().includes(query))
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
   body.append(el('b',m.name),el('small',flow(m)+(sel?' · Selected':'')+(m.tags?.includes('premium')?' · Premium':'')))
   row.append(el('span',family(m),'family'),body,el('span',sel?'✓':'›'))
   row.onclick=()=>{if(!locked()){if(!sel)choose(m);back()}}
   root.append(row)
  }
  if(!matches.length)root.append(el('p','Try another search or show all models.'))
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
  else if(!locked()&&(active?.mediaType!==type||tool))choose(preferred(type,type==='image'&&hasCast()?'Edit image':type==='video'&&hasReferences?.()?'Reference to video':null)||preferred(type))
 })
 $('workflow').onchange=()=>{
  const v=$('workflow').value
  if(v.startsWith('tool:'))chooseTool(v.slice(5))
  else choose(preferred(active?.mediaType||medium,v))
 }
 $('modelWorkflow').onchange=()=>{category=$('modelWorkflow').value;filtered=true;list()}
 $('matching').onclick=()=>{filtered=true;list()}
 $('allModels').onclick=()=>{filtered=false;list()}
 $('find').oninput=list
 $('backCreate').onclick=back
 return {
  sync,load(models,label,tools){items=models;source=label;hosted=tools},
  open(){if(items.length)browse(active?.mediaType||medium,active&&flow(active))},
  text(){return items.find(m=>m.id===defaults[0])||items.find(m=>isTextSequence(m.id))},
  initial(){return preferred('video','Reference to video')}
 }
}
