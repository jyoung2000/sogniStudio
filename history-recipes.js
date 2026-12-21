import {validID,renderId,restricted,jobKind} from './history-media.js'
import {workflowText} from './history-draft.js'

export async function snapshots(wallet,signal){
 if(!validID(wallet)||!crypto.subtle)return []
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('inputs/v1/'+wallet.toLowerCase()))
 const scope=[...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('')
 const records=[]
 for(let offset=0;;){
  signal.throwIfAborted()
  const response=await fetch('/archive-recipes/'+scope+'/'+offset,{
   headers:{'x-takechain':'1'},signal,credentials:'omit',cache:'no-store',redirect:'error'})
  if(!response.ok)throw Error('Private settings unavailable.')
  const {records:page,next}=await response.json()
  if(!Array.isArray(page))throw Error('Invalid settings archive.')
  records.push(...page)
  if(!Number.isSafeInteger(next)||next<=offset||!page.length)break
  offset=next
 }
 return records
}
export function recipeRows(records,projectRecord){
 const groups=new Map(),rows=[]
 for(const r of records){
  if(!validID(r?.id)||!validID(r.renderId)||restricted(r))continue
  const time=Number(r.finishedAt)||0,finished=time<1e11?time*1000:time
  if(r.workflow){
   const artifacts=Array.isArray(r.artifacts)?r.artifacts:[]
   rows.push({uid:'workflow-'+r.id,id:r.id,origin:'workflow',model:r.plan?.input?.title||'Cloud workflow',
    state:'Saved',shots:[workflowText(r.plan)||r.id],finished,refs:[],params:r.plan,mode:'workflow',
    media:artifacts.map(jobKind).find(Boolean),artifacts,backed:true})
   continue
  }
  if(!groups.has(r.id))groups.set(r.id,{id:r.id,mediaType:r.mediaType,modelId:r.modelId,finishedAt:finished,jobs:[]})
  const group=groups.get(r.id)
  group.finishedAt=Math.max(group.finishedAt,finished)
  group.jobs.push({id:r.renderId,status:'jobCompleted',parameters:r.parameters||{},saved:true})
 }
 for(const group of groups.values()){
  const item=projectRecord(group)
  item.backed=true
  rows.push(item)
 }
 return rows
}
// Preserve per-render settings when a less detailed live page arrives later.
// Never borrow a sibling's seed or prompt and never clear a restriction.
export function reconcile(a,b){
 if(!a||!a.backed&&!b.backed)return b
 const saved=b.backed?b:a,live=b.backed?a:b
 if(live.mode==='workflow'){
  return {...live,backed:true,params:live.params||saved.params,
   artifacts:live.artifacts?.length?live.artifacts:saved.artifacts,media:live.media||saved.media}
 }
 const prior=new Map((saved.record.jobs||[]).map(x=>[renderId(x),x]))
 const jobs=(live.record.jobs||[]).map(job=>{
  const id=renderId(job),snapshot=prior.get(id)
  prior.delete(id)
  if(!snapshot||restricted(job)||restricted(job.result))return job
  return {...job,saved:true,recipe:snapshot.recipe||snapshot.parameters}
 })
 jobs.push(...prior.values())
 return {...live,record:{...live.record,jobs},media:live.media||saved.media,
  model:live.model||saved.model,finished:live.finished||saved.finished,backed:true}
}
