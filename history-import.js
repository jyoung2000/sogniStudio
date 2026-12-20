// The account API returns summaries. Recover the first available render from
// the owner's project, its original list entry, and (as a fallback) metadata
// embedded in that render. Keep signed links and raw request data out of drafts.
import {jobKind,mediaKind} from './history-media.js'
import {readMetadata} from './history-metadata.js'
import {readStorage,restoreInputs} from './history-inputs.js'

const array=x=>Array.isArray(x)?x:[]
const id=x=>typeof x==='string'&&/^[\w-]{1,150}$/.test(x)
const renderID=x=>x?.imgID||x?.id
const blocked=x=>x?.sensitiveContentWithheld||x?.urlUnavailable==='sensitiveContent'||
 (x?.triggeredNSFWFilter===true&&x?.nsfwDetected!==true)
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
function sources(...roots){
 const rows=[]
 const visit=(x,depth)=>{
  const o=object(x)
  if(!o||depth>4||rows.length>=80)return
  const row=Object.create(null)
  for(const [k,v] of Object.entries(o))if(v!=null&&v!=='')row[normal(k)]=v
  rows.push(row)
  for(const name of ['params','parameters','settings','request','jobrequest','projectparams',
   'generationparams','generationsettings','recipe','input','inputs','arguments','metadata','prompts','result']){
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
const scalarKeys={
 width:['imageWidth','outputWidth'],height:['imageHeight','outputHeight'],steps:['stepCount','numInferenceSteps','samplingSteps'],
 guidance:['guidanceScale','cfgScale','cfg'],seed:['randomSeed'],frames:['frameCount','numFrames'],
 fps:['frameRate'],duration:['durationSeconds','videoDuration','seconds'],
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
 const p={}
 for(const [key,aka] of Object.entries(scalarKeys)){
  const n=number(get(key,...aka))
  if(n!=null)p[key]=n
 }
 if(seed>=0)p.seed=seed
 for(const [key,aka] of Object.entries(textKeys)){
  const value=string(get(key,...aka))
  if(value!=null)p[key]=value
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
async function embedded({client,projectId,job,media,signal,getArchivedResult}){
 const jobId=renderID(job)
 if(!id(jobId))return {}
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

export async function importProject({client,j,signal,getArchivedResult,withReferences=true}){
 if(!id(j.id))throw Error('Invalid Sogni project ID.')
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
 if(project?.id&&project.id!==j.id||j.record?.id&&j.record.id!==j.id)throw Error('Project ID mismatch.')
 const record=j.record||{}
 const jobs=[...array(project?.completedWorkerJobs),...array(project?.workerJobs),...array(record.jobs)]
 const withheld=new Set(jobs.filter(blocked).map(renderID))
 const available=jobs.filter(x=>x&&!withheld.has(renderID(x))&&(!x.status||['completed','jobCompleted'].includes(x.status)))
 const job=available[0],same=available.filter(x=>renderID(x)===renderID(job))
 const roots=[...same,project,...same.map(x=>x.parentRequest),record]
 const raw=sources(...roots)
 let model=project?.model?.id||raw('modelId')||j.model||record.model?.id||string(raw('model'))
 const media=mediaKind(j.media,project?.model?.mediaType,project?.model?.type,raw('mediaType'),record.model?.type)||jobKind(job)
 const encrypted=project?.mediaEncrypted||record.mediaEncrypted||job?.mediaEncrypted
 const restricted=encrypted||blocked(project)||blocked(record)||(!job&&withheld.size>0)
 let extra={}
 if(!restricted&&job&&['image','video'].includes(media)&&(!positive(raw)||!raw('width')||!raw('height')||!raw('steps','stepCount'))){
  extra=await embedded({client,projectId:j.id,job,media,signal,getArchivedResult})
 }
 signal?.throwIfAborted()
 const get=sources(...roots,extra)
 const prompt=positive(raw)||positive(sources(extra))||''
 model=string(model)||string(extra.modelId)
 const params=settings(get,number(raw('seedUsed')))
 if(!prompt)warnings.push('No original prompt was available in the project or its media.')
 if(restricted)warnings.push('Encrypted or withheld media could not be restored.')
 if(new Set(available.map(renderID)).size>1)warnings.push('Using the first available render from this batch.')
 const inputs=withReferences?await restoreInputs({client,projectId:j.id,get,model,media,params,signal,restricted,prompt,warnings}):{refs:[],missing:[]}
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
 const warnings=[]
 if(!prompt)warnings.push('The original prompt was unavailable in this file.')
 const inputs=await restoreInputs({get,model,media,params,restricted:true,prompt,warnings})
 return {model,media,mode:'single',shots:[prompt],params,...inputs,warnings}
}
