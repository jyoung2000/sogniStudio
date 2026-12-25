import {imageRole} from './h3.mjs'

// Direct Projects API only. The SDK's default context image limit is NOT a
// capability flag. Only auto-bind for workflows that consume these inputs.
const specs=new Map()
function add(ids,field,min,max,hint){
 const spec=Object.freeze({field,min,max,hint})
 for(const id of ids)specs.set(id,spec)
}
const context=(ids,min,max,hint='Mention photos by tag in your prompt.')=>add(ids,'contextImages',min,max,hint)
context(['qwen_image_edit_2511_fp8','qwen_image_edit_2511_fp8_lightning',
 'qwen_image_edit_2511_8bit','qwen_image_edit_2511_lightning_8bit'],1,3)
context(['krea2_general_edit_v2','dark_beast_krea2_general_edit_v2','flux1-dev-kontext_fp8_scaled'],1,2)
context(['krea2_identity_edit_v1_2','dark_beast_krea2_identity_edit_v1_2',
 'krea2_identity_edit_v2','dark_beast_krea2_identity_edit_v2','krea2_identity_edit_sogni_v0_3_alpha'],
 1,2,'For a face swap, add the scene first and the person second.')
const ming='ming_image_02_design_int8_convrot'
const klein='flux3_image_klein_sd_int8_convrot'
context([ming],0,1,'Use one photo for an opaque edit.')
context([klein],0,10)
context(['flux2_dev_fp8'],0,3) // Direct SDK limit, even when Router permits more.
context(['seedream-5-0-pro','seedream-5-0-pro-uncensored','seedream-5-5','seedream-5-5-uncensored'],0,10)
context(['gpt-image-2','gpt-image-2.5-flare','gpt-image-2.5-sunburst',
 'gpt-image-2.6-flare','gpt-image-2.6-sunburst'],0,16)
const sam='sam3_image_segment_bf16'
add([sam],'startingImage',1,1,'Describe the object to select.')
add(['ming_image_02_design_layer_int8_convrot','birefnet_image_background_removal_fp16',
 'kandinsky_imagesr2_int8_convrot'],'startingImage',1,1,'Add the source image to process.')
add(['z_image_turbo_bf16','z_image_bf16','krea2_turbo_fp8_scaled'],'startingImage',0,1,
 'One optional guide image influences composition.')

export function imageReferenceSpec(modelId){return specs.get(modelId)}

// Keep only tags in the saved draft. engine.expand resolves them to the actual
// files at submission, both for the Docker worker and on the phone.
export function bindImageReferences(modelId,params,refs,prompt='',personaText='',personas=[]){
 const spec=imageReferenceSpec(modelId),bound={...params}
 const photos=refs.filter(r=>r.kind==='image')
 const tags=photos.map(r=>r.tag)
 if(bound.contextImages!==undefined&&!Array.isArray(bound.contextImages))
  throw Error('Use a list of photo tags for contextImages.')
 let images=[...(bound.contextImages||[])]
 const auxiliary=[bound.controlNet?.image,bound.gptImageMask].filter(Boolean)
 const available=photos.filter(r=>!auxiliary.includes(r.tag))
 // Imported jobs sometimes call their first source referenceImage. The SDK
 // ignores that video field on image requests.
 if(bound.referenceImage&&spec){
  if(spec.field==='contextImages'){
   if(!images.includes(bound.referenceImage))images.unshift(bound.referenceImage)
  }else if(!bound.startingImage)bound.startingImage=bound.referenceImage
  delete bound.referenceImage
 }
 if(spec?.field==='contextImages'){
  if(!images.length&&!bound.startingImage)images=available.map(r=>r.tag)
  else for(const r of available)if(r.persona&&!images.includes(r.tag))images.push(r.tag)
  if(images.length)bound.contextImages=images
  if(modelId===ming&&(bound.startingImage||bound.controlNet||images.length&&bound.transparentBackground))
   throw Error('Ming Design edits need one context image, no ControlNet and an opaque background.')
  if(modelId===klein&&bound.startingImage&&images.length)
   throw Error('Choose a guide image or reference photos for FLUX 3 Image Klein.')
  if(bound.seedreamLayerDecomposition&&images.length!==1)
   throw Error('Seedream layer decomposition requires one reference photo.')
 }else if(spec?.field==='startingImage'){
  if(images.length)throw Error('Use one startingImage for this model. Remove contextImages from advanced settings.')
  if(!bound.startingImage&&available.length){
   if(available.length>1)throw Error('This model accepts only one source image.')
   bound.startingImage=available[0].tag
  }
  if(modelId===sam&&!bound.sam3Prompt){
   const text=prompt.trim()
   if(!text||text.length>240)throw Error('Describe the object to select in 1–240 characters.')
   bound.sam3Prompt={text}
  }
 }
 if(bound.gptImageMask||bound.gptImageMaskUrl){
  if(!modelId.startsWith('gpt-image-')||!images.length)throw Error('A GPT Image mask needs a GPT Image model and a reference photo.')
  if(bound.gptImageMask&&bound.gptImageMaskUrl)throw Error('Choose one GPT Image mask.')
 }
 const count=spec?.field==='startingImage'?Number(!!bound.startingImage):images.length
 if(spec&&count<spec.min)throw Error('Add a reference photo to use this model.')
 if(spec&&count>spec.max)throw Error('This model accepts up to '+spec.max+' reference image'+(spec.max===1?'':'s')+'. Remove photos or select fewer persona views.')
 const used=[...images,...auxiliary]
 if(bound.startingImage)used.push(bound.startingImage)
 if(modelId.startsWith('moss_image_')&&used.length)throw Error('MOSS generates from text only. Remove photos or change models.')
 for(const tag of used)if(!tags.includes(tag)||!/^@image\d+$/.test(tag))throw Error('Missing image for '+tag+'. Check the photo tags in advanced settings.')
 const unused=tags.filter(tag=>!used.includes(tag))
 if(unused.length)throw Error(unused.join(', ')+' unused. Choose an image edit model, check advanced settings or remove the photos.')

 const labels=new Map()
 images.forEach((tag,i)=>labels.set(tag,'Image '+(i+1)))
 if(bound.startingImage)labels.set(bound.startingImage,'the source image')
 for(const p of personas){
  const tag='@'+p.handle
  const indices=images.flatMap((image,i)=>photos.some(r=>r.tag===image&&r.persona===tag)?[i+1]:[])
  if(!indices.length)throw Error('Attach a reference photo for '+tag+'.')
  labels.set(tag,p.name+' (reference '+indices.join(', ')+')')
 }
 // Honor the order actually submitted, including reordered advanced
 // options. Plain, unassigned photo edits retain their original wording.
 const roles=images.map(tag=>photos.find(a=>a.tag===tag)?.role)
 const direction=[]
 if(roles.some(role=>['Visual style','Composition','Setting','Prop','Wardrobe'].includes(role))){
  roles.forEach((role,i)=>{
   if(!role||!['Visual style','Composition','Setting','Prop','Wardrobe','Character A','Character B','Character C','Separate subject'].includes(role))return
   direction.push('Image '+(i+1)+' ('+role+'): '+imageRole(role)[1]+'.')
  })
  if(roles.includes('Visual style'))direction.push('Transfer the rendering technique across the entire frame. Exclude people, objects, lettering and layout from the style reference. Keep identities distinct. No collage or split screen.')
 }
 const text=[prompt,personaText,...direction].filter(Boolean).join('\n').replace(/@[\w-]+/g,tag=>labels.get(tag)||tag)
 return {params:bound,prompt:text===prompt?undefined:text}
}
