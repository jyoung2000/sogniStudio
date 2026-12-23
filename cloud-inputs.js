// Simple hosted steps get controls for the inputs the tool understands. Leave
// dependency graphs and explicit media bindings under the user's control.
import {uploadCloudSource,needsCloudRefresh,refreshCloudSource} from './cloud-upload.mjs'
import {cloudModelKey} from './cloud-models.mjs'
const $=id=>document.getElementById(id)
const photoTools=new Set(['image_to_3d','remove_background','segment_image','edit_image','upscale_image','animate_photo','restore_photo','apply_style','change_angle','orbit_video','analyze_image'])
const videoTools=new Set(['upscale_video','video_to_video','extend_video','replace_video_segment','overlay_video','add_subtitles','analyze_video'])
const noPrompt=new Set(['image_to_3d','remove_background','upscale_image','upscale_video','restore_photo','stitch_video','extract_metadata'])
const stepsOf=plan=>plan.input?.steps||[]
const mediaTypes=['image','audio','video']
const allowed={
 image:'image/png,image/jpeg,image/webp',video:'video/mp4,video/webm,video/quicktime',
 audio:'audio/mp4,audio/mpeg,audio/flac,audio/wav,audio/x-wav,audio/wave'
}
export function startingArgs(name,prompt,defaults){
 const args=noPrompt.has(name)?{}:{[name==='segment_image'?'text':'prompt']:prompt}
 if(name==='generate_image')Object.assign(args,{width:1024,height:1024})
 if(name==='upscale_image')args.scale=2
 if(name==='remove_background')args.applyMask=true
 if(name==='video_to_video')args.controlMode='seedance-v2v'
 return {...args,...defaults}
}
function slots(step){
 const {toolName:name,arguments:a}=step
 const model=a[cloudModelKey(name)]||a.model||''
 const fields=[]
 const push=(key,kind,label)=>fields.push({key,kind,label})
 if(photoTools.has(name)||name==='sound_to_video'&&/-(ia2v|flfa2v)/.test(model))push('sourceImageIndex','image','Source image')
 if(name==='animate_photo'&&model.includes('-flf2v')||name==='sound_to_video'&&model.includes('-flfa2v'))push('endImageIndex','image','Last frame')
 if(videoTools.has(name))push(name==='video_to_video'?'videoSourceIndex':'sourceVideoIndex','video','Source video')
 if(name==='sound_to_video')push('audioSourceIndex','audio','Source audio')
 if(name==='generate_speech'&&model==='clone')push('voiceSourceIndex','audio','Voice recording')
 if(name==='generate_video'&&model.includes('-r2v')&&!a.referenceVideoIndices?.length)push('referenceImageIndices','image','Reference image')
 return fields
}
function simple(plan){
 const steps=stepsOf(plan)
 return steps.length===1&&!steps[0].dependsOn?.length&&steps[0].arguments?steps[0]:null
}
function slotIndex(a,field){
 const value=a[field.key]
 return Array.isArray(value)?value[0]:value
}
function refAt(plan,slot,index){
 return (plan.mediaReferences||[]).filter(r=>r.kind===slot.kind)[-index-1]
}
// When changing models, detach any inputs the new form no longer shows.
// Negative indices count by media kind, so dropping the first of two
// image references can also change the index of the one we kept.
export function selectCloudModel(plan,step,model){
 const a=step.arguments,key=cloudModelKey(step.toolName)
 const before=simple(plan)===step?slots(step):[]
 if(key!=='model')delete a.model
 if(model)a[key]=model;else delete a[key]
 const after=slots(step)
 if(step.toolName==='generate_speech'&&model!=='design')delete a.voiceDescription
 const remove=new Set()
 for(const field of before){
  if(after.some(f=>f.key===field.key))continue
  for(const index of [a[field.key]].flat())remove.add(refAt(plan,field,index))
  delete a[field.key]
 }
 if(!plan.mediaReferences||!remove.size)return
 const keep=after.map(field=>[field,[a[field.key]].flat().map(index=>refAt(plan,field,index))])
 for(const [,refs] of keep)for(const ref of refs)remove.delete(ref)
 plan.mediaReferences=plan.mediaReferences.filter(ref=>!remove.has(ref))
 for(const [field,refs] of keep){
  if(!refs.every(Boolean))continue
  const list=plan.mediaReferences.filter(r=>r.kind===field.kind)
  const indices=refs.map(ref=>-1-list.indexOf(ref))
  a[field.key]=Array.isArray(a[field.key])?indices:indices[0]
 }
 if(!plan.mediaReferences.length)delete plan.mediaReferences
}
function secure(value){
 try{
  const u=new URL(value)
  return u.protocol==='https:'&&!u.username&&!u.password
 }catch{return false}
}
export function validateCloud(plan,template){
 if(!plan||!!plan.input===!!plan.workflowId)throw Error('Select one inline workflow or one template.')
 if(plan.workflowId){
  for(const slot of template?.inputs||[]){
   const value=plan.inputs?.[slot.name]??slot.default
   if(slot.required&&(value==null||value===''||Array.isArray(value)&&!value.length))throw Error('Fill in '+slot.name+' to run this template.')
   if(mediaTypes.includes(slot.type)&&value&&![value].flat().every(secure))throw Error('Use an HTTPS media link for '+slot.name+'.')
  }
  return
 }
 const steps=stepsOf(plan)
 if(!Array.isArray(steps)||!steps.length||steps.length>12)throw Error('Provide 1–12 workflow steps.')
 const ids=new Set()
 for(const step of steps){
  if(!step||step.id&&ids.has(step.id)||!step.toolName||!step.arguments||typeof step.arguments!=='object'||Array.isArray(step.arguments))
   throw Error('Each step needs a unique ID, a tool name and an arguments object.')
  if(step.id)ids.add(step.id)
 }
 const step=simple(plan)
 if(!step)return
 const {toolName:name,arguments:a}=step
 if(['generate_image','generate_video','generate_speech','generate_music','edit_image'].includes(name)&&!a.prompt?.trim())throw Error('Write a prompt for this workflow.')
 if(name==='segment_image'&&!a.text?.trim()&&!a.points?.length&&!a.boxes?.length)throw Error('Describe the object to select.')
 if(name==='generate_speech'&&a.model==='design'&&!a.voiceDescription?.trim())throw Error('Describe the voice to design.')
 for(const field of slots(step)){
  const i=slotIndex(a,field)
  if(!Number.isInteger(i)||i>=0||!secure(refAt(plan,field,i)?.url))throw Error('Attach '+field.label.toLowerCase()+' or specify its binding under Workflow steps and inputs.')
 }
}
// Only typed input positions can retrieve a stored file. A matching string
// inside a prompt or an arbitrary extra JSON field is never a media binding.
function bindings(plan,originals){
 const result=new Map(),counts={image:0,video:0,audio:0}
 function attach(container,key,kind,slot){
  if(!mediaTypes.includes(kind))return
  const tag='@'+kind+(++counts[kind])
  const url=container[key]
  const ref=originals.get(url)
  if(!ref||ref.kind!==kind||ref.cloudSlot!==slot)return
  if(!result.has(url))result.set(url,{ref,tag,targets:[]})
  result.get(url).targets.push({container,key})
 }
 if(Array.isArray(plan.mediaReferences)){
  for(const item of plan.mediaReferences)if(item?.url)attach(item,'url',item.kind)
 }
 if(plan.workflowId&&plan.inputs){
  for(const [name,value] of Object.entries(plan.inputs)){
   const kind=originals.get(value)?.kind
   if(kind)attach(plan.inputs,name,kind,name)
  }
 }
 return result
}
export function setupCloudInputs({key,lock,flash,protection,account,keepFile=f=>f}){
 let originals=new Map(),currentTemplate
 const previews=new Set()
 function release(){
  for(const value of previews)URL.revokeObjectURL(value)
  previews.clear()
 }
 function paint(node,ref){
  if(node.preview){URL.revokeObjectURL(node.preview);previews.delete(node.preview);node.preview=null}
  node.replaceChildren()
  node.hidden=!ref
  if(!ref)return
  const file=ref.file
  if(file?.size&&ref.kind==='image'){
   const img=document.createElement('img')
   img.alt='';img.width=56;img.height=56
   node.preview=img.src=URL.createObjectURL(file)
   previews.add(img.src)
   img.style.cssText='object-fit:cover;border-radius:10px;vertical-align:middle;margin-right:8px'
   node.append(img)
  }
  node.append((file?.size?'Attached · ':'Hosted link only · ')+ref.name)
  if(needsCloudRefresh(ref))node.append(' · Link refreshes when you confirm.')
 }
 const root=$('cloudInputs')
 const read=()=>JSON.parse($('plan').value)
 const save=p=>{$('plan').value=JSON.stringify(p,null,2)}
 const input=(label,kind='text',choices)=>{
  const node=document.createElement('label')
  node.textContent=label
  const el=document.createElement(choices?'select':'input')
  if(choices)el.replaceChildren(...choices.map(c=>new Option(c.label??c,c.value??c)))
  else el.type=kind
  node.append(el)
  root.append(node)
  return el
 }
 function source(field,current,set){
  const url=input(field.label,'url')
  url.value=current||''
  url.autocomplete='off'
  url.placeholder='Paste an HTTPS link or upload a file'
  const status=document.createElement('small')
  status.className='cloudAttachment'
  status.setAttribute('role','status')
  root.append(status)
  const check=()=>{
   const ref=originals.get(url.value.trim())
   paint(status,ref?.kind===field.kind&&ref.cloudSlot===field.slot?ref:null)
  }
  check()
  url.oninput=()=>{set(url.value.trim());check()}
  const file=input('Upload '+field.kind+' to Sogni','file')
  file.accept=allowed[field.kind]
  file.onchange=()=>lock(async()=>{
   const f=file.files[0];file.value=''
   if(!f)return
   const apiKey=key()
   protection.check({mode:'workflow'})
   const old=$('plan').value
   flash('Uploading to Sogni…')
   const stored=await keepFile(f)
   const checkDraft=()=>{
    if(apiKey!==account.value()||!url.isConnected||old!==$('plan').value)throw Error('Draft or account changed. Reattach the file.')
   }
   checkDraft()
   const upload=await uploadCloudSource(stored,field.kind,apiKey)
   checkDraft()
   window.dispatchEvent(new CustomEvent('assetupload',{detail:[f]}))
   originals.set(upload.cloudUrl,{...upload,kind:field.kind,role:field.label,cloudSlot:field.slot,name:f.name,file:stored})
   url.value=upload.cloudUrl;set(url.value);check()
   const active=bindings(read(),originals)
   for(const link of originals.keys())if(!active.has(link))originals.delete(link)
   flash('Attached '+f.name)
  })
 }
 function templateField(slot,plan){
  const label=slot.name+(slot.required?' *':''),name=slot.name
  const value=plan.inputs?.[name]??slot.default
  const write=value=>{
   const p=read()
   p.inputs={...p.inputs,[name]:value}
   save(p)
  }
  if(mediaTypes.includes(slot.type)&&!slot.multiple)return source({label,kind:slot.type,slot:name},value,write)
  const bool=slot.type==='boolean',num=slot.type==='number'
  const choices=bool?['true','false']:slot.type==='select'?slot.options:null
  const el=input(label,num&&!slot.multiple?'number':'text',!slot.multiple&&choices?['',...choices]:null)
  el.value=slot.multiple?[value??''].flat().join(', '):value??''
  el.placeholder=slot.multiple?'Separate values with commas':slot.description||''
  el.oninput=()=>{
   const cast=v=>bool?v==='true':num?Number(v):v
   const s=el.value
   write(!s?undefined:slot.multiple?s.split(',').map(x=>cast(x.trim())):cast(s))
  }
 }
 function display(plan,template){
  currentTemplate=template
  release()
  root.replaceChildren()
  const active=bindings(plan,originals)
  for(const link of originals.keys())if(!active.has(link))originals.delete(link)
  const step=simple(plan)
  if(template){
   for(const slot of template.inputs||[])templateField(slot,plan)
  }else if(step){
   const args=step.arguments
   for(const field of slots(step)){
    const current=refAt(plan,field,slotIndex(args,field))?.url
    source(field,current,url=>{
     const draft=read(),a=simple(draft).arguments,list=draft.mediaReferences??=[]
     const old=refAt(draft,field,slotIndex(a,field))
     if(old)old.url=url
     else{
      list.push({kind:field.kind,url})
      const index=-list.filter(r=>r.kind===field.kind).length
      a[field.key]=field.key.endsWith('Indices')?[index]:index
     }
     save(draft)
    })
   }
   if(step.toolName==='generate_speech'&&args.model==='design'){
    const field=input('Voice description')
    field.value=args.voiceDescription||''
    field.oninput=()=>{const p=read();simple(p).arguments.voiceDescription=field.value;save(p)}
   }
  }
  // A restored template may no longer be in the dropdown after a
  // restart. Its original media fields remain editable in that case.
  if(!template&&plan.workflowId)for(const {ref} of active.values()){
   if(ref.cloudSlot)templateField({name:ref.cloudSlot,type:ref.kind},plan)
  }
  if(root.querySelector('[type=file]')){
   const note=document.createElement('small')
   note.textContent='Uploads go to Sogni. Takechain keeps a copy with the job and refreshes older uploads when you confirm. Run queued links within 48 hours.'
   root.append(note)
  }
 }
 display.restore=(plan,refs)=>{
  originals=new Map(refs.filter(r=>r.cloudUrl&&mediaTypes.includes(r.kind)).map(ref=>[ref.cloudUrl,ref]))
  return bindings(plan,originals).size
 }
 display.prepare=async plan=>{
  const refs=[]
  const active=bindings(plan,originals)
  const old=$('plan').value
  let changed=false
  for(const {ref,targets,tag} of active.values()){
   let current=ref
   if(needsCloudRefresh(ref)){
    const apiKey=key()
    protection.check({mode:'workflow'})
    current=await refreshCloudSource(ref,apiKey)
    if(apiKey!==account.value()||old!==$('plan').value)throw Error('Draft or account changed. Review the Cloud inputs.')
    for(const {container,key} of targets)container[key]=current.cloudUrl
    changed=true
   }
   if(current.file?.size)refs.push({...current,tag})
  }
  if(changed){
   originals=new Map(refs.map(ref=>[ref.cloudUrl,ref]))
   save(plan)
   display(plan,currentTemplate)
  }
  return refs
 }
 return display
}
