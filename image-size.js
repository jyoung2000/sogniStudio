// Each column is one resolution tier. Swapping the aspect ratio keeps the
// tier, while changing resolution preserves the exact ratio in both axes.
const ratios=[
 ['1:1','Square',[[768,768],[1024,1024],[1536,1536],[2048,2048]]],
 ['4:3','Landscape',[[896,672],[1152,864],[1536,1152],[2048,1536]]],
 ['3:4','Portrait',[[672,896],[864,1152],[1152,1536],[1536,2048]]],
 ['16:9','Widescreen',[[1024,576],[1280,720],[1792,1008],[2048,1152]]],
 ['9:16','Vertical',[[576,1024],[720,1280],[1008,1792],[1152,2048]]]
]
const $=id=>document.getElementById(id)
const steppe='moss_image_sft_int8_convrot_steppe_2x'
const levels=model=>model===steppe?[1,3]:model.startsWith('ming_image_02_design')?[0,1]:
 model.startsWith('seedream-')?[1,2,3]:[0,1,2,3]

function symbol(w,h,frame=''){
 return `<svg viewBox="0 0 28 28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">
  ${frame}<rect x="${(28-w)/2}" y="${(28-h)/2}" width="${w}" height="${h}" rx="2" fill="currentColor" fill-opacity=".09"/></svg>`
}

// reflect advanced edits and history without rewriting imported projects
export function syncImageSize(){
 const w=+$('width').value,h=+$('height').value
 const hosted=$('mode').value==='workflow',alias=$('cloudModel').value
 const model=hosted?(alias==='ming-image-design'?'ming_image_02_design':alias):$('pick').value
 const available=levels(model)
 let selected=null
 for(const [ratio,,sizes] of ratios){
  const button=$('imageRatios').querySelector(`[data-image-ratio="${ratio}"]`)
  const index=available.find(i=>sizes[i][0]===w&&sizes[i][1]===h)
  button.hidden=model===steppe&&ratio!=='1:1'
  const match=!button.hidden&&index!==undefined
  button.setAttribute('aria-pressed',String(match))
  if(match)selected={sizes,index}
 }
 $('imageAspectTitle').textContent=model==='kandinsky_imagesr2_int8_convrot'?'Source aspect ratio':'Aspect ratio'
 $('customDimensions').hidden=!!selected
 $('imageCustom').setAttribute('aria-pressed',String(!selected))
 $('imageResolutionPanel').hidden=!selected
 if(!selected)return
 $('imagePixels').textContent=w+' × '+h+' px'
 for(const [index,button] of [...$('imageResolutions').children].entries()){
  button.hidden=!available.includes(index)
  const [width,height]=selected.sizes[index]
  const full=width+' × '+height
  button.dataset.imageSize=width+'x'+height
  button.setAttribute('aria-pressed',String(index===selected.index))
  button.setAttribute('aria-label',full+' pixels')
  button.title=full+' pixels'
  button.querySelector('.edge').textContent=Math.max(width,height)
  button.querySelector('.pixels').textContent=full
 }
}

export function setupImageSize(flash,writeHosted){
 const root=$('imagePresets')
 root.innerHTML=`<div class="spread">
  <h3 id="imageAspectTitle">Aspect ratio</h3>
  <button type="button" id="imageCustom" aria-controls="customDimensions" aria-pressed="false">
   <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
    <path d="M3 7h4m6 0h8M3 17h9m6 0h3"/><circle cx="10" cy="7" r="3"/><circle cx="15" cy="17" r="3"/>
   </svg>Custom</button></div>
  <div role="group" id="imageRatios" aria-labelledby="imageAspectTitle"></div>
  <div id="imageResolutionPanel">
   <div class="spread"><h3 id="imageResolutionTitle">Resolution</h3><span id="imagePixels" aria-live="polite"></span></div>
   <div role="group" id="imageResolutions" aria-labelledby="imageResolutionTitle"></div>
  </div>`

 function choose([width,height]){
  if($('mode').value==='workflow')return writeHosted({width,height})
  const options=$('options')
  let params
  try{params=JSON.parse(options.value)}catch{}
  if(!params||typeof params!=='object'||Array.isArray(params)){
   flash('Correct the advanced options first.')
   return
  }
  // A named Sogni preset would override the chosen pixel dimensions.
  delete params.sizePreset
  options.value=JSON.stringify({...params,width,height},null,2)
  options.dispatchEvent(new Event('input',{bubbles:true}))
 }
 for(const [ratio,name,sizes] of ratios){
  const button=document.createElement('button')
  button.type='button'
  button.dataset.imageRatio=ratio
  button.setAttribute('aria-label',name+' '+ratio)
  const [w,h]=sizes[1],scale=w===h?19/w:24/Math.max(w,h)
  button.innerHTML=symbol(w*scale,h*scale)+ratio
  button.onclick=()=>{
   const tier=$('customDimensions').hidden?
    [...$('imageResolutions').children].findIndex(b=>b.getAttribute('aria-pressed')==='true'):1
   choose(sizes[tier]||sizes[1])
  }
  $('imageRatios').append(button)
 }
 for(const size of [5,9,13,17]){
  const button=document.createElement('button')
  button.type='button'
  button.innerHTML=symbol(size,size,'<path d="M3 9V3h6m10 0h6v6M3 19v6h6m10 0h6v-6"/>')+
   '<span class="edge"></span><span class="pixels"></span>'
  button.onclick=()=>choose(button.dataset.imageSize.split('x').map(Number))
  $('imageResolutions').append(button)
 }
 $('imageCustom').onclick=()=>{
  for(const button of $('imageRatios').children)button.setAttribute('aria-pressed','false')
  $('imageResolutionPanel').hidden=true
  $('customDimensions').hidden=false
  $('imageCustom').setAttribute('aria-pressed','true')
  $('width').focus()
 }
}
