// Keep original instructions editable even if the first step is a file
// lookup or the provider returned a template invocation.
export function workflowTarget(plan){
 const steps=Array.isArray(plan?.input?.steps)?plan.input.steps:[]
 const possible=steps.filter(s=>s?.arguments&&typeof s.arguments==='object'&&!Array.isArray(s.arguments))
 const promptKey=args=>['prompt','positivePrompt','instructions','description','text'].find(key=>typeof args?.[key]==='string')
 const step=possible.find(s=>promptKey(s.arguments))
 const args=step?.arguments||(promptKey(plan?.inputs)?plan.inputs:possible[0]?.arguments)
 return {args,step:step||possible[0],key:promptKey(args)||'prompt'}
}
export function workflowText(plan){
 const {args,key}=workflowTarget(plan)
 return args?.[key]||''
}
export function workflowPlan(x){
 const base=[x.input,x.plan,x.request?.input,x.input?.plan,x.definition].find(p=>Array.isArray(p?.steps)&&p.steps.length)
 const mediaReferences=x.mediaReferences||x.media_references||x.request?.mediaReferences||x.request?.media_references||x.input?.mediaReferences||x.input?.media_references
 if(base)return {input:base,mediaReferences}
 const workflowId=x.templateId||x.template?.id||x.request?.workflowId||x.input?.workflowId
 const inputs=x.inputs||x.request?.inputs||x.input?.inputs
 if(workflowId&&inputs&&typeof inputs==='object')return {workflowId,inputs,mediaReferences}
}
// Keep the account list in memory only. The SDK's listRecent summary
// discards prompt, seed and reference information supplied by some clients.
export async function recentRecords(address,api,key,signal){
 if(!address)throw Error('Missing account address.')
 const query=new URLSearchParams({role:'artist',address,state:'completed',mediaOnly:'true',limit:100})
 // Match listRecent's one-minute allowance for clock skew and transit.
 // Retry just once on an invalid range, never for auth failures or 429.
 const day=86400000
 let response,shortened=false
 for(const range of [7*day-60000,6*day]){
  signal?.throwIfAborted()
  query.set('since',String(Date.now()-range))
  response=await fetch(api+'jobs/list?'+query,{headers:{'api-key':key},cache:'no-store',redirect:'error',signal})
  if(response.ok)break
  if(!shortened&&[400,422].includes(response.status)){
   shortened=true
   await response.body?.cancel()
   continue
  }
  throw Object.assign(Error('Sogni projects unavailable.'),{status:response.status})
 }
 const {data}=await response.json()
 if(!Array.isArray(data?.jobs))throw Error('Invalid job list.')
 const projects=new Map()
 for(const raw of data.jobs){
  const p=raw?.parentRequest||raw?.parent_request
  const job={...raw,parentRequest:p,status:raw?.status||'jobCompleted'}
  if(typeof p?.id!=='string'||!/^[\w-]{1,150}$/.test(p.id))continue
  if(!projects.has(p.id))projects.set(p.id,{...p,mediaType:p.mediaType||p.media_type,modelId:p.model?.id||p.modelId||p.model_id,modelName:p.model?.name||p.modelName,jobs:[]})
  const record=projects.get(p.id)
  record.jobs.push(job)
  record.finishedAt=Math.max(Number(record.finishedAt)||0,Number(job.endTime||job.end_time)||0)
 }
 return {recent:[...projects.values()],shortened}
}
export async function readOriginal(job,i,mobile,signal){
 signal.throwIfAborted()
 const ref=job.refs[i]
 let file=ref.file
 if(!mobile&&!(file instanceof Blob)&&/^[a-f0-9-]{36}$/.test(job.uid)){
  try{
   const response=await fetch('/input/'+job.uid+'/'+i,{headers:{'x-takechain':'1'},signal,cache:'no-store',redirect:'error'})
   if(response.ok)file=await response.blob()
  }catch{signal.throwIfAborted()}
 }
 if(!(file instanceof Blob)||!file.size)return null
 const type=file.type&&file.type!=='application/octet-stream'?file.type:ref.mimeType||({image:'image/png',video:'video/mp4',audio:'audio/wav'})[ref.kind]
 return file instanceof File?file:new File([file],ref.name||ref.tag,{type})
}
export async function originalFiles(job,mobile,signal,check){
 const refs=[]
 for(const [i,ref] of (job.refs||[]).entries()){
  let file=await readOriginal(job,i,mobile,signal)
  if(file&&check){
   try{if(!await check(ref,file))file=null}catch{file=null}
  }
  refs.push({...ref,file})
 }
 return {...job,refs}
}
export function splitReferences(item,library){
 const people=[],assets=[],warnings=[...(item.warnings||[])],missing=[...item.missing||[]]
 for(const p of item.personas||[]){
  const tag='@'+p.handle
  const refs=(item.refs||[]).filter(a=>a.persona===tag)
  const found=refs.filter(a=>a.file)
  const voice=found.find(a=>a.kind==='audio')
  if(found.some(a=>a.kind==='image')){
   people.push({...p,skip:[],photos:found.filter(a=>a.kind==='image'&&!a.sheet).map(a=>a.file),
    sheet:found.find(a=>a.sheet)?.file,voice:voice?.file,voiceSeconds:voice?.seconds})
   for(const a of refs)if(!a.file)warnings.push('Reattach '+tag+' to replace missing '+a.tag+' '+(a.name||a.kind)+'.')
  }else{
   const profile=library.find(a=>a.id===p.id&&a.handle===p.handle)
   if(profile&&!refs.some(a=>a.inputKey)){
    people.push({...profile,skip:p.skip,mute:p.mute})
    warnings.push(tag+' uses the current library copy. Check the selected photos.')
   }else warnings.push('Reattach '+tag+' from Personas. Its original photos are unavailable.')
  }
 }
 for(const a of item.refs||[]){
  if(a.persona)continue
  if(!a.file){missing.push(a);continue}
  assets.push({...a,role:a.role||({image:'Character A',video:'Motion',audio:'Audio'})[a.kind]})
 }
 return {people,assets,warnings,missing}
}
