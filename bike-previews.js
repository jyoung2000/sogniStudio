import {styleSnapshot,originalPrompt,saveDefault} from './styles.js'

// Column and row in the bundled comparison sheet. Every cell shows the
// same bike. Custom text gets an illustrative match until an actual test.
const looks=['none','film','natural','neon','anime','watercolor','mono','retro','comic','clay','pastel','pixel']
const hints=[
 [/monochrome|black (and|&) white|gr[ae]yscale|noir|charcoal/,'mono'],
 [/pixel|8.bit|16.bit/,'pixel'],[/clay|plasticine|miniature/,'clay'],
 [/watercolou?r|wash|pigment|gouache/,'watercolor'],[/anime|cel.shad|manga/,'anime'],
 [/comic|halftone|ink|sketch|engraving/,'comic'],[/pastel|chalk|lavender|powder/,'pastel'],
 [/neon|cyberpunk|magenta|synthwave/,'neon'],[/vintage|retro|sepia|faded/,'retro'],
 [/cinema|35 ?mm|film|dramatic/,'film'],[/daylight|natural|realism/,'natural']
]
function example(tile,p){
 const text=[p.notes,p.basePrompt].filter(Boolean).join(' ').toLowerCase()
 const look=hints.find(([rx])=>rx.test(text))?.[1]||p.preset
 const n=Math.max(0,looks.indexOf(look))
 const filters=[]
 if(p.strength==='Bold')filters.push('contrast(1.13) saturate(1.17)')
 if(p.strength==='Subtle')filters.push('contrast(.94) saturate(.88)')
 if(/warm|gold|amber|copper|orange/.test(text))filters.push('sepia(.38) saturate(1.3)')
 if(/cool|blue|cobalt|icy/.test(text))filters.push('hue-rotate(24deg) saturate(1.24)')
 if(/dark|low.key|moody/.test(text))filters.push('brightness(.69)')
 if(/high.key|bright|airy/.test(text))filters.push('brightness(1.15)')
 tile.style.backgroundImage=n?'url("style-bikes.webp")':'url("style-stock.webp")'
 tile.style.backgroundSize=n?'300% 400%':'cover'
 tile.style.backgroundPosition=n?(n%3*50)+'% '+(Math.floor(n/3)*100/3)+'%':'center'
 tile.style.filter=filters.join(' ')
 tile.dataset.source=text||p.strength&&p.strength!=='Balanced'?'estimate':'example'
}

// Cache only the downscaled result, never the uploaded photo, key or prompt.
// Direction includes strength, preset text and notes. Editing any of them
// invalidates a hit, while renaming or pinning a style leaves it intact.
let db
async function cache(direction,data){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('bike-v1/'+direction))
 db??=new Promise((ok,no)=>{
  const open=indexedDB.open('TakechainBikePreviews',1)
  open.onupgradeneeded=()=>open.result.createObjectStore('images').createIndex('age','time')
  open.onsuccess=()=>ok(open.result)
  open.onerror=open.onblocked=()=>no(Error('Preview storage unavailable.'))
 })
 const library=await db
 return new Promise((ok,no)=>{
  const tx=library.transaction('images',data?'readwrite':'readonly')
  const images=tx.objectStore('images')
  if(data){
   images.put({time:Date.now(),data},hash)
   const keys=images.index('age').getAllKeys()
   keys.onsuccess=()=>{for(const id of keys.result.slice(0,-160))images.delete(id)}
  }
  const request=images.get(hash)
  tx.oncomplete=()=>ok(request.result?.data)
  tx.onabort=()=>no(Error('Could not store the preview.'))
 })
}

export function bikePreviews(test){
 const bindings=new WeakMap()
 const dialog=document.createElement('dialog')
 dialog.id='bikeDialog'
 dialog.setAttribute('aria-labelledby','bikeTitle')
 dialog.innerHTML=`
  <div class="spread"><h2 id="bikeTitle"></h2><button class="link" id="bikeClose">Close</button></div>
  <div class="bikeCompare">
   <figure><img loading="lazy" src="style-stock.webp" alt="Blue bicycle with sunflowers"><figcaption>Original</figcaption></figure>
   <figure><span class="bikeTile" id="bikeAfter"></span><figcaption id="bikeCaption"></figcaption></figure>
  </div>
  <p id="bikeDirection"></p>
  <div id="bikeEditor"><label for="bikeText">Default style prompt</label>
   <textarea id="bikeText" rows="4" maxlength="600"></textarea>
   <small>Applies to new selections on this device. Saved styles and queued jobs keep their wording.</small></div>
  <p id="bikeError" role="status"></p>
  <button id="bikeTest">Test on bike</button>
  <small>One Sogni image edit. May use plan capacity or Sparks.</small>
  <div id="bikeActions"><button class="link" id="bikeReset">Reset to original</button><button class="primary" id="bikeSave">Save default</button></div>`
 document.body.append(dialog)
 const $=id=>dialog.querySelector('#bike'+id)
 function caption(tile){
  if(tile===$('After'))$('Caption').textContent=({test:'Sogni test',example:'Preset example',estimate:'Approximation'})[tile.dataset.source]
 }
 function show(tile,data){
  tile.style.backgroundImage='url("'+data+'")'
  tile.style.backgroundSize='cover'
  tile.style.backgroundPosition='center'
  tile.style.filter=''
  tile.dataset.source='test'
  caption(tile)
 }
 function paint(tile,p){
  let snapshot
  try{snapshot=styleSnapshot(p)}catch{}
  const direction=snapshot?.direction||''
  if(bindings.get(tile)===direction)return
  bindings.set(tile,direction)
  tile.classList.add('bikeTile')
  example(tile,p)
  caption(tile)
  if(!direction)return
  cache(direction).then(data=>{
   if(data&&bindings.get(tile)===direction)show(tile,data)
  }).catch(()=>{})
 }
 async function remember(p,image){
  const {direction}=styleSnapshot(p)
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=384
  canvas.getContext('2d').drawImage(image,0,0,384,384)
  const data=canvas.toDataURL('image/jpeg',.88)
  for(const tile of document.querySelectorAll('.bikeTile'))if(bindings.get(tile)===direction)show(tile,data)
  await cache(direction,data)
 }
 async function generate(p,signal){
  const blob=await test({direction:styleSnapshot(p).direction,signal})
  signal.throwIfAborted()
  const image=new Image(),url=URL.createObjectURL(blob)
  try{
   image.src=url
   await image.decode()
   signal.throwIfAborted()
   await remember(p,image)
  }finally{URL.revokeObjectURL(url)}
 }
 async function missing(payloads,signal,progress){
  // Recheck the persistent cache before estimating the charge, including
  // when several names share the same effective prompt.
  const unique=new Map(payloads.map(p=>[styleSnapshot(p).direction,p]))
  const pending=[]
  for(const [direction,p] of unique){
   signal.throwIfAborted()
   if(!await cache(direction))pending.push(p)
  }
  signal.throwIfAborted()
  if(!pending.length)return 'All saved styles have bike previews.'
  const total=pending.length
  if(!confirm('Generate '+total+' missing bike preview'+(total===1?'':'s')+' for your saved styles? Each Sogni image edit may use plan capacity or Sparks.'))return ''
  for(const [i,p] of pending.entries()){
   signal.throwIfAborted()
   progress((i+1)+' of '+total)
   await generate(p,signal)
  }
  return 'Bike previews saved.'
 }
 let controller
 function close(){
  controller?.abort()
  controller=null
  dialog.close()
 }
 $('Close').onclick=close
 dialog.oncancel=e=>{e.preventDefault();close()}
 function open(payload,title,onSave){
  const edit=!!onSave,text=$('Text')
  $('Title').textContent=title
  $('Editor').hidden=$('Actions').hidden=!edit
  $('Direction').hidden=edit
  text.value=payload.basePrompt??originalPrompt(payload.preset)
  const draft=()=>edit?{preset:payload.preset,basePrompt:text.value===originalPrompt(payload.preset)?undefined:text.value}:payload
  function update(){
   $('Error').textContent=''
   let snapshot
   try{snapshot=styleSnapshot(draft())}catch(e){$('Error').textContent=e.message}
   $('Test').disabled=$('Save').disabled=!snapshot||!!controller
   $('Reset').disabled=!!controller
   text.disabled=!!controller
   $('Test').textContent=controller?'Testing…':'Test on bike'
   $('Direction').textContent=snapshot?.direction||''
   paint($('After'),draft())
  }
  text.oninput=update
  $('Reset').onclick=()=>{
   text.value=originalPrompt(payload.preset)
   update()
   $('Error').textContent='Original prompt restored. Save default to keep it.'
  }
  $('Save').onclick=()=>{
   try{saveDefault(payload.preset,text.value);onSave();close()}
   catch(e){$('Error').textContent=e.message}
  }
  $('Test').onclick=async()=>{
   if(controller)return
   const p=draft(),job=controller=new AbortController()
   update()
   try{
    await generate(p,job.signal)
   }catch(e){if(controller===job)$('Error').textContent=e.message||'Could not test this style.'}
   finally{
    if(controller===job){
     controller=null
     const error=$('Error').textContent
     update()
     $('Error').textContent=error
    }
   }
  }
  update()
  dialog.showModal()
 }
 return {paint,remember,open,missing}
}
