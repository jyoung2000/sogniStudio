// Keep controls and submitted parameters together. Reading a draft never
// writes a preset over custom dimensions recovered from a previous job.
import {videoSizes,videoSize} from './video-sizes.mjs'
const $=id=>document.getElementById(id)
const shapes=['landscape','portrait','square']
const sizeFields=['width','height','sizePreset','ratio','aspectRatio','targetResolution','upscaleResolution']
function applySize(args,size){
 for(const k of sizeFields)delete args[k]
 if(size)Object.assign(args,size.params)
}
const hasSize=args=>sizeFields.some(k=>args[k]!=null)
function matchSize(catalog,args){
 if(args.sizePreset||args.ratio==='adaptive'||args.aspectRatio==='adaptive')return
 return catalog.find(c=>Object.entries(c.params).every(([k,v])=>String(args[k])===String(v)))
}
const cloudVideo=new Set(['generate_video','animate_photo','sound_to_video','video_to_video','upscale_video'])
function cloudStep(plan){
 const steps=plan?.input?.steps
 if(steps?.length===1&&steps[0]?.arguments&&!steps[0].dependsOn?.length&&cloudVideo.has(steps[0].toolName))return steps[0]
}
// Hosted H3 selects delivery size by targetResolution. An SDK project
// instead sends the half-size canvas for a two-stage render.
// https://docs.sogni.ai/sogni-intelligence/creative-agent-workflows/
function cloudSizes(step,alias){
 if(!step)return []
 if(step.toolName==='upscale_video'){
  if(alias&&alias!=='flashvsr'&&alias!=='relayvsr')return []
  return videoSizes((alias||'flashvsr')+'_upscale').map(c=>({...c,params:{targetResolution:Number(c.id)}}))
 }
 if(!alias&&['generate_video','animate_photo'].includes(step.toolName))alias='ltx25'
 if(!alias)return []
 if(alias.startsWith('minimax-h3-')){
  const two=alias.endsWith('-2stage')
  const model=two?'minimax-h3-ref2va-fp8_r2v_2stage':
   alias==='minimax-h3-r2v-turbo'?'minimax-h3-ref2va-fp8_r2v_turbo':'minimax-h3-ref2va-fp8_r2v'
  return videoSizes(model)
   .filter(c=>c.shape!=='square'&&(two||c.id===(alias==='minimax-h3-r2v-turbo'?'544':'768')))
   .map(c=>({...c,params:{aspectRatio:c.ratio,...(two?{targetResolution:c.id==='768'?720:Number(c.id)}:{})}}))
 }
 if(alias==='ltx25'||alias==='ltx23')return videoSizes(alias+'-t2v')
 if(alias==='wan22')return videoSizes('wan_v2.2-t2v')
 if(/^(?:happywan|seedance2|wan3\.0-)/.test(alias)){
  const direct=alias.replace(/^seedance2($|-)/,(_,suffix)=>'seedance-2'+(suffix||'-0'))
  return videoSizes(direct).filter(c=>!alias.includes('mini')||c.id==='720')
   .map(c=>({...c,params:{ratio:c.ratio,targetResolution:Number(c.id)}}))
 }
 return []
}
function cloudChange(plan,step,next){
 if(!step||step!==cloudStep(plan)||!hasSize(step.arguments))return
 const args=step.arguments,old=args.videoModel||args.model
 if(next===old)return
 const prior=matchSize(cloudSizes(step,old),args)
 // Carry over a selected preset only if the new tool offers the same size.
 const target=prior&&cloudSizes(step,next).find(c=>c.shape===prior.shape&&c.id===prior.id)
 applySize(args,target)
}
function screenIcon(id){
 const edge=Number(id)>=1440?15:Number(id)>=1080?12:Number(id)>=720?9:6
 return '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round">'+
  '<path d="M2 8V4h4m12 0h4v4M2 16v4h4m12 0h4v-4"/>'+
  '<rect x="'+(24-edge)/2+'" y="'+(24-edge*.62)/2+'" width="'+edge+'" height="'+edge*.62+'" rx="1.5" fill="currentColor" fill-opacity=".12"/></svg>'
}
function pixels(c){return c?.width&&c.height?c.width+' × '+c.height+' px':''}
export function setupVideoControls(flash,included,choose){
 const panel=$('videoSizePanel'),formats=$('formatIcons'),select=$('shape')
 let sequenceResolution
 for(const [shape,ratio,w,h] of [['wide','4:3',28,21],['tall','3:4',21,28]]){
  const b=document.createElement('button')
  b.dataset.shape=shape
  b.type='button'
  const title=shape==='wide'?'Landscape':'Portrait'
  b.setAttribute('aria-label',title+' '+ratio)
  b.innerHTML='<svg width="34" height="34" viewBox="0 0 36 36" aria-hidden="true"><rect x="'+(36-w)/2+'" y="'+(36-h)/2+'" width="'+w+'" height="'+h+'" rx="3" stroke="currentColor" stroke-width="1.8" fill="currentColor" fill-opacity=".08"/></svg><span>'+title+'</span><small>'+ratio+'</small>'
  formats.append(b)
 }
 panel.insertAdjacentHTML('beforeend','<div class="spread" id="videoResolutionHead"><h2 id="videoResolutionTitle">Resolution<button class=hintButton aria-label="Resolution details" aria-controls=videoSizeHint aria-expanded=false>i</button></h2><span id="videoPixels" aria-live="polite"></span></div>'+
  '<div id="videoResolutions" role="group" aria-labelledby="videoResolutionTitle"></div><small hidden id="videoSizeHint"></small>')
 const quality=$('videoResolutions')
 function read(){
  const mode=$('mode').value
  if(mode==='sequence'){
   const model=$('model').value,shape=shapes[select.selectedIndex]
   return {mode,model,list:videoSizes(model),active:videoSize(model,shape,sequenceResolution)}
  }
  if(mode==='single'&&$('kind').value==='video'){
   const args=JSON.parse($('options').value),model=$('pick').value,list=videoSizes(model)
   if(args&&typeof args==='object'&&!Array.isArray(args))return {mode,model,args,list,active:matchSize(list,args)}
  }
  if(mode==='workflow'){
   const plan=JSON.parse($('plan').value),step=cloudStep(plan)
   if(!step)return
   const args=step.arguments,model=args.videoModel||args.model,list=cloudSizes(step,model)
   return {mode,model,plan,args,list,active:matchSize(list,args)}
  }
 }
 function options(state,shape){
  const {mode,model,list}=state
  const choices=list.filter(c=>c.shape===shape)
  // H3 one-stage IDs have no high-resolution switch. Offer only the
  // matching covered model and require confirmation before replacing it.
  if(mode!=='workflow'&&model.startsWith('minimax-h3-')&&!model.endsWith('_2stage')&&
   (mode==='sequence'||!/_([tr]2v)/.test(model))){
   const sibling=included(model+'_2stage')
   if(sibling)for(const c of videoSizes(sibling.id)){
    if(c.shape===shape&&!choices.some(v=>v.id===c.id))choices.push({...c,sibling})
   }
  }
  return choices.sort((a,b)=>Number(a.id)-Number(b.id))
 }
 function sync(){
  let state
  try{state=read()}catch{return} // Wait while the advanced JSON is being edited.
  panel.hidden=!state?.list.length
  if(panel.hidden)return
  const {mode,active,list,args}=state
  if(mode==='sequence'){
   if(panel.parentNode!==$('h3'))$('h3').append(panel)
   sequenceResolution=active?.id
  }else if(mode==='single'){
   if(panel.parentNode!==$('browser'))$('timing').after(panel)
  }else if(panel.parentNode!==$('cloud'))$('cloudInputs').before(panel)
  const supported=new Set(list.map(c=>c.shape)),source=supported.has('source')
  $('formatTitle').hidden=formats.hidden=source
  formats.classList.toggle('extraRatios',supported.size>3)
  for(const b of formats.children){
   b.hidden=!supported.has(b.dataset.shape)
   b.setAttribute('aria-pressed',String(b.dataset.shape===active?.shape))
  }
  $('videoPixels').textContent=pixels(active)||(source?'Source ratio':hasSize(args||{})?pixels(args)||'Custom':'Model default')
  const choices=options(state,active?.shape||list[0].shape)
  const focused=document.activeElement?.dataset.videoResolution
  quality.replaceChildren(...choices.map(c=>{
   const b=document.createElement('button')
   b.type='button'
   b.dataset.videoResolution=c.id
   b.setAttribute('aria-pressed',String(c.id===active?.id))
   b.setAttribute('aria-label',[c.label,pixels(c),c.sibling?'Switch to two-stage':''].filter(Boolean).join(' · '))
   b.innerHTML=screenIcon(c.id)
   b.append(c.label)
   return b
  }))
  if(focused)[...quality.children].find(b=>b.dataset.videoResolution===focused)?.focus({preventScroll:true})
  $('videoSizeHint').textContent=choices.some(c=>c.sibling)?'1080p and 2K use a two-stage model.':
   source?'Keeps the aspect ratio of the original video.':
   choices.length===1?'This model has one output resolution.':
   !active&&hasSize(args||{})?'Choose a preset to replace the custom video size.':''
  $('videoResolutionTitle').querySelector('button').hidden=!$('videoSizeHint').textContent
 }
 function change(shape,id){
  if($('workflow').disabled)return
  let state
  try{state=read()}catch{return flash('Correct the advanced settings before changing the video size.')}
  if(!state)return
  const {mode,list,active,args,plan}=state
  const target=shape||active?.shape||list[0].shape
  const choice=id?options(state,target).find(c=>c.id===id):
   list.find(c=>c.shape===target&&c.id===active?.id)||list.find(c=>c.shape===target)
  if(!choice)return
  if(choice.sibling){
   if(!confirm('Use '+choice.sibling.name+' for '+choice.label+'? This changes your model and can use more plan capacity.'))return
   choose(choice.sibling)
  }
  if(mode==='sequence'){
   select.selectedIndex=shapes.indexOf(target)
   sequenceResolution=choice.id
   sync()
  }else{
   applySize(args,choice)
   if(mode==='workflow'){
    $('plan').value=JSON.stringify(plan,null,2)
    sync()
   }else{
    $('options').value=JSON.stringify(args,null,2)
    $('options').dispatchEvent(new Event('input',{bubbles:true}))
   }
  }
 }
 formats.onclick=e=>{
  const b=e.target.closest('[data-shape]')
  if(b&&!b.hidden)change(b.dataset.shape)
 }
 quality.onclick=e=>{
  const b=e.target.closest('[data-video-resolution]')
  if(b)change(null,b.dataset.videoResolution)
 }
 select.onchange=sync
 return {sync,cloudChange,resolution:()=>sequenceResolution,restore:id=>{sequenceResolution=id}}
}
