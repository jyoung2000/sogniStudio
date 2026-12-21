// The native worker and Docker both use this read-only, same-origin API.
// Only opaque, account-scoped keys travel in the paths. Never send the API
// key, signed URL or wallet identifier in a request to local storage.
import {asFile} from './history-inputs.js'
import {restricted} from './history-media.js'

const valid=x=>typeof x==='string'&&/^[\w-]{1,160}$/.test(x)
const token=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x)
const allowed=new Set(['image','video','audio'])
async function hash(s){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))
 return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('')
}
function options(signal){
 return {signal,cache:'no-store',redirect:'error',credentials:'omit',headers:{'x-takechain':'1'}}
}
async function list(wallet,group,signal){
 if(!valid(wallet)||!crypto.subtle)return []
 try{
  const path=group?'/archive-inputs/':'/archive-projects/'
  const key=await hash('inputs/v1/'+wallet.toLowerCase()+group)
  const response=await fetch(path+key,options(signal))
  if(!response.ok){await response.body?.cancel();return []}
  const data=await response.json(),rows=group?data?.items:data?.projects
  if(Array.isArray(rows))return rows
 }catch{signal?.throwIfAborted()}
 return []
}
export async function referenceProjects(wallet,signal){
 const rows=await list(wallet,'',signal),projects=[]
 for(const row of rows){
  if(!valid(row?.id)||!Array.isArray(row.renderIds)||restricted(row))continue
  const renderIds=row.renderIds.filter(valid)
  if(!renderIds.length)continue
  const entry={id:row.id,renderIds,renderCount:renderIds.length,modelId:typeof row.modelId==='string'&&/^[\w.-]{1,160}$/.test(row.modelId)?row.modelId:undefined,
   mediaType:allowed.has(row.mediaType)?row.mediaType:undefined,finishedAt:Number(row.finishedAt)||0}
  for(const key of ['duration','frames','fps'])if(Number.isFinite(row[key])&&row[key]>0)entry[key]=row[key]
  projects.push(entry)
 }
 return projects
}
export async function privateInputs(wallet,type,id,signal){
 if(!valid(id)||!['project','workflow'].includes(type))return
 const rows=await list(wallet,'/'+type+'/'+id,signal)
 const sets=new Map()
 for(const r of rows){
  if(!valid(r?.renderId)||!token(r.source)||!allowed.has(r.kind)||typeof r.slot!=='string'||
     !/^([\w.-]+(?::\d+)?|template:[\w .-]{1,100})$/.test(r.slot)||r.slot.length>180||restricted(r))continue
  if(!sets.has(r.renderId))sets.set(r.renderId,new Map())
  const group=sets.get(r.renderId)
  // Ambiguous bindings are unusable, even if filenames happen to match.
  if(!group.has(r.slot))group.set(r.slot,r)
  else if(group.get(r.slot)?.source!==r.source)group.set(r.slot,null)
 }
 if(!sets.size)return
 return renderId=>{
  const slots=sets.get(renderId|| (sets.size===1?[...sets.keys()][0]:undefined))
  if(!slots)return
  return {
   slots,
   async read(kind,slot){
    const entry=slots.get(slot)
    if(entry?.kind!==kind)return
    signal?.throwIfAborted()
    try{
     const response=await fetch('/archive-input/'+entry.source,options(signal))
     const size=Number(response.headers.get('content-length'))
     if(response.status!==200||!Number.isSafeInteger(size)||size<=0||size>(kind==='video'?512:32)*1024**2){
      await response.body?.cancel()
      return
     }
     const blob=await response.blob()
     if(blob.size!==size)return
     return await asFile(blob,kind,slot.replace(/:/g,'-'),true)
    }catch{signal?.throwIfAborted()}
   }
  }
 }
}
// Hosted URLs are replaced only after the user confirms a new submission.
// A file in a particular template input must never migrate to another field.
export async function attachHosted(item,archive){
 const saved=archive?.('workflow'),plan=item.params
 if(!saved||!plan)return item
 const refs=[...item.refs||[]]
 for(const [slot,row] of saved.slots){
  if(!row)continue
  const {kind}=row
  let container,key,cloudSlot
  if(/^media:\d+$/.test(slot)){
   container=plan.mediaReferences?.[Number(slot.slice(6))]
   if(!container||container.kind!==kind||restricted(container))continue
   key='url'
  }else if(slot.startsWith('template:')&&plan.workflowId&&plan.inputs){
   container=plan.inputs
   key=cloudSlot=slot.slice(9)
   if(!Object.hasOwn(container,key))continue
  }else continue
  const url=container[key]
  if(typeof url!=='string'||!/^https:\/\//i.test(url))continue
  const original=refs.find(r=>r.cloudUrl===url&&r.kind===kind&&r.cloudSlot===cloudSlot)
  if(original?.file?.size)continue
  const file=await saved.read(kind,slot)
  if(!file)continue
  const ref={kind,name:file.name,mimeType:file.type,file,role:cloudSlot||'Reference',cloudSlot,cloudUrl:url,cloudLinkedAt:0}
  if(original)Object.assign(original,ref)
  else refs.push(ref)
 }
 return {...item,refs}
}
