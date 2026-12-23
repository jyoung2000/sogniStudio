import {mediaKind,renderIndex} from './history-media.js'
// Keep credentials out of queue backups, drafts and the Docker data volume.
async function transaction(dbName,storeName,write,operation){
 const db=await new Promise((resolve,reject)=>{
  const request=indexedDB.open(dbName,1)
  request.onupgradeneeded=()=>request.result.createObjectStore(storeName)
  request.onsuccess=()=>resolve(request.result)
  request.onerror=()=>reject(request.error)
 })
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction(storeName,write?'readwrite':'readonly')
   const request=operation(tx.objectStore(storeName))
   tx.oncomplete=()=>resolve(request.result)
   tx.onabort=()=>reject(tx.error)
  })
 }finally{db.close()}
}
const credentials=(write,operation)=>transaction('TakechainPrivate','keys',write,operation)
export function keyStore(slot='sogni'){
 // Never fall back to web storage in an Android installation.
 const native=window.Takechain
 if(native){
  if(slot!=='sogni'||!native.saveApiKey||!native.loadApiKey||!native.forgetApiKey)return null
  return {
   load:()=>native.loadApiKey(),
   save:value=>native.saveApiKey(value),
   forget:()=>native.forgetApiKey()
  }
 }
 if(!window.isSecureContext||!crypto.subtle||!window.indexedDB)return null
 return {
  async load(){
   const saved=await credentials(false,s=>s.get(slot))
   if(!saved)return ''
   const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv},saved.key,saved.ciphertext)
   try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
   finally{new Uint8Array(bytes).fill(0)}
  },
  async save(value){
   // A new non-extractable key and IV for every write. One atomic IDB record.
   const key=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
   const iv=crypto.getRandomValues(new Uint8Array(12))
   const bytes=new TextEncoder().encode(value)
   try{
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,bytes)
    await credentials(true,s=>s.put({key,iv,ciphertext},slot))
    return true
   }finally{bytes.fill(0)}
  },
  async forget(){
   await credentials(true,s=>s.delete(slot))
   return true
  }
 }
}

// Only store a small project index. No API key, prompts, workflow inputs,
// asset URLs or media. Look up an index only after Sogni identifies the account.
export async function projectIndex(wallet){
 if(typeof wallet!=='string'||!wallet.trim())throw Error('Missing account identity')
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(wallet.trim().toLowerCase()))
 const scope=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('')
 const history=(write,operation)=>transaction('TakechainHistory','projects',write,operation)
 return {
  scope,
  list:()=>history(false,s=>s.getAll(IDBKeyRange.bound([scope],[scope,[]]))),
  // Pairing transfers index entries only. Keep richer rows from local lookups.
  importMissing:rows=>history(true,s=>{
   for(const row of rows){
    const key=[scope,row.id]
    const existing=s.get(key)
    existing.onsuccess=()=>{if(!existing.result)s.put(row,key)}
   }
   return s.count()
  }),
  remember:rows=>history(true,s=>{
   for(const row of rows){
    const {id,modelId,modelName,finishedAt,appSource,jobs}=row
    const mediaType=mediaKind(row.mediaType)
    const renderIds=renderIndex(row)
    if(typeof id==='string'&&id)s.put({id,modelId,modelName,finishedAt,appSource,renderCount:jobs?.length||1,mediaType,renderIds},[scope,id])
   }
   return s.count()
  })
 }
}

// Keep the latest Screenwriter result and one in-flight Docker receipt per
// profile. Store only text and timings, never the request, key or media.
export function writerStore(scope){
 const access=(write,fn)=>transaction('TakechainWriter','results',write,fn)
 return {
  get:name=>access(false,s=>s.get([scope,name])),
  set:(name,data)=>access(true,s=>s.put(data,[scope,name])),
  remove:name=>access(true,s=>s.delete([scope,name]))
 }
}
