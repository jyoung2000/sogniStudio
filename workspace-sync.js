// Keep paired-device copies out of the executable queue. Only the device
// which created a generation publishes its state, inputs, shots and result.
import {sanitizeJob,uuid} from './workspace-codec.cjs'

const chunk=384*1024
const type=t=>/^(image\/(jpeg|png|webp|gif|avif)|audio\/(mpeg|mp4|wav|wave|ogg|flac|webm|aac|opus|amr|x-wav|x-m4a)|video\/(mp4|webm|quicktime)|model\/gltf-binary|application\/(json|octet-stream)|text\/plain)$/.test(t)?t:'application/octet-stream'
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const mirrorId=({owner,uid})=>'linked-'+owner+'-'+uid
const scope=prefix=>IDBKeyRange.bound(prefix,prefix+'\uffff')
const changed=()=>window.dispatchEvent(new Event('workspacechange'))
const stale=()=>Error('Device link changed. Refresh to try again.')
function encode(bytes){
 let raw=''
 for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384))
 return btoa(raw)
}
function decode(data){
 if(typeof data!=='string'||data.length>chunk*4/3)throw Error('Invalid generation file.')
 const raw=atob(data),bytes=new Uint8Array(raw.length)
 for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
 return bytes
}

let database
async function cache(mode,fn){
 if(!database)database=new Promise((resolve,reject)=>{
  const req=indexedDB.open('takechain.workspace',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('copies')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
 })
 const db=await database
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('copies',mode)
  const value=fn(tx.objectStore('copies'))
  tx.oncomplete=()=>resolve(value?.result)
  tx.onabort=()=>reject(tx.error||Error('Check device storage.'))
 })
}
const get=key=>cache('readonly',s=>s.get(key))
const put=(key,value)=>cache('readwrite',s=>s.put(value,key))
const remove=key=>cache('readwrite',s=>s.delete(key))
const keys=prefix=>cache('readonly',s=>s.getAllKeys(scope(prefix)))

// This random owner identity only authenticates edits to the phone's own
// records. It is scoped to this hub and survives unlink and re-pairing.
async function identity(hub){
 const key='owner/'+hub
 const fresh={owner:crypto.randomUUID(),ownerKey:encode(crypto.getRandomValues(new Uint8Array(32)))
  .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'')}
 const found=await cache('readwrite',s=>{
  const req=s.get(key)
  req.onsuccess=()=>{if(!req.result)s.put(fresh,key)}
  return req
 })
 return found||fresh
}

function localFiles(j){
 const files=[],blobs=new Map()
 function add(slot,file,lazy=false){
  if(!(file instanceof Blob||lazy&&typeof file?.slice==='function')||!file.size)return
  if(!Number.isSafeInteger(file.size)||file.size>4*1024**3)return
  files.push({slot,size:file.size,type:type(String(file.type||'').split(';')[0].toLowerCase())})
  blobs.set(slot,file)
 }
 add('output',j.output,j.archiveCopy===true)
 j.files?.forEach((file,i)=>add('shot'+i,file))
 j.refs?.forEach((ref,i)=>add('ref'+i,ref.file))
 j.board?.forEach((ref,i)=>add('board'+i,ref.file))
 return {files,blobs}
}

function validate(item){
 const {owner,uid,files,available,updated}=item
 if(!(owner==='docker'||uuid(owner))||!uuid(uid)||uid!==item.job?.uid||
    !Array.isArray(files)||files.length>512||!Array.isArray(available))throw Error('Invalid workspace record.')
 const slots=new Set()
 for(const f of files){
  if(!/^(output|(shot|board|ref)(0|[1-9]\d{0,3}))$/.test(f.slot)||slots.has(f.slot)||
   !Number.isSafeInteger(f.size)||f.size<1||f.size>4*1024**3||type(f.type)!==f.type)
   throw Error('Invalid generation file details.')
  slots.add(f.slot)
 }
 if(available.some(slot=>!slots.has(slot)))throw Error('Invalid media index.')
 return {owner,uid,job:sanitizeJob(item.job),files,available,updated}
}

export function setupWorkspace({mobile,jobs,onChange,history,backups}){
 let session
 const notify=s=>{if(s===session)onChange([...s.rows.values()])}
 const check=s=>{if(session!==s)throw stale()}
 function key(s,item,f){
  return s.base+'file/'+mirrorId(item)+'/'+f.slot+'/'+f.size+'/'+f.type
 }
 async function restore(hub){
  if(!uuid(hub))throw Error('Invalid device link.')
  if(session?.hub===hub)return
  const s=session={hub,base:'cache/'+hub+'/',rows:new Map(),records:[],reads:new Map(),
   tasks:new Map(),uploads:new Map(),writing:Promise.resolve(),running:false,owner:'docker',forgot:new Set(),failed:0}
  try{
   if(mobile)Object.assign(s,await identity(hub))
   check(s)
   const records=await get(s.base+'index')
   if(records?.length)await present(s,records.map(validate),true)
   else notify(s)
  }catch(error){
   if(session===s)session=undefined
   throw error
  }
 }
 async function unlink(){
  const old=session
  clearTimeout(old?.refresh)
  session=undefined
  onChange([])
  if(old)await remove(scope(old.base))
 }
 async function forget(uid){
  const s=session
  if(!mobile||!s||!uuid(uid))return
  // Missing jobs (failed loads, an incomplete startup or a cleared queue)
  // never infer deletions. Only explicit removals publish a tombstone.
  s.forgot.add(uid)
  await put(s.base+'forget/'+uid,Date.now())
  if(s===session)changed()
 }

 // Use a complete index before pruning anything. Keep unchanged rows and
 // their media objects alive so polling doesn't interrupt playback.
 async function present(s,records,reload=false){
  check(s)
  if(!reload&&same(s.records,records))return 0
  const rows=new Map(),previous=new Map(s.records.map(r=>[mirrorId(r),r]))
  const live=new Set()
  let received=0
  for(const item of records){
   const id=mirrorId(item),prior=s.rows.get(id)
   const row=prior&&same(previous.get(id),item)?prior:{
    ...item.job,uid:id,linked:{owner:item.owner,uid:item.uid,files:item.files,available:item.available},
    output:null,files:[]
   }
   if(row!==prior)received++
   rows.set(id,row)
   for(const f of item.files){
    if(!item.available.includes(f.slot))continue
    const name=key(s,item,f)
    live.add(name)
    if(row===prior||f.slot!=='output'&&!f.slot.startsWith('shot'))continue
    const output=f.slot==='output',index=Number(f.slot.slice(4))
    const retained=prior?.linked.files.some(old=>key(s,item,old)===name)
    const blob=(retained&&(output?prior.output:prior.files[index]))||await get(name)
    if(blob?.size===f.size){
     if(output)row.output=blob
     else row.files[index]=blob
    }
   }
  }
  check(s)
  if(!reload)await put(s.base+'index',records)
  check(s)
  s.rows=rows;s.records=records
  notify(s)
  if(!reload){
   const obsolete=(await keys(s.base+'file/')).filter(k=>!live.has(k.split('#')[0]))
   check(s)
   if(obsolete.length)await cache('readwrite',store=>{for(const k of obsolete)store.delete(k)})
  }
  return received
 }

 async function download(s,item,f){
  const name=key(s,item,f)
  const current=()=>{
   check(s)
   const row=s.rows.get(mirrorId(item))
   if(!row?.linked.available.includes(f.slot)||!row.linked.files.some(x=>key(s,item,x)===name))throw stale()
   return row
  }
  const cached=await get(name)
  current()
  if(cached?.size===f.size)return cached
  const parts=[]
  for(let offset=0;offset<f.size;offset+=chunk){
   const k=name+'#'+offset
   let part=await get(k)
   const length=Math.min(chunk,f.size-offset)
   if(part?.size!==length){
    current()
    if(!s.call)throw Error('Connect to Docker to retrieve this file.')
    const {data}=await s.call('workspace-read',{owner:item.owner,uid:item.uid,slot:f.slot,offset})
    const bytes=decode(data)
    if(bytes.length!==length)throw Error('Incomplete generation file.')
    current()
    await put(k,new Blob([bytes]))
    part=await get(k)
   }
   if(part?.size!==length)throw Error('Could not cache a generation file.')
   parts.push(part)
  }
  const blob=new Blob(parts,{type:f.type})
  current()
  await cache('readwrite',store=>{
   store.put(blob,name)
   store.delete(scope(name+'#'))
  })
  current()
  return blob
 }
 async function read(job,slot){
  const s=session,item=job.linked
  if(!s||!item)throw stale()
  const row=s.rows.get(mirrorId(item))
  const f=row?.linked.files.find(x=>x.slot===slot)
  if(!f||!row.linked.available.includes(slot))throw Error('This file has not finished syncing.')
  const name=key(s,item,f)
  if(!s.reads.has(name)){
   const promise=download(s,item,f).then(blob=>{
    const target=s.rows.get(mirrorId(item))
    if(!target||s!==session)throw stale()
    if(slot==='output'&&!target.output){target.output=blob;notify(s)}
    else if(slot.startsWith('shot')&&!target.files[Number(slot.slice(4))]){
     target.files[Number(slot.slice(4))]=blob;notify(s)
    }
    return blob
   }).finally(()=>s.reads.delete(name))
   s.reads.set(name,promise)
  }
  return s.reads.get(name)
 }
 function upload(s,id,uid,f,blob){
  // The automatic mirror may already be sending a large reference when
  // Run is pressed. Share that exact acknowledgement with the handoff.
  if(!s.uploads.has(id)){
   const run=sendFile(s,uid,f,blob).finally(()=>s.uploads.delete(id))
   s.uploads.set(id,run)
  }
  return s.uploads.get(id)
 }
 async function sendFile(s,uid,f,blob){
  let offset=0,resets=0
  while(offset<f.size){
   check(s)
   const bytes=new Uint8Array(await blob.slice(offset,offset+chunk).arrayBuffer())
   if(bytes.length!==Math.min(chunk,f.size-offset))throw Error('Incomplete local generation file.')
   check(s)
   if(s.forgot.has(uid))throw stale()
   const {offset:next}=await s.call('workspace-upload',{owner:s.owner,ownerKey:s.ownerKey,uid,
    slot:f.slot,offset,size:f.size,data:encode(bytes)})
   if(!Number.isSafeInteger(next)||next<0||next>f.size||next<=offset&&++resets>3)
    throw Error('Unexpected generation upload position.')
   offset=next
  }
 }

 // Large video transfers are deliberately separate from the metadata pass.
 // Only one automatic stream uses the bridge at a time. An explicit read can
 // still begin immediately, and the next poll can publish queue progress.
 async function transfer(s){
  if(s.running)return
  s.running=true
  try{
   while(s.tasks.size&&s===session){
    const [id,run]=s.tasks.entries().next().value
    try{await run()}catch{if(s===session)s.failed++}
    s.tasks.delete(id)
   }
  }finally{
   s.running=false
   if(s===session&&!s.failed)changed()
  }
 }

 // Serialize metadata writes across a user handoff and a scheduled sync.
 // A failed write releases the next operation without losing the first error.
 function serial(s,fn){
  const next=s.writing.then(()=>{check(s);return fn()})
  s.writing=next.catch(()=>{})
  return next
 }
 async function index(s,request){
  const records=[],seen=new Set()
  let offset=0
  do{
   const page=await request('workspace-index',{offset})
   check(s)
   if(page.hub!==s.hub||!Array.isArray(page.items)||page.more&&!page.items.length)
    throw Error('Check the linked Docker workspace.')
   for(const raw of page.items){
    const item=validate(raw),id=mirrorId(item)
    if(seen.has(id))throw Object.assign(Error('Workspace changed.'),{status:409})
    records.push(item);seen.add(id)
   }
   offset+=page.items.length
   if(!page.more)break
  }while(true)
  return records
 }
 async function exchange(s,request,stats){
  const records=await index(s,request)
  s.call=request
  const own=new Map(records.filter(r=>r.owner===s.owner).map(r=>[r.uid,r]))
  const adopted=new Set(records.filter(r=>r.owner==='docker').map(r=>r.uid))
  const local=new Map(jobs.filter(j=>!j.linked).map(j=>[j.uid,j]))
  if(mobile&&backups){
   try{
    for(const j of await backups())if(j.archiveCopy&&!local.has(j.uid))local.set(j.uid,j)
   }catch{stats.failed++}
  }
  // A saved Sogni result can be backed up independently on several devices.
  // Its hash-derived ID denotes the same media, unlike a normal render UUID.
  const foreign=[],archives=new Map()
  for(const item of records){
   if(item.owner===s.owner)continue
   if(!item.job.archiveCopy){foreign.push(item);continue}
   if(local.has(item.uid)||!mobile&&own.has(item.uid))continue
   const prior=archives.get(item.uid)
   if(!prior||!prior.available.includes('output')&&item.available.includes('output'))
    archives.set(item.uid,item)
  }
  stats.received=await present(s,foreign.concat([...archives.values()]))
  const tasks=new Map()
  for(const row of s.rows.values()){
   for(const f of row.linked.files){
    if(!row.linked.available.includes(f.slot))continue
    if(f.slot==='output'&&!row.output||f.slot.startsWith('shot')&&!row.files[Number(f.slot.slice(4))])
     tasks.set(key(s,row.linked,f),()=>read(row,f.slot))
   }
  }
  if(mobile){
   const prefix=s.base+'forget/'
   for(const k of await keys(prefix)){
    const uid=k.slice(prefix.length),old=own.get(uid)
    check(s)
    if(old)await request('workspace-put',{ownerKey:s.ownerKey,item:{owner:s.owner,uid,deleted:true,updated:Math.max(Date.now(),old.updated+1)}})
    await remove(k)
    stats.sent++
   }
   for(const j of local.values()){
    if(j.handoff||!uuid(j.uid)||s.forgot.has(j.uid)||adopted.has(j.uid)&&!j.archiveCopy)continue
    check(s)
    let job
    try{job=sanitizeJob({...j,completed:j.completed??0})}catch{stats.failed++;continue}
    try{
     const old=own.get(j.uid),{files,blobs}=localFiles(j)
     if(!old||!same(old.job,job)||!same(old.files,files)){
      const item={owner:s.owner,uid:j.uid,job,files,updated:Math.max(Date.now(),(old?.updated||0)+1)}
      await request('workspace-put',{item,ownerKey:s.ownerKey})
      stats.sent++
     }
     for(const f of files){
      const id=key(s,{owner:s.owner,uid:j.uid},f)
      if(old?.available.includes(f.slot)&&old.files.some(prev=>key(s,old,prev)===id))continue
      tasks.set(id,()=>upload(s,id,j.uid,f,blobs.get(f.slot)))
     }
    }catch(e){
     if(e.status!==400&&e.status!==413)throw e
     stats.failed++
    }
   }
  }
  check(s)
  s.tasks=tasks
  stats.pending=tasks.size
  if(tasks.size)void transfer(s)
  clearTimeout(s.refresh)
  if(records.some(item=>['Generating','Exporting','Saving'].includes(item.job.state)))
   s.refresh=setTimeout(()=>{if(s===session)changed()},5000)
  window.dispatchEvent(new Event('workspaceupdated'))
 }

 async function sync(hub,request){
  const s=session,stats={sent:0,received:0,failed:0,pending:0}
  if(!s||hub!==s.hub)return stats
  const call=async(method,data)=>{
   check(s)
   const result=await request(method,data)
   check(s)
   return result
  }
  stats.failed=s.failed;s.failed=0
  try{await serial(s,()=>exchange(s,call,stats))}
  catch(e){
   // Existing 0.37 links can still sync presets and the asset library.
   if(e.status===404){s.call=null;return {...stats,unsupported:true}}
   throw e
  }
  if(history)await history(hub,call)
  return stats
 }
 function active(){return !!session?.call}
 function linked(){
  if(!active()||!mobile)throw Error('Connect to the paired Docker server first.')
  return session
 }
 function request(method,body){
  const s=linked()
  if(body.owner!==s.owner||body.ownerKey!==s.ownerKey||body.hub&&body.hub!==s.hub)throw stale()
  return s.call(method,{...body,hub:s.hub})
 }
 async function status(uids,requestId){
  const {owner,ownerKey}=linked()
  return request('workspace-check',{owner,ownerKey,uids,requestId})
 }
 async function prepare(work){
  const s=linked()
  if(!Array.isArray(work)||!work.length||work.length>100||new Set(work.map(j=>j.uid)).size!==work.length)
   throw Error('Select 1–100 distinct local jobs.')
  return serial(s,async()=>{
   const {owner,ownerKey}=s
   const records=await index(s,s.call)
   const own=new Map(records.filter(item=>item.owner===owner).map(item=>[item.uid,item]))
   const adopted=new Set(records.filter(item=>item.owner==='docker').map(item=>item.uid))
   const plan=work.map(j=>{
    if(!jobs.includes(j)||j.linked||j.handoff||j.archiveCopy||s.forgot.has(j.uid)||adopted.has(j.uid)||
       j.state!=='Waiting'||j.completed||j.output||j.files?.length||j.projectId||j.projectIds?.length||
       j.pendingSubmission||j.approval||j.remote||!['sequence','single'].includes(j.mode))
     throw Error('Only new waiting jobs can start on Docker. Check this queue before continuing.')
    const job=sanitizeJob(j),old=own.get(j.uid),{files,blobs}=localFiles(j)
    if(!same(job.shots,j.shots)||!same(job.params,j.params)||job.identity!==j.identity||job.singlePrompt!==j.singlePrompt||
       job.personaText!==j.personaText)throw Error('Remove private links and credentials before sending this job to Docker.')
    if(files.length!==job.refs.length+job.board.length)
     throw Error('A reference is missing or too large. Reattach it before running on Docker.')
    return {j,old,files,blobs,job}
   })
   for(const {j,old,job,files,blobs} of plan){
    const uid=j.uid,item={owner,uid,job,files,updated:Math.max(Date.now(),(old?.updated||0)+1)}
    const result=await s.call('workspace-put',{item,ownerKey})
    if(!result.ok)throw Error('Docker did not confirm this queue entry.')
    for(const f of files){
     const id=key(s,item,f)
     s.tasks.delete(id)
     if(old?.available.includes(f.slot)&&old.files.some(prev=>key(s,old,prev)===id))continue
     await upload(s,id,uid,f,blobs.get(f.slot))
    }
   }
   check(s)
   if(plan.some(({j,job})=>s.forgot.has(j.uid)||!jobs.includes(j)||j.handoff||!same(sanitizeJob(j),job)))
    throw Error('Queue changed while preparing Docker. Review your jobs and try again.')
   return {owner,ownerKey,uids:plan.map(item=>item.j.uid)}
  })
 }
 return {restore,sync,unlink,read,changed,forget,prepare,active,hub:()=>session?.hub,request,check:status}
}
