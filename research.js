// Only an explicit query is sent to search. No account, draft, chat or media.
const wiki='en.wikipedia.org',commons='commons.wikimedia.org'
const anonymous={credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'}
function imageURL(url){
 try{
  const u=new URL(url)
  if(u.origin==='https://upload.wikimedia.org'&&!u.username&&!u.password&&
     /\.(jpe?g|png|webp)$/i.test(u.pathname))return u.href
 }catch{}
}
async function lookup(host,q,signal){
 const files=host===commons
 const params=new URLSearchParams({origin:'*',action:'query',format:'json',formatversion:'2',
  generator:'search',gsrsearch:files?q+' filetype:bitmap':q,gsrlimit:files?10:6,
  ...(files?{gsrnamespace:6,prop:'imageinfo',iiprop:'url|mime',iiurlwidth:960}:
   {prop:'extracts|pageimages',exintro:1,explaintext:1,exchars:480,exlimit:6,piprop:'thumbnail',pithumbsize:960,pilicense:'any'})})
 const response=await fetch('https://'+host+'/w/api.php?'+params,{...anonymous,signal})
 if(!response.ok)throw Error()
 const data=await response.json()
 if(data.error)throw Error()
 return (data.query?.pages||[]).sort((a,b)=>a.index-b.index).map(p=>{
  const file=p.imageinfo?.[0]
  return {title:p.title.slice(0,180),excerpt:p.extract?.trim().slice(0,500),
   source:'https://'+host+'/wiki/'+encodeURIComponent(p.title.replaceAll(' ','_')),
   image:imageURL(files?file?.thumburl||file?.url:p.thumbnail?.source)}
 })
}

async function photo(url,signal){
 const response=await fetch(url,{...anonymous,signal})
 const limit=6*1024**2
 if(!response.ok||+response.headers.get('content-length')>limit)throw Error()
 const bytes=await response.blob()
 if(bytes.size>limit||!/^image\/(jpeg|webp|png)$/.test(bytes.type))throw Error()
 const bitmap=await createImageBitmap(bytes)
 try{
  const canvas=document.createElement('canvas')
  const scale=Math.min(1,1200/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.max(1,Math.round(bitmap.width*scale))
  canvas.height=Math.max(1,Math.round(bitmap.height*scale))
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
  const blob=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',.95))
  if(!blob)throw Error()
  return new File([blob],'character.jpg',{type:'image/jpeg'})
 }finally{bitmap.close()}
}

export function setupResearch({$,node,button,addImage,lock,defaultRole}){
 const dialog=$('research'),input=$('webQuery'),status=$('searchInfo'),results=$('webResults')
 let sources=[],request
 function open(url){
  if(window.Takechain?.openSearch){
   if(!Takechain.openSearch(url))status.textContent='Could not open browser.'
  }else window.open(url,'_blank','noopener,noreferrer')
 }
 function refresh(){
  $('webSources').replaceChildren(...sources.map(item=>{
   const b=button(item.title+' ×',()=>{sources=sources.filter(x=>x!==item);refresh()})
   b.title=item.excerpt
   b.setAttribute('aria-label','Remove '+item.title)
   return b
  }))
  $('writerSearch').textContent='Web search'+(sources.length?' · '+sources.length+' selected':'')
  for(const b of results.querySelectorAll('[data-source]')){
   b.disabled=sources.some(x=>x.source===b.dataset.source)
   b.textContent=b.disabled?'Added':'Use in script'
  }
 }
 function card(item,images){
  const row=node('article'),source=button(item.title+' ↗',()=>open(item.source),'link')
  if(images){
   const img=node('img')
   img.alt=item.title;img.referrerPolicy='no-referrer';img.loading='lazy'
   img.crossOrigin='anonymous'
   img.onerror=()=>{img.remove();use.remove()}
   img.src=item.image
   const use=button('Add reference',()=>lock(async()=>{
    status.textContent='Loading reference…'
    const download=new AbortController(),timer=setTimeout(()=>download.abort(),20000)
    let file
    try{file=await photo(item.image,download.signal)}
    catch{return status.textContent='Cannot import this photo. Open its source to check availability.'}
    finally{clearTimeout(timer)}
    if(!dialog.open)return
    try{
     const role=$('webRole').value
     const ref=await addImage(file,role)
     status.textContent=ref.tag+' added · '+role
     use.textContent='Added '+ref.tag
     use.onclick=null
    }catch(e){status.textContent=e.message}
   }))
   row.append(img,source,use)
  }else{
   const use=button('Use in script',()=>{
    if(sources.length>=5)return status.textContent='Remove a selected source before adding another.'
    sources.push(item);refresh()
    status.textContent='Selected for Screenwriter and storyboard planning.'
   })
   use.dataset.source=item.source
   row.append(source,node('p',item.excerpt),use)
  }
  results.append(row)
 }
 function mode(){
  request?.abort()
  const images=$('webKind').value==='images'
  $('webRole').hidden=!images
  results.classList.toggle('pictures',images)
  results.replaceChildren()
  status.textContent=images?'Choose images you have permission to use. Match the letter for more views of one character.':'Pick sources to share with Screenwriter. Only the search terms go to Wikipedia.'
 }
 async function search(){
  const q=input.value.trim()
  if(!q)return input.focus()
  mode()
  const images=$('webKind').value==='images',controller=request=new AbortController()
  status.textContent='Searching…'
  const timer=setTimeout(()=>controller.abort(),15000)
  const seen=new Set()
  let failed=false
  await Promise.all((images?[wiki,commons]:[wiki]).map(async host=>{
   try{
    const items=await lookup(host,q,controller.signal)
    if(controller.signal.aborted)return
    for(const item of items){
     if(images?(!item.image||seen.has(item.image)):!item.excerpt)continue
     seen.add(item.image)
     card(item,images)
    }
    refresh()
   }catch{failed=true}
  }))
  clearTimeout(timer)
  if(request!==controller||!dialog.open)return
  status.textContent=results.childElementCount?
   (images?'Wikipedia & Wikimedia Commons · Check rights before use.':'Wikipedia · Pick sources to guide your script.')+(failed?' Some results unavailable.':''):
   (failed?'Search unavailable. Try again or open DuckDuckGo.':'No matches. Try different terms or DuckDuckGo.')
 }
 $('webKind').onchange=mode
 $('webSubmit').onclick=search
 input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();search()}}
 $('webExternal').onclick=()=>{
  if(!input.value.trim())return input.focus()
  open('https://duckduckgo.com/?q='+encodeURIComponent(input.value.trim())+($('webKind').value==='images'?'&iax=images&ia=images':''))
 }
 function show(kind){
  $('webKind').value=kind
  $('webRole').value=defaultRole()
  mode();dialog.showModal();input.focus()
 }
 $('findImages').onclick=()=>show('images')
 $('writerSearch').onclick=()=>show('web')
 $('closeSearch').onclick=()=>dialog.close()
 dialog.onclose=()=>{request?.abort();results.replaceChildren()}
 return {selected:()=>sources.map(({title,excerpt})=>({title,excerpt})),clear(){sources=[];input.value='';refresh()}}
}
