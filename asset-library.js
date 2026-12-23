const $=id=>document.getElementById(id)
const mobile=!!window.Takechain
const formats={jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4',
 wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4',ogg:'audio/ogg',opus:'audio/opus',flac:'audio/flac',
 aac:'audio/aac',webm:'audio/webm',amr:'audio/amr',zip:'application/zip'}
const valid=a=>/^[a-f0-9-]{36}$/.test(a.id)&&Object.values(formats).includes(a.type)&&a.type!=='application/zip'&&
 typeof a.name==='string'&&a.name.length<=220&&Number.isSafeInteger(a.size)&&a.size>0&&a.size<=4*1024**3
let db
async function cache(method,...args){
 db??=new Promise((ok,no)=>{
  const r=indexedDB.open('takechain.assets',1)
  r.onupgradeneeded=()=>r.result.createObjectStore('files')
  r.onsuccess=()=>ok(r.result)
  r.onerror=()=>no(r.error)
 })
 const opened=await db
 return new Promise((ok,no)=>{
  const tx=opened.transaction('files',method.startsWith('get')?'readonly':'readwrite')
  const r=tx.objectStore('files')[method](...args)
  tx.oncomplete=()=>ok(r.result)
  tx.onabort=()=>no(tx.error||Error('Check phone storage.'))
 })
}
const alive=a=>!a.expires||a.expires>Date.now()
async function prune(hub,items){
 const ids=new Set(items.filter(alive).map(a=>hub+'/'+a.id))
 for(const key of await cache('getAllKeys'))
  if(!ids.has(key.split(':')[0]))await cache('delete',key)
}
async function download(hub,a,request){
 const key=hub+'/'+a.id
 const cached=await cache('get',key)
 if(cached?.size===a.size)return cached
 const parts=[]
 for(let offset=0;offset<a.size;){
  const k=key+':'+offset
  let part=await cache('get',k)
  if(!part){
   const {data}=await request('asset',{id:a.id,offset})
   const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0))
   if(bytes.length!==Math.min(384*1024,a.size-offset))throw Error('Incomplete media chunk.')
   await cache('put',new Blob([bytes]),k)
   part=await cache('get',k)
  }
  parts.push(part)
  offset+=part.size
 }
 const file=new Blob(parts,{type:a.type})
 await cache('put',file,key)
 await cache('delete',IDBKeyRange.bound(key+':',key+':\uffff'))
 return file
}
export function setupAssets({use,open,flash}){
 const panel=$('assetLibrary'),grid=$('assetGrid'),status=$('assetStatus'),forever=$('assetForever')
 const message=s=>status.textContent=s
 let urls=[],items=[],stamp='',hub='',sending=0
 const index='takechain.assetIndex'
 const error=e=>{message(e.message);flash(e.message)}
 async function api(path,headers={},body){
  const res=await fetch('/assets/'+path,{method:body?'POST':'GET',body,redirect:'error',headers:{...headers,'X-Takechain':'1'}})
  if(!res.ok)throw Error('Library request failed. Check the file format, storage and sign-in.')
  return res.json()
 }
 const button=(label,fn,disabled=false)=>Object.assign(document.createElement('button'),{
  textContent:label,type:'button',disabled,onclick:()=>Promise.resolve().then(fn).catch(error)})
 async function edit(data){
  try{draw(await api('edit',{'Content-Type':'application/json'},JSON.stringify(data)))}
  catch(e){await refresh();throw e}
 }
 function draw(result,force=false){
  if(result){
   items=result.items
   if(!mobile){
    forever.checked=result.forever
    $('retentionInfo').textContent=result.forever?'No expiration. Turning this off starts a new 30 days for all assets.':
      'Uploads stay for 30 days. Paired phones receive copies. Shared across accounts.'
    $('exportAssets').hidden=!items.length
   }
  }
  $('assetCount').textContent=items.length?' · '+items.length:''
  const key=JSON.stringify(items.map(({id,name,expires,file})=>[id,name,expires,!!file]))
  if(!force&&stamp===key)return
  stamp=key
  for(const url of urls)URL.revokeObjectURL(url)
  urls=[]
  grid.replaceChildren()
  if(!sending)message(items.length?'':mobile?'Pair with Docker in Settings to sync uploaded assets.':'Import photos, MP4, audio or a Takechain ZIP.')
  items.forEach((a,i)=>{
   const card=document.createElement('div'),tools=document.createElement('div')
   card.className='vaultCard'
   tools.className='vaultTools'
   const kind=a.type.split('/')[0],media=document.createElement(kind==='image'?'img':kind)
   let url='/assets/file/'+a.id
   if(mobile&&a.file){url=URL.createObjectURL(a.file);urls.push(url)}
   if(!mobile||a.file){
    if(kind==='image'){media.loading='lazy';media.alt=a.name}
    else{media.controls=true;media.preload='metadata';media.playsInline=true}
    media.src=url
    card.append(media)
   }
   const title=document.createElement('strong'),detail=document.createElement('small')
   title.textContent=a.name
   detail.textContent=(a.size/1048576).toFixed(2)+' MB · '+(a.expires?'Until '+new Date(a.expires).toLocaleDateString():'Kept forever')
   card.append(title,detail,tools)
   tools.append(button(mobile&&!a.file?'Syncing…':'Use',async()=>{
    if(!alive(a))throw Error('Asset expired.')
    let blob=a.file
    if(!mobile){
     const res=await fetch(url,{redirect:'error'})
     if(!res.ok)throw Error('Refresh the library and try again.')
     blob=await res.blob()
    }
    await use(new File([blob],a.name,{type:a.type}),kind)
   },mobile&&!a.file))
   if(!mobile){
    const change=(action,data={})=>edit({action,id:a.id,...data})
    const link=document.createElement('a')
    link.href='/assets/download/'+a.id;link.download='';link.textContent='Export'
    tools.append(link,button('Rename',()=>{
     const name=prompt('Asset name',a.name)?.trim()
     if(name)return change('rename',{name})
    }),button('↑',()=>change('move',{step:-1}),!i),button('↓',()=>change('move',{step:1}),i===items.length-1),
    button('Delete',()=>confirm('Delete '+a.name+' from the library and paired caches? Existing drafts and jobs keep their own copies.')&&change('delete')))
    tools.querySelectorAll('button')[2].ariaLabel='Move earlier'
    tools.querySelectorAll('button')[3].ariaLabel='Move later'
   }
   grid.append(card)
  })
 }
 async function refresh(){
  if(!mobile)draw(await api('list'))
  else draw({items:items.filter(alive)})
 }
 async function remember(files){
  if(mobile)return
  sending++
  try{
   for(const file of files){
    const id=crypto.randomUUID(),type=formats[file.name.split('.').pop().toLowerCase()]||file.type
    if(!file.size||file.size>4*1024**3)throw Error('Choose a nonempty file up to 4 GiB.')
    const step=4*1024**2
    for(let start=0;start<file.size;start+=step){
     message('Saving '+file.name+' · '+Math.floor(100*start/file.size)+'%')
     const result=await api('upload',{'X-Upload-Id':id,'X-Offset':start,'X-Name':encodeURIComponent(file.name),
      'X-Size':file.size,'Content-Type':type},file.slice(start,start+step))
     if(result.items)draw(result)
    }
   }
   message('Saved to library.')
  }catch(e){error(Error('Asset not saved. '+e.message))}
  finally{sending--}
 }
 async function restore(id){
  if(!mobile)return
  hub=id
  const saved=JSON.parse(localStorage.getItem(index)||'{}')
  const rows=saved.hub===hub?saved.items.filter(alive):[]
  await prune(hub,rows)
  for(const a of rows)a.file=await cache('get',hub+'/'+a.id)
  draw({items:rows})
 }
 async function sync(id,request){
  const rows=[]
  let page
  do{
   try{page=await request('assets',{offset:rows.length})}catch(e){if(e.status===404)return;throw e}
   if(!page.items?.every(valid)||page.more&&!page.items.length)throw Error('Invalid asset index.')
   rows.push(...page.items)
  }while(page.more)
  if(id!==hub)return
  const live=rows.filter(alive)
  localStorage.setItem(index,JSON.stringify({hub,items:live}))
  await prune(hub,live)
  for(const a of live)a.file=items.find(x=>x.id===a.id)?.file
  draw({items:live})
  let failed=0
  for(const a of live){
   if(a.file)continue
   try{
    message('Syncing '+a.name+'…')
    a.file=await download(hub,a,request)
    draw()
   }catch{failed++}
  }
  if(failed){message(failed+' pending. Check phone storage and connection.');throw Error('Some assets are still pending.')}
  if(live.length)message('Synced from Docker.')
 }
 panel.ontoggle=()=>{if(panel.open)refresh().catch(error)}
 $('openAssets').onclick=()=>{open();panel.open=true;panel.scrollIntoView()}
 if(!mobile){
  $('assetControls').hidden=false
  $('recoverAssets').onclick=async()=>{
   if(!confirm('Copy all available job references and keyframes into this shared library? This may restore previously deleted assets and sync them to paired phones.'))return
   $('recoverAssets').disabled=true
   message('Importing job references…')
   try{
    const result=await api('recover',{},'{}')
    draw(result)
    message('Import complete.'+(result.skipped?' Skipped '+result.skipped+' unavailable or unsupported files.':''))
   }catch(e){error(e)}
   finally{$('recoverAssets').disabled=false}
  }
  $('importAssets').onclick=()=>$('assetFiles').click()
  $('assetFiles').onchange=e=>{void remember([...e.target.files]);e.target.value=''}
  forever.onchange=()=>edit({action:'retention',forever:forever.checked}).catch(error)
  window.addEventListener('assetupload',e=>void remember(e.detail))
  window.addEventListener('beforeunload',e=>{if(sending){e.preventDefault();e.returnValue=''}})
 }else{
  setInterval(()=>{if(items.some(a=>!alive(a))){items=items.filter(alive);draw();void prune(hub,items)}},60000)
 }
 return {remember,restore,sync,refresh:()=>refresh().catch(error),async unlink(){
  localStorage.removeItem(index);hub='';draw({items:[]});await cache('clear')
 }}
}
