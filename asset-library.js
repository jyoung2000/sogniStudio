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
const queued=hub=>'pending/'+hub+'/'
const alive=a=>!a.expires||a.expires>Date.now()
async function prune(hub,items){
 const ids=new Set(items.filter(alive).map(a=>hub+'/'+a.id))
 for(const key of await cache('getAllKeys'))
  if(!key.startsWith(queued(hub))&&!ids.has(key.split(':')[0]))await cache('delete',key)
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
// A retry always uses the original UUID. Docker can respond to the first chunk
// with the position of a partial upload, or acknowledge a completed upload.
async function upload(a,request){
 const {id,name,type,size,file}=a
 for(let offset=0,resets=0;offset<size;){
  const bytes=new Uint8Array(await file.slice(offset,offset+384*1024).arrayBuffer())
  let raw=''
  for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
  const {offset:next,item}=await request('asset-upload',{id,name,type,size,offset,data:btoa(raw)})
  if(!Number.isSafeInteger(next)||next<0||next>size||next<=offset&&++resets>3)throw Error('Invalid upload position.')
  if(next===size){
   if(!item||!valid(item)||item.size!==size)throw Error('Incomplete asset upload.')
   return item
  }
  offset=next
 }
}
export function setupAssets({use,open,flash}){
 const panel=$('assetLibrary'),grid=$('assetGrid'),status=$('assetStatus'),forever=$('assetForever')
 const message=s=>status.textContent=s
 let urls=[],items=[],stamp='',hub='',sending=0
 const index='takechain.assetIndex',pending=new Map()
 let writable=false,revision,remote,epoch=0,updates=0,chain=Promise.resolve()
 // Apply phone edits to the exact library version the user saw. Never replay
 // a stale edit against an updated list after reconnecting.
 const serial=fn=>{
  const task=chain.then(fn)
  chain=task.catch(()=>{})
  return task
 }
 const changed=()=>window.dispatchEvent(new Event('librarychange'))
 const queueStatus=document.createElement('small')
 queueStatus.id='assetPending'
 status.after(queueStatus)
 function showQueue(){
  queueStatus.hidden=!pending.size
  queueStatus.textContent=pending.size?pending.size+' pending upload'+(pending.size===1?'':'s')+'. Sync retries automatically.':''
 }
 showQueue()
 const error=e=>{message(e.message);flash(e.message)}
 async function api(path,headers={},body){
  const res=await fetch('/assets/'+path,{method:body?'POST':'GET',body,redirect:'error',headers:{...headers,'X-Takechain':'1'}})
  if(!res.ok)throw Error('Library request failed. Check the file format, storage and sign-in.')
  return res.json()
 }
 const button=(label,fn,disabled=false)=>Object.assign(document.createElement('button'),{
  textContent:label,type:'button',disabled,onclick:()=>Promise.resolve().then(fn).catch(error)})
 async function edit(data){
  if(mobile){
   const request=remote,base=revision
   if(!request||!writable||!base)throw Error('Connect to Docker before editing.')
   return serial(async()=>{
    try{await request('asset-edit',{...data,revision:base})}
    catch(e){
     changed()
     if(e.status===409||e.status===410)throw Error('Library changed on Docker. Check the updated list and try again.')
     throw e
    }
    try{await pull(request)}catch{changed();throw Error('Change saved. Waiting for the updated library.')}
   })
  }
  updates++
  sending++
  try{draw(await api('edit',{'Content-Type':'application/json'},JSON.stringify({...data,revision})))}
  catch(e){await refresh();throw e}
  finally{sending--}
 }
 function draw(result,force=false){
  if(result){
   items=result.items
   if(!mobile){
    revision=result.revision
    forever.checked=result.forever
    $('retentionInfo').textContent=result.forever?'No expiration. Turning this off starts a new 30 days for all assets.':
      'Uploads stay for 30 days. Paired phones receive copies. Shared across accounts.'
    $('exportAssets').hidden=!items.length
   }
  }
  if(mobile)$('assetControls').hidden=!writable
  $('assetCount').textContent=items.length?' · '+items.length:''
  const key=hub+writable+JSON.stringify(items.map(({id,name,expires,file})=>[id,name,expires,!!file]))
  if(!force&&stamp===key)return
  stamp=key
  for(const url of urls)URL.revokeObjectURL(url)
  urls=[]
  grid.replaceChildren()
  if(!sending){
   const empty=!mobile?'Import photos, MP4, audio or a Takechain ZIP.':
    !hub?'Pair with Docker in Settings to sync uploaded assets.':
    writable?'Import photos, MP4 or audio to share with Docker.':'Waiting for assets from Docker.'
   message(items.length?'':empty)
  }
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
   if(!mobile||writable){
    const change=(action,data={})=>edit({action,id:a.id,...data})
    if(!mobile){
     const link=document.createElement('a')
     link.href='/assets/download/'+a.id;link.download='';link.textContent='Export'
     tools.append(link)
    }
    tools.append(button('Rename',()=>{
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
  if(mobile)return draw({items:items.filter(alive)})
  const ticket=++updates,result=await api('list')
  if(ticket===updates)draw(result)
 }
 async function refreshIfOpen(){
  if(!mobile&&panel.open&&!panel.closest('[hidden]')&&!sending&&!$('recoverAssets').disabled)
   await refresh().catch(e=>message(e.message))
 }
 async function remember(files,detached=false){
  if(mobile&&!writable)return
  const startEpoch=epoch
  sending++
  if(!mobile)updates++
  try{
   for(const file of files){
    const id=crypto.randomUUID(),type=formats[file.name.split('.').pop().toLowerCase()]||file.type
    if(!file.size||file.size>4*1024**3)throw Error('Choose a nonempty file up to 4 GiB.')
    const step=4*1024**2
    if(mobile){
     const a={id,name:file.name,type,size:file.size,created:Date.now()}
     if(!valid(a)||!a.name.replace(/[. ]/g,'')||new TextEncoder().encode(a.name).length>220)
      throw Error('Choose a supported photo, MP4 or audio file with a shorter name.')
     // Detach Android picker content before storing it across WebView restarts.
     if(detached)a.file=file
     else{
      const parts=[]
      for(let offset=0;offset<file.size;offset+=step){
       if(startEpoch!==epoch)return
       parts.push(new Blob([await file.slice(offset,offset+step).arrayBuffer()]))
      }
      a.file=new Blob(parts,{type})
     }
     if(startEpoch!==epoch)return
     await cache('put',a,queued(hub)+id)
     if(startEpoch!==epoch)return
     pending.set(id,a)
     showQueue()
     changed()
     continue
    }
    for(let start=0;start<file.size;start+=step){
     message('Saving '+file.name+' · '+Math.floor(100*start/file.size)+'%')
     const result=await api('upload',{'X-Upload-Id':id,'X-Offset':start,'X-Name':encodeURIComponent(file.name),
      'X-Size':file.size,'Content-Type':type},file.slice(start,start+step))
     if(result.items)draw(result)
    }
   }
   if(!mobile)message('Saved to library.')
  }catch(e){error(Error('Asset not saved. '+e.message))}
  finally{sending--}
 }
 function reset(id){
  epoch++
  hub=id
  writable=false
  revision=remote=undefined
  pending.clear()
  showQueue()
  draw({items:[]},true)
 }
 async function restore(id){
  if(!mobile)return
  reset(id)
  const saved=JSON.parse(localStorage.getItem(index)||'{}')
  const rows=saved.hub===hub?saved.items.filter(alive):[]
  await prune(hub,rows)
  for(const key of await cache('getAllKeys')){
   if(!key.startsWith(queued(hub)))continue
   const a=await cache('get',key)
   if(a&&valid(a)&&a.file?.size===a.size)pending.set(a.id,a)
  }
  showQueue()
  for(const a of rows)a.file=await cache('get',hub+'/'+a.id)
  writable=saved.hub===hub&&saved.writable===true
  draw({items:rows})
 }
 async function pull(request){
  const rows=[],session=epoch
  let page,version
  do{
   page=await request('assets',rows.length?{offset:rows.length,revision:version}:{offset:0})
   if(page.hub&&page.hub!==hub){
    remote=undefined
    throw Error('Docker library changed. Pair again.')
   }
   if(!page.items?.every(valid)||page.more&&!page.items.length)throw Error('Invalid asset index.')
   if(rows.length&&version!==page.revision)throw Object.assign(Error('Library changed.'),{status:409})
   version=page.revision
   rows.push(...page.items)
  }while(page.more)
  const live=rows.filter(alive)
  await prune(hub,live)
  if(session!==epoch)throw Error('Pairing changed.')
  writable=page.writable===true&&page.hub===hub&&typeof version==='string'&&!!version
  revision=version
  remote=request
  localStorage.setItem(index,JSON.stringify({hub,items:live,writable}))
  for(const a of live)a.file=items.find(x=>x.id===a.id)?.file
  draw({items:live})
  return live
 }
 async function sync(id,request){
  if(!id||id!==hub)return
  const session=epoch
  const send=async(method,data)=>{
   if(epoch!==session)throw Error('Pairing changed.')
   const result=await request(method,data)
   if(epoch!==session)throw Error('Pairing changed.')
   return result
  }
  let live
  try{live=await pull(send)}catch(e){
   if(e.status!==404)throw e
   writable=false
   draw()
   return
  }
  let failed=0
  if(writable&&pending.size){
   for(const a of [...pending.values()].sort((a,b)=>a.created-b.created)){
    message('Uploading '+a.name+'…')
    try{
     const item=await upload(a,send)
     // The server may deduplicate against an existing asset under another UUID.
     await cache('put',a.file,hub+'/'+item.id).catch(()=>{}) // Download again if storage was full.
    }catch(e){
     if(e.status!==410){failed++;break}
     // The previous request succeeded but the asset has since been deleted.
    }
    await cache('delete',queued(hub)+a.id)
    pending.delete(a.id)
    showQueue()
   }
   live=await pull(send)
  }
  for(const a of live){
   if(a.file)continue
   try{
    message('Syncing '+a.name+'…')
    a.file=await download(hub,a,send)
    draw()
   }catch{failed++}
  }
  if(failed){message('Some assets are pending. Check phone storage and connection.');throw Error('Some assets are still pending.')}
  if(live.length)message(writable?'Synced with Docker.':'Synced from Docker.')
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
  forever.onchange=()=>edit({action:'retention',forever:forever.checked}).catch(error)
  window.addEventListener('beforeunload',e=>{if(sending){e.preventDefault();e.returnValue=''}})
 }else{
  $('recoverAssets').hidden=$('exportAssets').hidden=forever.closest('label').hidden=true
  $('assetFiles').accept=$('assetFiles').accept.replace(',.zip','')
  $('retentionInfo').textContent='Imports and new references sync with Docker. Manage expiration on Docker.'
  setInterval(()=>{if(items.some(a=>!alive(a)))serial(async()=>{
   items=items.filter(alive);draw();await prune(hub,items)
  }).catch(error)},60000)
 }
 $('importAssets').onclick=()=>$('assetFiles').click()
 $('assetFiles').onchange=e=>{void remember([...e.target.files]);e.target.value=''}
 window.addEventListener('assetupload',e=>void remember(e.detail))
 return {remember,restore:id=>serial(()=>restore(id)),sync:(id,request)=>serial(()=>sync(id,request)),
  refreshIfOpen,refresh:()=>refresh().catch(error),unlink(){
   reset('')
   localStorage.removeItem(index)
   return serial(()=>cache('clear'))
  }}
}
