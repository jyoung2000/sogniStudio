// A file's position and display name aren't its identity. Link new jobs by
// exact file bytes, and reuse a random per-file key for large source movies
// to avoid a second multi-gigabyte pass on the phone.
const large=32*1024*1024,identities=new WeakMap()
async function digest(bytes){
 const hash=await crypto.subtle.digest('SHA-256',bytes)
 return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}
async function identity(file){
 if(!identities.has(file)){
  const key=file.size>large||!crypto.subtle?'file-'+crypto.randomUUID():
   'sha256-'+await digest(await file.arrayBuffer())
  identities.set(file,key)
 }
 return identities.get(file)
}
export async function indexInputs(refs){
 for(const ref of refs){
  if(!(ref.file instanceof Blob)||!ref.file.size)continue
  ref.inputKey=await identity(ref.file)
  ref.inputSize=ref.file.size
 }
}
export async function sameInput(ref,file){
 if(!(file instanceof Blob)||!file.size||ref.inputSize&&file.size!==ref.inputSize)return false
 if(!ref.inputKey)return true
 if(ref.inputKey.startsWith('file-')){
  identities.set(file,ref.inputKey)
  return true
 }
 try{return await identity(file)===ref.inputKey}catch{return false}
}
function named(file,ref){
 const copy=new File([file],ref.name||file.name||ref.tag,{type:file.type||ref.mimeType})
 if(ref.inputKey)identities.set(copy,ref.inputKey)
 return copy
}
export async function findCopies(item,jobs,library,read,signal){
 // Use another saved input (including a batch copy), never a completed
 // render substituted for a reference or an approximate filename match.
 for(const ref of item.refs){
  if(ref.file||!ref.inputKey)continue
  for(const job of jobs){
   if(job.uid===item.uid)continue
   const i=job.refs?.findIndex(a=>a.kind===ref.kind&&a.inputKey===ref.inputKey&&a.inputSize===ref.inputSize)
   if(!(i>=0))continue
   signal.throwIfAborted()
   const file=await read(job,i)
   if(await sameInput(ref,file)){ref.file=named(file,ref);break}
  }
  if(ref.file||!ref.inputKey.startsWith('sha256-')||ref.kind==='video')continue
  for(const p of library){
   signal.throwIfAborted()
   const candidates=ref.kind==='audio'?[p.voice]:[...p.photos||[],p.sheet]
   for(const file of candidates){
    if(await sameInput(ref,file)){ref.file=named(file,ref);break}
   }
   if(ref.file)break
  }
 }
}
// A project fixes the input slots. Map the SDK binding back to the saved
// tag rather than matching by the order of attached files (an edit can
// deliberately reverse photos). Gaps must never shift later references.
const aliases={
 referenceVideo1:'referenceVideo',referenceAudio1:'referenceAudio',
 referenceAudioIdentity:'referenceAudio',gptImageMask:'referenceMask',
 controlVideo:'referenceVideo3',referenceMaskVideo:'referenceVideo2'
}
const canonical=slot=>aliases[slot]||slot
function bindings(job){
 const slots=new Map(),groups={image:[],video:[],audio:[]}
 for(const ref of [...job.refs||[],...job.missing||[]])groups[ref.kind]?.push(ref)
 const p=job.params||{}
 const add=(slot,tag)=>{if(typeof tag==='string')slots.set(canonical(slot),tag)}
 if(job.mode==='sequence'){
  for(const [kind,refs] of Object.entries(groups)){
   refs.forEach((a,i)=>add(kind==='image'?i?'contextImage'+(i+1):'referenceImage':
    kind==='video'?'referenceVideo'+(i+1):'referenceAudio'+(i+1),a.tag))
  }
 }else{
  for(const key of ['referenceImage','startingImage','referenceImageEnd','referenceVideo','referenceAudio','referenceAudioIdentity','referenceMask','gptImageMask','controlVideo','referenceMaskVideo'])add(key,p[key])
  add('cnImage',p.controlNet?.image)
  for(const key of ['referenceImageUrls','referenceAudioUrls','referenceVideoUrls']){
   if(Array.isArray(p[key]))p[key].forEach((tag,i)=>add(key+':'+i,tag))
  }
  for(const key of ['contextImages','referenceVideos','referenceAudios','keyframes']){
   const items=p[key]
   if(!Array.isArray(items))continue
   const prefix={contextImages:'contextImage',referenceVideos:'referenceVideo',referenceAudios:'referenceAudio',keyframes:'keyframeImage'}[key]
   const offset=key==='contextImages'?!!p.referenceImage:key==='keyframes'?false:true
   items.forEach((tag,i)=>add(prefix+(i+1+Number(offset)),key==='keyframes'?tag?.image:tag))
  }
 }
 return slots
}
export async function restoreShotFiles(item,shot){
 const wanted=bindings(item),found=bindings(shot)
 const available=new Map((shot.refs||[]).filter(r=>r.file).map(r=>[r.tag,r]))
 // Keep explicit upload slot numbers even when an earlier optional file
 // was absent and there is no placeholder in the recovered SDK array.
 const bySlot=new Map([...available.values()].filter(r=>r.sourceSlot).map(r=>[canonical(r.sourceSlot),r]))
 for(const a of item.refs){
  if(a.file||a.timeline)continue
  for(const [slot,tag] of wanted){
   if(a.tag!==tag)continue
   const candidate=bySlot.get(slot)||available.get(found.get(slot))
   if(candidate?.sourceSlot&&canonical(candidate.sourceSlot)!==slot)continue
   if(candidate?.kind!==a.kind||!await sameInput(a,candidate.file))continue
   a.file=named(candidate.file,a)
   break
  }
 }
}

// Remote media can expire even when an account history record remains.
// Cache only input bytes already fetched by Reuse. IDs are scoped by
// account, project, render and exact input slot. Never store signed links.
const cap=256*1024*1024
let revision=0
function storage(mode,operation){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('TakechainReferenceCopies',1)
  request.onupgradeneeded=()=>{
   request.result.createObjectStore('files')
   request.result.createObjectStore('sizes')
  }
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result
   const tx=db.transaction(['files','sizes'],mode)
   tx.onabort=()=>{db.close();reject(tx.error)}
   const result=operation(tx.objectStore('files'),tx.objectStore('sizes'))
   tx.oncomplete=()=>{db.close();resolve(result?.result)}
  }
 })
}
export async function clearCopies(){
 revision++
 await storage('readwrite',(files,sizes)=>{files.clear();sizes.clear()})
}
// Keep the short-term fallback cache deduplicated even when backup is off.
// The existing v19 database used the binding key as its file key. Read
// those rows unchanged and age them out through the same eviction path.
const fileKey=row=>row.content||row.id
async function contentKey(file){
 if(file.size<=large)return 'file:'+await digest(await file.arrayBuffer())
 const parts=[]
 for(let i=0;i<file.size;i+=large)parts.push(await digest(await file.slice(i,i+large).arrayBuffer()))
 return 'chunks:'+await digest(new TextEncoder().encode(parts.join('')))
}
function storedFile(id){
 return storage('readonly',(files,sizes)=>{
  const meta=sizes.get(id),out={}
  meta.onsuccess=()=>{
   if(!meta.result)return
   const read=files.get(fileKey(meta.result))
   read.onsuccess=()=>{out.result=read.result}
  }
  return out
 })
}
async function retain(id,file,version){
 const content=await contentKey(file)
 if(version!==revision)return
 return storage('readwrite',(files,sizes)=>{
  const index=sizes.getAll()
  index.onsuccess=()=>{
   const rows=index.result.filter(row=>row.id!==id).sort((a,b)=>a.saved-b.saved)
   rows.push({id,content,size:file.size,saved:Date.now()})
   const used=new Map()
   let bytes=0
   for(const row of rows){
    const k=fileKey(row)
    if(!used.has(k))bytes+=row.size
    used.set(k,(used.get(k)||0)+1)
   }
   while(rows.length>1&&(bytes>cap||rows.length>256)){
    const oldest=rows.shift(),k=fileKey(oldest)
    sizes.delete(oldest.id)
    if(used.get(k)===1){used.delete(k);bytes-=oldest.size}
    else used.set(k,used.get(k)-1)
   }
   for(const old of index.result)if(!used.has(fileKey(old)))files.delete(fileKey(old))
   if(used.get(content)===1)files.put(file,content)
   sizes.put(rows.at(-1),id)
  }
 })
}
export function remoteCopies(wallet,signal){
 if(!wallet||!globalThis.indexedDB||!crypto.subtle)return
 const version=revision
 return async({projectId,renderId,kind,slot,read})=>{
  if(!projectId||!renderId||!slot)return read()
  const id=await digest(new TextEncoder().encode(JSON.stringify([wallet.toLowerCase(),projectId,renderId,kind,slot])))
  let cached
  try{cached=await storedFile(id)}catch{}
  signal?.throwIfAborted()
  if(cached instanceof Blob&&cached.size&&version===revision)return cached
  const file=await read()
  signal?.throwIfAborted()
  if(version===revision&&file?.size&&file.size<=cap)try{await retain(id,file,version)}catch{}
  return file
 }
}
