// A private Docker hub and the two existing device databases. A row's _sync
// marker travels only within the local database and shares its transaction.
// Missing local data is never a deletion. Only explicit tombstones can delete.
import {openSavedDB} from './saved-store.js'
import {openLibrary} from './personas.js'
import {encodeEntry,decodeEntry} from './library-codec.js'
const uuid=()=>crypto.randomUUID()
const valid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const chunkSize=384*1024
const category=row=>row._deleted||row.kind||'persona'
const race=()=>Object.assign(Error('Library changed. Checking again…'),{status:409})
function base64(bytes){
 let result=''
 for(let i=0;i<bytes.length;i+=16384)result+=String.fromCharCode(...bytes.subarray(i,i+16384))
 return btoa(result)
}
const binary=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))

function readAll(db,name){
 return new Promise((ok,no)=>{
  const request=db.transaction(name).objectStore(name).getAll()
  request.onsuccess=()=>ok(request.result)
  request.onerror=()=>no(request.error)
 })
}
// Read, compare and write under the same IDB lock. Never keep a transaction
// open while moving files across the network.
function update(db,name,id,fn){
 return new Promise((ok,no)=>{
  const tx=db.transaction(name,'readwrite'),store=tx.objectStore(name)
  let reason,value
  tx.oncomplete=()=>ok(value)
  tx.onabort=()=>no(reason||tx.error||race())
  const req=store.get(id)
  req.onsuccess=()=>{
   try{value=fn(req.result,store)}
   catch(error){reason=error;tx.abort()}
  }
 })
}
function ensureSame(actual,expected){
 if(actual?.revision!==expected?.revision||
    JSON.stringify(actual?._sync)!==JSON.stringify(expected?._sync))throw race()
}
function revise(item,kind,old){
 item.updated=Date.now()
 item.revision=kind==='persona'?uuid():(old?.revision||0)+1
}
// Keep both versions when independently created names or offline edits collide.
function suffix(item,kind,tag){
 if(kind==='persona'){
  item.handle=item.handle.slice(0,23)+'_'+tag
  item.handleKey=item.handle.toLowerCase()
 }else{
  item.name=item.name.slice(0,68)+' ('+tag+')'
  item.nameKey=item.name.normalize('NFC').toLowerCase()
 }
}
function insert(store,item,kind){
 const index=kind==='persona'?store.index('handleKey'):store.index('names')
 const req=index.getKey(kind==='persona'?item.handleKey:[kind,item.nameKey])
 req.onsuccess=()=>{
  if(!req.result||req.result===item.id){store.put(item);return}
  // The lowest UUID owns the unsuffixed name on every paired device,
  // regardless of which device created or imported the entry first.
  if(item.id>req.result){
   suffix(item,kind,item.id.slice(0,8))
   revise(item,kind,item)
   store.put(item)
  }else{
   const prior=store.get(req.result)
   prior.onsuccess=()=>{
    const other=prior.result
    suffix(other,kind,other.id.slice(0,8))
    revise(other,kind,other)
    store.put(other)
    store.put(item)
   }
  }
 }
}
// Devices can independently settle on the same edit or collision suffix.
// Only materialize one bounded piece at a time, and only on a conflict.
async function sameEntry(kind,local,incoming){
 if(!incoming||local._deleted)return false
 const a=await encodeEntry(kind,local),b=await encodeEntry(kind,incoming)
 if(a.size!==b.size)return false
 for(let pos=0;pos<a.size;pos+=chunkSize){
  const [x,y]=await Promise.all([a,b].map(async file=>
   new Uint8Array(await file.slice(pos,pos+chunkSize).arrayBuffer())))
  if(x.some((byte,i)=>byte!==y[i]))return false
 }
 return true
}
async function receive(call,remote){
 if(remote.deleted)return null
 const parts=[]
 for(let index=0;index<remote.chunks;index++){
  const {data}=await call('read',{id:remote.id,version:remote.version,index})
  const bytes=binary(data)
  if(!bytes.length||bytes.length>chunkSize)throw Error('Incomplete library transfer.')
  parts.push(new Blob([bytes]))
 }
 return decodeEntry(remote.kind,remote.id,new Blob(parts))
}
async function reconcile({db,name,hub,local,remote,call,stats}){
 const kind=remote?.kind||category(local),id=remote?.id||local.id
 if(local&&category(local)!==kind)throw Error('Library record type mismatch.')
 const meta=local?._sync?.hub===hub?local._sync:null
 const base=meta?.version??null
 const dirty=!!local&&local.revision!==meta?.rev
 if(!local&&remote?.deleted)return
 // Recover a successful server commit even when the response or tab was lost.
 if(remote&&meta?.pending===remote.version){
  await acknowledge(remote.version,meta.pendingRev)
  return
 }
 if(!remote&&local?._deleted){
  if(meta?.version)throw Error('Sync history is missing on Docker. Check the original data volume.')
  if(!meta?.pending)return
 }
 if(remote&&remote.version!==base){
  const incoming=await receive(call,remote)
  const copyLocal=dirty&&!local._deleted&&!await sameEntry(kind,local,incoming)
  await update(db,name,id,(current,store)=>{
   ensureSame(current,local)
   if(copyLocal){
    const copy={...current,id:uuid()}
    delete copy._sync
    suffix(copy,kind,copy.id.slice(0,8))
    revise(copy,kind)
    store.add(copy)
    stats.copies++
   }
   if(incoming){
    revise(incoming,kind,current)
    incoming._sync={hub,version:remote.version,rev:incoming.revision}
    insert(store,incoming,kind)
   }else store.delete(id)
  })
  stats.received++
  return
 }
 if(!dirty)return
 if(!remote&&base)throw Error('Library history missing. Check the Docker volume before syncing.')
 const deleted=!!local._deleted
 const version=meta?.pendingRev===local.revision?meta.pending:uuid()
 const blob=deleted?null:await encodeEntry(kind,local)
 const chunks=blob?Math.ceil(blob.size/chunkSize):0
 if(chunks>1024)throw Error('This profile is too large to sync.')
 await update(db,name,id,(current,store)=>{
  ensureSame(current,local)
  current._sync={hub,version:base,rev:meta?.rev,pending:version,pendingRev:local.revision}
  store.put(current)
 })
 for(let index=0;index<chunks;index++){
  const bytes=await blob.slice(index*chunkSize,(index+1)*chunkSize).arrayBuffer()
  await call('chunk',{id,version,index,data:base64(new Uint8Array(bytes))})
 }
 await call('commit',{id,kind,version,base,chunks,deleted})
 await acknowledge(version,local.revision)
 stats.sent++
 async function acknowledge(version,rev){
  await update(db,name,id,(current,store)=>{
   if(current?._sync?.pending!==version||current._sync.hub!==hub)throw race()
   if(current._deleted&&current.revision===rev)store.delete(id)
   else{
    current._sync={hub,version,rev}
    store.put(current)
   }
  })
 }
}

export async function syncLibraries(hub,call){
 const snapshot=await call('index',{})
 if(!valid(hub)||hub!==snapshot.hub||!Array.isArray(snapshot.entries))throw Error('Pair this Docker installation again.')
 const remotes=new Map()
 for(const item of snapshot.entries){
  if(!valid(item.id)||!valid(item.version)||!['persona','style','prompt'].includes(item.kind)||
     typeof item.deleted!=='boolean'||!Number.isInteger(item.chunks)||item.chunks>1024||
     (item.deleted?item.chunks!==0:item.chunks<1)||remotes.has(item.id))throw Error('Invalid library index.')
  remotes.set(item.id,item)
 }
 const stats={sent:0,received:0,copies:0,failed:0}
 let firstError
 for(const [name,open] of [['entries',openSavedDB],['people',openLibrary]]){
  const db=await open()
  try{
   const locals=new Map((await readAll(db,name)).map(row=>[row.id,row]))
   const ids=new Set(locals.keys())
   for(const item of remotes.values())if((name==='people')===(item.kind==='persona'))ids.add(item.id)
   for(const id of ids){
    try{await reconcile({db,name,hub,local:locals.get(id),remote:remotes.get(id),call,stats})}
    catch(error){
     if(error.status||error.name==='AbortError'||error instanceof TypeError)throw error
     stats.failed++;firstError??=error
    }
   }
  }finally{db.close()}
 }
 if(firstError)stats.message=String(firstError.message).slice(0,130)
 return stats
}
