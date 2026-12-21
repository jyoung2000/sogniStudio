// The account API returns summaries. Recover the selected or first render from
// the owner's project, its original list entry, and (as a fallback) metadata
// embedded in that render. Keep signed links and raw request data out of drafts.
import {jobKind,mediaKind,renderId as renderID,restricted as blocked,validID} from './history-media.js'
import {readMetadata} from './history-metadata.js'
import {timingParams,restoreMovieSeconds} from './history-seconds.mjs'
import {readStorage,restoreInputs} from './history-inputs.js'

const array=x=>Array.isArray(x)?x:[]
const id=x=>typeof x==='string'&&/^[\w-]{1,150}$/.test(x)
const normal=k=>k.replace(/[_ -]/g,'').toLowerCase()
const string=x=>typeof x==='string'&&x.trim()&&x.length<=100000?x:undefined
function number(x){
 if(typeof x==='string'&&x.trim())x=Number(x)
 return Number.isFinite(x)?x:undefined
}
function object(x){
 if(typeof x==='string'&&x.length<=1000000&&x.trimStart().startsWith('{')){
  try{x=JSON.parse(x)}catch{return}
 }
 if(x&&typeof x==='object'&&!Array.isArray(x))return x
}

// Known envelopes only. Never recurse into arbitrary metadata, prompt text,
// receipts or output artifacts. Earlier records take precedence field by field.
export function sources(...roots){
 const rows=[]
 const visit=(x,depth)=>{
  const o=object(x)
  if(!o||depth>4||rows.length>=80)return
  const row=Object.create(null)
  for(const [k,v] of Object.entries(o))if(v!=null&&v!=='')row[normal(k)]=v
  rows.push(row)
  for(const name of ['params','parameters','settings','request','jobrequest','projectparams',
   'generationparams','generationsettings','generationparameters','recipe','input','inputs','arguments',
   'metadata','prompts','result','projectsettings','requestparams','projectrequest','keyframe','options']){
   if(row[name])visit(row[name],depth+1)
  }
  // Wire-format Sogni settings live in keyFrames[0]. SDK keyframes
  // containing only a frameIndex/image pair are separate input assets.
  const frame=array(row.keyframes)[0]
  if(frame&&frame.frameIndex==null)visit(frame.timeStepSpacing?
   {...frame,sampler:frame.comfySampler||frame.scheduler,scheduler:frame.comfyScheduler||frame.timeStepSpacing}:frame,depth+1)
  if(object(row.prompt)&&typeof row.prompt!=='string')visit(row.prompt,depth+1)
 }
 roots.forEach(x=>visit(x,0))
 return (...names)=>{
  const keys=names.map(normal)
  for(const row of rows)for(const key of keys)if(row[key]!=null)return row[key]
 }
}
function positive(get){
 return string(get('positivePrompt','positive','promptText','textPrompt'))||
  string(get('prompt'))||string(get('originalPrompt','expandedPrompt','userPrompt','caption'))
}

// Worker records can appear in multiple places. Combine only entries for the
// same render, and honor restrictions from any copy before reading its prompt.
function selectRender(records,renderId){
 const jobs=records.flatMap(x=>[...array(x?.completedWorkerJobs??x?.completed_worker_jobs),...array(x?.workerJobs??x?.worker_jobs),...array(x?.jobs)])
 const withheld=new Set(jobs.filter(x=>blocked(x)||blocked(x?.result)).map(renderID))
 const available=jobs.filter(x=>x&&!withheld.has(renderID(x))&&(!x.status||['completed','jobCompleted'].includes(x.status)))
 const selected=renderId===undefined?renderID(available[0]):renderId
 const same=available.filter(x=>renderID(x)===selected)
 const restricted=records.some(x=>blocked(x)||blocked(x?.result))||(!same.length&&withheld.size>0)
 return {same,restricted,batch:new Set(available.map(renderID)).size>1}
}

// This path only inspects the account list. Opening a prompt library should
// never trigger a separate metadata or media request for each result.
export function listedPrompt(record,renderId){
 if(!record||renderId!==undefined&&!validID(renderId))return ''
 const {same,restricted}=selectRender([record],renderId)
 if(restricted)return ''
 return positive(sources(...same))||positive(sources(...same.map(x=>x.parentRequest??x.parent_request),record))||''
}
const scalarKeys={
 width:['imageWidth','outputWidth'],height:['imageHeight','outputHeight'],steps:['stepCount','numInferenceSteps','samplingSteps'],
 guidance:['guidanceScale','cfgScale','cfg'],seed:['randomSeed'],
 startingImageStrength:['guideImageStrength'],shift:[],teacacheThreshold:[],firstFrameStrength:[],lastFrameStrength:[],
 audioIdentityStrength:[],audioStart:[],audioDuration:[],videoStart:[],detailerStrength:[],upscaleResolution:[],
 gptImageOutputCompression:[],gptImageFrameCount:[],gptImageFrameDurationMs:[],bpm:[],creativity:[],promptStrength:[]
}
const textKeys={
 negativePrompt:['negative','negativeText'],stylePrompt:[],sampler:['comfySampler','samplerName'],
 scheduler:['comfyScheduler'],sizePreset:['sizePresetId'],vae:[],outputFormat:[],ratio:['aspectRatio'],
 extendOutput:[],referenceTaskType:[],seedanceTaskType:[],wan3TaskType:[],outpaintPosition:[],
 promptExtendModel:[],referenceVideoCompression:[],gptImageQuality:[],gptImageBackground:[],
 seedreamBackground:[],templateVariant:[],lyrics:[],language:[],keyscale:[],timesignature:[]
}
function settings(get,seed){
 const p=timingParams(get)
 for(const [key,aka] of Object.entries(scalarKeys)){
  const n=number(get(key,...aka))
  if(n!=null)p[key]=n
 }
 if(seed>=0)p.seed=seed
 for(const [key,aka] of Object.entries(textKeys)){
  const value=string(get(key,...aka))
  if(value!=null)p[key]=value
 }
 for(const key of ['targetResolution','timeStepSpacing','sam3Prompt']){
  const value=get(key)
  if(typeof value==='string'||Number.isFinite(value)||key==='sam3Prompt'&&value&&typeof value==='object')p[key]=value
 }
 if(['fast','relaxed'].includes(get('network')))p.network=get('network')
 for(const key of ['generateAudio','smartDuration','trimEndFrame','returnLastFrame','watermark','transparentBackground',
  'promptExtend','promptExpanded','embedPromptMetadata','referenceFidelity','seedreamLayerDecomposition']){
  const b=get(key)
  if(typeof b==='boolean')p[key]=b
 }
 const loras=array(get('loras'))
 if(loras.length&&loras.length<=32&&loras.every(x=>string(x)&&!x.includes('://'))){
  p.loras=loras
  const strengths=array(get('loraStrengths'))
  if(strengths.length===loras.length&&strengths.every(Number.isFinite))p.loraStrengths=strengths
 }
 const control=get('controlNet')||array(get('currentControlNetsJob','currentControlNets'))[0]
 if(string(control?.name)){
  const c=sources(control),cn={name:control.name}
  const mode=c('mode','controlMode')
  if(typeof mode==='string')cn.mode=mode
  else if([0,1,2].includes(mode))cn.mode=['balanced','prompt_priority','cn_priority'][mode]
  for(const name of ['strength','guidanceStart','guidanceEnd']){
   const n=number(c(name,'control'+name))
   if(n!=null)cn[name]=n
  }
  for(const name of ['preprocess','preserveAudio','preserveUnmasked'])if(typeof c(name)==='boolean')cn[name]=c(name)
  p.controlNet=cn
 }
 // Raw worker denoise is the inverse of SDK image influence.
 const denoise=number(get('denoiseStrength','strength'))
 if(p.startingImageStrength==null&&denoise>=0&&denoise<=1&&get('startingImage','hasStartingImage','hasGuideImage','guideImage'))
  p.startingImageStrength=Number((1-denoise).toFixed(8))
 return p
}
async function embedded({client,projectId,job,media,signal,getArchivedResult,localOnly}){
 const jobId=renderID(job)
 if(!validID(jobId))return {}
 const read=async blob=>{
  signal?.throwIfAborted()
  if(blob instanceof Blob&&blob.size)return await readMetadata(blob)
  return {}
 }
 if(getArchivedResult){
  try{
   const result=await read(await getArchivedResult(jobId))
   if(Object.keys(result).length)return result
  }catch{signal?.throwIfAborted()}
 }
 if(localOnly)return {}
 const image=media==='image'
 const mint=()=>image?client.projects.downloadUrl({jobId:projectId,imageId:jobId,type:'complete'}):
  client.projects.mediaDownloadUrl({jobId:projectId,id:jobId,type:'complete'})
 // A stale result link may need a fresh signature. Never use the complete
 // artifact as a reference file, even if no inputs are otherwise available.
 for(const url of [job.resultUrl,mint]){
  if(!url)continue
  try{
   signal?.throwIfAborted()
   const link=typeof url==='function'?await url():url
   return await read(await readStorage(link,media,signal))
  }catch{signal?.throwIfAborted()}
 }
 return {}
}

export async function importProject({client,j,signal,archive,getArchivedResult,withReferences=true,renderId,recoverInput,getSourceResult}){
 if(!id(j?.id))throw Error('Invalid Sogni project ID.')
 if(renderId!==undefined&&!validID(renderId))throw Error('Invalid Sogni render ID.')
 signal?.throwIfAborted()
 const warnings=[]
 let project=j.statusRecord
 if(!project){
  try{project=await client.projects.getStatus(j.id)}
  catch{
   signal?.throwIfAborted()
   if(!j.record)throw Error('Project details are unavailable. Refresh History and try again.')
   warnings.push('Project details are unavailable. Using saved information.')
  }
 }
 signal?.throwIfAborted()
 if([project?.id,project?.projectId,j.record?.id,j.record?.projectId].some(x=>x&&x!==j.id))throw Error('Project ID mismatch.')
 const record=j.record||{}
 const {same,restricted,batch}=selectRender([project,record],renderId)
 const job=same[0]
 if(renderId!==undefined&&(!job||restricted))throw Error('The selected render is unavailable.')
 const roots=[...same,...same.map(x=>x.parentRequest??x.parent_request),project,record]
 const raw=sources(...roots)
 const rawPrompt=positive(sources(...same))||positive(raw)
 let model=project?.model?.id||raw('modelId')||j.model||record.model?.id||string(raw('model'))
 const media=mediaKind(j.media,project?.model?.mediaType,project?.model?.type,raw('mediaType'),record.model?.type)||jobKind(job)
 let extra={}
 // Some complete summaries omit all input flags. Check the matching local
 // result as well, without downloading a second full-size result in that case.
 const timing=timingParams(raw)
 const complete=!!(rawPrompt&&raw('width')&&raw('height')&&raw('steps','stepCount')&&
  (media!=='video'||timing.frames||timing.duration))
 if(!restricted&&job&&['image','video'].includes(media)&&(!complete||withReferences&&getArchivedResult)){
  extra=await embedded({client,projectId:j.id,job,media,signal,getArchivedResult,localOnly:complete||!!job.saved})
 }
 signal?.throwIfAborted()
 const get=sources(...roots,extra)
 const prompt=rawPrompt||positive(sources(extra))||''
 model=string(model)||string(extra.modelId)
 const params=settings(get,number(raw('seedUsed')))
 if(media==='video')restoreMovieSeconds(params,model,extra.movieSeconds)
 if(!prompt)warnings.push('No original prompt was available in the project or its media.')
 if(restricted)warnings.push('Encrypted or withheld media could not be restored.')
 if(renderId===undefined&&batch)warnings.push('Using the first available render from this batch.')
 const inputs=withReferences?await restoreInputs({client,projectId:j.id,renderId:renderID(job),archived:!restricted?archive?.(renderID(job)):undefined,get,model,media,params,signal,restricted,prompt,warnings,recoverInput,getSourceResult}):{refs:[],missing:[]}
 signal?.throwIfAborted()
 const {record:omit,statusRecord:skip,...summary}=j
 return {...summary,model,media,mode:'single',shots:[prompt],params,...inputs,warnings}
}

// Only local metadata. A file can supply reference hints but never authorize
// fetching anything or identify which remote account owns those references.
export async function importFile(file){
 if(!(file instanceof Blob)||!file.size)throw Error('Choose an original image or video file.')
 const notes=await readMetadata(file)
 const get=sources(notes),prompt=positive(get)||'',model=string(notes.modelId)
 const params=settings(get,number(get('seedUsed')))
 if(!prompt&&!model&&!Object.keys(params).length)
  throw Error('No generation settings found. Try the original image or video before it was edited or re-encoded.')
 const media=file.type.startsWith('video/')||/\.(?:mp4|mov|m4v)$/i.test(file.name||'')?'video':'image'
 if(media==='video')restoreMovieSeconds(params,model,notes.movieSeconds)
 const warnings=[]
 if(!prompt)warnings.push('The original prompt was unavailable in this file.')
 const inputs=await restoreInputs({get,model,media,params,restricted:true,prompt,warnings})
 return {model,media,mode:'single',shots:[prompt],params,...inputs,warnings}
}
