import {filterError,heldMessage} from './content-filter.mjs'
import {validateBoard,boardPrompt} from './storyboard.mjs'
import {basePrompt,framePrompt,sceneParts,beatList,imageRole,videoRole,audioRole} from './h3.mjs'
// Some vendor models require URLs for loose references. Keep local tags
// on disk. Materialize those particular links only at render time, after
// the ordinary queue, account and spending checks, never while restoring.
async function resolveLinks(job,params,key){
 if(!/^(seedance|wan3|happywan|happyhorse)/i.test(job.model))return
 const uploaded=new Map()
 for(const [field,kind] of [['referenceImageUrls','image'],['referenceVideoUrls','video'],['referenceAudioUrls','audio']]){
  const links=job.params[field]
  if(!Array.isArray(links))continue
  for(const [i,tag] of links.entries()){
   if(typeof tag!=='string'||!tag.startsWith('@'))continue
   const ref=job.refs.find(a=>a.kind===kind&&a.tag===tag)
   if(!ref?.file)throw Error('Reattach '+tag+' before running this job.')
   if(!uploaded.has(tag)){
    const blob=ref.file instanceof Blob?ref.file:new Blob([ref.file],{type:ref.mimeType})
    const {uploadCloudFile}=await import('./cloud-upload.mjs')
    uploaded.set(tag,await uploadCloudFile(blob,kind,key))
   }
   params[field][i]=uploaded.get(tag)
  }
 }
}

// H3 accepts 124 + 17n frames at 24 fps. Always round up so export can
// trim to the exact requested duration without dropping the last action.
export function shotPlan(seconds){
 if(!Number.isInteger(seconds)||seconds<5||seconds>600)throw Error('Choose 5–600 whole seconds.')
 const plan=Array(Math.ceil(seconds/15)).fill(15)
 plan[plan.length-1]=seconds-15*(plan.length-1)
 if(plan.length>1&&plan.at(-1)<6){
  const tail=15+plan.pop()
  plan[plan.length-1]=Math.ceil(tail/2)
  plan.push(Math.floor(tail/2))
 }
 return plan
}
export function sequencePlan(j){
 // v0.4 records had no duration because all of their shots ran for 15s.
 const plan=shotPlan(j.duration??j.shots.length*15)
 if(plan.length!==j.shots.length)throw Error('Shot count does not match the selected duration.')
 return plan
}
export function validateReferences(refs){
 const videos=refs.filter(a=>a.kind==='video')
 const images=refs.filter(a=>a.kind==='image')
 const audio=refs.filter(a=>a.kind==='audio')
 if(!images.length&&!videos.length)throw Error('H3 needs at least one image or video.')
 if(images.length>9||videos.length>3||audio.length>3||refs.length>12)
  throw Error('H3 accepts up to 9 images, 3 videos and 3 audio samples, 12 files total including personas.')
 if(videos.some(a=>!Number.isFinite(a.seconds)||a.seconds<2||a.seconds>15.0001)||videos.reduce((n,a)=>n+a.seconds,0)>15.0001)
  throw Error('Use 2–15 second videos, 15 seconds combined.')
}
export const isControl=id=>id==='minimax-h3-ref2va-fp8_v2v_controlnet'
import {isTextSequence,continuationModel,continuousAction,frameCount,timeline} from './continuity.mjs'
export {isTextSequence}
// The queued reference remains whole. Each SDK call gets a fresh cut at the
// cumulative offset (the two final shots can be shorter than 15 seconds).
export function sourceWindow(job,index){
 const plan=sequencePlan(job)
 if(job.board?.length)validateBoard(job,plan,index)
 if(!Number.isInteger(index)||!plan[index])throw Error('Invalid shot number.')
 if((isTextSequence(job.model)||job.promptMode==='whole')&&!job.shots[0]?.trim())
  throw Error('Write a video prompt first.')
 if(job.promptMode==='whole')beatList(job.shots[0],plan.length)
 if(isTextSequence(job.model)){
  if(job.refs.length)throw Error('Remove references or choose Reference to video to use them.')
  if(job.pin)throw Error('Text to video cannot pin a previous frame. Choose Reference to video for keyframes.')
  return
 }
 const videos=job.refs.filter(a=>a.kind==='video')
 const source=videos.find(a=>a.timeline)
 const control=isControl(job.model)
 if(control){
  if(!source||job.refs.filter(a=>a.kind==='image').length>1||job.refs.some(a=>a.kind==='audio')||job.pin)
   throw Error('H3 Control needs a source video, at most one appearance image, and no separate audio or keyframes.')
  const {name,strength,preserveAudio}=job.controlNet||{}
  if(!['depth','pose','hed','mlsd'].includes(name)||!Number.isFinite(strength)||strength<0||strength>1||typeof preserveAudio!=='boolean')
   throw Error('Choose valid H3 Control settings.')
 }
 if(!source){validateReferences(job.refs);return}
 if(videos.length!==1)throw Error('Use one video for the source timeline.')
 const start=source.start??0,total=plan.reduce((n,d)=>n+d,0)
 if(!Number.isInteger(start)||start<0||!Number.isFinite(source.seconds)||start+total>86400||
    start+total>Math.ceil(source.seconds-0.0001)||!plan[index])
  throw Error('The timeline extends beyond the video. Shorten the duration or move the start earlier.')
 const seconds=plan[index]
 validateReferences(job.refs.map(a=>a===source?{...a,seconds}:a))
 return {source,start:start+plan.slice(0,index).reduce((n,d)=>n+d,0),seconds}
}

// A whole-video brief stays editable as one string. Derive the beat at
// render time so resuming a queued job uses the exact same time range.
function actionFor(j,index,continuation=''){
 if(j.continuous===true&&j.shots.length>1)
  return continuousAction(j,index,sequencePlan(j),j.promptMode==='whole'?beatList(j.shots[0],j.shots.length):null)
 if(j.promptMode!=='whole')
  return j.shots[index]||continuation+j.shots.slice(0,index).filter(Boolean).at(-1)
 const plan=sequencePlan(j)
 const beats=beatList(j.shots[0],plan.length)
 if(beats)return beats[index]
 if(plan.length===1)return j.shots[0]
 const start=plan.slice(0,index).reduce((a,b)=>a+b,0)
 const end=start+plan[index],total=j.duration??plan.length*15
 const beat=index===0?'Establish the scene and begin the action.':
  'Continue the action in progress without repeating the opening or resetting the scene.'
 const ending=end===total?'Complete the final beat as described.':'Keep the action moving into the next shot. Reserve the ending for the final shot.'
 return `Full story: ${j.shots[0]}\nRender only seconds ${start}–${end} of ${total} (part ${index+1} of ${plan.length}). ${beat} ${ending} Keep the subjects, wardrobe, lighting and screen direction consistent unless the story changes them. Speak dialogue only during its matching action.`
}

// The H3 Projects API uses 32px steps. Two-stage models take the
// half-resolution canvas. Store the requested output tier alongside the
// job so later shots and a resume cannot accidentally change resolution.
// https://docs.sogni.ai/models/minimax-h3/
export function h3VideoSizes(model){
 const doubled=model.endsWith('_2stage'),scale=doubled?2:1
 const tiers=doubled?[['768','768p',1344,768],['1080','1080p',1920,1088],['1440','2K',2688,1536]]:
  model==='minimax-h3-ref2va-fp8_r2v_turbo'?[['544','544p',960,544,704]]:
  [['768','768p',1344,768],isControl(model)?['480','480p',864,480]:['544','544p',960,544]]
 return tiers.flatMap(([id,label,long,short,square=short])=>
  [['landscape','16:9',long,short],['portrait','9:16',short,long],['square','1:1',square,square]]
   .map(([shape,ratio,width,height])=>({
    id,label,shape,ratio,width,height,params:{width:width/scale,height:height/scale}
   })))
}
function sequenceSize(job){
 const shape=job.square?'square':job.portrait?'portrait':'landscape'
 const selected=h3VideoSizes(job.model).find(c=>c.shape===shape&&
  (job.videoResolution==null||c.id===String(job.videoResolution)))
 if(!selected)throw Error('Choose a supported resolution for this video model.')
 return selected.params
}

export async function sequenceRequest(job,index,cut){
 const window=sourceWindow(job,index)
 if(!window)return request(job,index)
 if(!cut)throw Error('Reference video preparation is unavailable.')
 const {source,start,seconds}=window
 const file=await cut(source.file,start,seconds)
 const clip={...source,file,seconds}
 const j={...job,refs:job.refs.map(a=>a===source?clip:a)}
 if(!isControl(job.model))return request(j,index)
 const image=j.refs.find(a=>a.kind==='image')
 const tags=new Map([[source.tag,'the source video']])
 if(image){
  tags.set(image.tag,'the appearance reference')
  if(image.persona)tags.set(image.persona,'the reference character')
 }
 const text=[j.personaText,j.identity,actionFor(j,index)]
  .filter(Boolean).join('\n').replace(/@[\w-]+/g,t=>tags.get(t)??t)
 return {type:'video',network:'fast',numberOfMedia:1,modelId:j.model,billingMode:'subscription',tokenType:'spark',
  frames:124+17*Math.max(0,Math.ceil((24*seconds-124)/17)),
  ...sequenceSize(j),
  referenceVideo:file,...(image?{referenceImage:image.file}:{}),
  generateAudio:true,controlNet:j.controlNet,positivePrompt:styled(text,j)}
}

// MP4 track metadata only. Skip media payloads even if moov is at the end.
// An unrecognized layout leaves the prior "video has a soundtrack" default.
async function hasSoundtrack(file){
 const source=file instanceof Blob?file:new Blob([file])
 let headers=0,foundVideo=false
 async function scan(start,end){
  for(let pos=start;pos+8<=end;){
   if(++headers>200)return true
   const bytes=await source.slice(pos,pos+32).arrayBuffer()
   const view=new DataView(bytes),type=String.fromCharCode(...new Uint8Array(bytes,4,4))
   let length=view.getUint32(0)||end-pos,header=8
   if(length===1){
    if(bytes.byteLength<16)return true
    header=16;length=Number(view.getBigUint64(8))
   }
   if(length<header||length>end-pos)return true
   if(['moov','trak','mdia'].includes(type)&&await scan(pos+header,pos+length))return true
   if(type==='hdlr'&&length>=header+12){
    const handler=String.fromCharCode(...new Uint8Array(bytes,header+8,4))
    if(handler==='soun')return true
    if(handler==='vide')foundVideo=true
   }
   pos+=length
  }
  return false
 }
 return await scan(0,source.size)||!foundVideo
}
// Keep visual direction out of editable shots and workflow plans. It is applied only when building a request, including on resume.
const visualTools=new Set(['generate_image','generate_video','edit_image','animate_photo',
 'apply_style','video_to_video','sound_to_video','extend_video','replace_video_segment'])
export const visualStep=step=>visualTools.has(step?.toolName)
function styled(text,job){
 const direction=job.visualStyle?.direction
 return direction&&!text?.includes(direction)?[text,direction].filter(Boolean).join('\n'):text
}
function workflowInput(j){
 const input=j.params.input
 if(!input)return
 if(!Array.isArray(input.steps)||!input.steps.length||input.steps.length>12)throw Error('Use 1–12 steps in a cloud workflow.')
 // A restored snapshot can include status, result and billing fields. Only
 // the plan belongs in the start request. Repair legacy video drafts too.
 const ids=new Set(input.steps.map(step=>step?.id).filter(Boolean))
 let serial=0
 return {title:input.title,steps:input.steps.map(step=>{
  if(!step?.toolName||!step.arguments||typeof step.arguments!=='object'||Array.isArray(step.arguments))
   throw Error('Each workflow step needs a tool name and arguments.')
  const {toolName,dependsOn}=step,args={...step.arguments}
  let id=step.id
  if(!id)do{id='step'+(++serial)}while(ids.has(id))
  if(['generate_video','animate_photo','sound_to_video','video_to_video'].includes(toolName)&&args.model){
   args.videoModel??=args.model
   delete args.model
  }
  if(visualStep(step)&&typeof args.prompt==='string'&&args.prompt.trim())args.prompt=styled(args.prompt,j)
  return {id,toolName,arguments:args,dependsOn}
 })}
}
const workflowRoot='https://api.sogni.ai/v1/creative-agent/workflows'
const workflowBilling={token_type:'spark',billing_mode:'subscription'}
function workflowReference(ref){
 let url
 try{url=new URL(ref?.url)}catch{}
 if(url?.protocol!=='https:'||url.username||url.password||ref.dataUri||ref.data_uri)
  throw Error('Upload cloud workflow references first and use their HTTPS media URLs.')
 const ext=url.pathname.split('.').at(-1).toLowerCase()
 const kind=ref.kind||artifactTypes[ext]?.split('/')[0]||({m4a:'audio',flac:'audio'})[ext]
 if(!['image','video','audio'].includes(kind))throw Error('Specify the image, video or audio kind of each workflow reference.')
 return {...ref,kind}
}
function workflowPath(id){
 if(typeof id!=='string'||!/^[\w-]{1,150}$/.test(id))throw Error('Missing or invalid Sogni workflow ID.')
 return '/'+id
}
const costReason=reason=>reason==='cost_approval_required'||reason==='cost_reauthorization_required'
function estimate(value){
 const {totalEstimatedCapacityUnits,tokenType,validityUntil}=value||{}
 if(!Number.isFinite(totalEstimatedCapacityUnits)||totalEstimatedCapacityUnits<0||
    !['spark','sogni','auto'].includes(tokenType)||!validityUntil)return null
 return {totalEstimatedCapacityUnits,tokenType,validityUntil}
}
function workflowSnapshot(data){
 const w=data?.workflow??data
 workflowPath(w?.workflowId)
 const waiting=w.awaitingCostApproval||data.waitingForCostApproval||costReason(w.waitingReason)
 const preview=data.preview??w.billingPreview??w.preview??w.billingPreviews?.at(-1)
 return {...w,waitingReason:w.waitingReason||(waiting?'cost_approval_required':null),
  approval:waiting?estimate(preview):null}
}
function workflowError(payload){
 const first=payload?.details?.compileErrors?.[0]
 const detail=first?.message||first||payload?.error?.message||payload?.error||payload?.message
 return typeof detail==='string'?detail.replace(/https?:\/\/\S+/gi,'[link]').trim().slice(0,180):''
}
// The SDK returns only data.workflow, discarding the sibling preview on a
// 202 template start. Read the complete envelope on both platforms.
export function workflowClient(apiKey){
 async function request(path,body,token){
  if(!apiKey)throw Error('Enter your Sogni API key.')
  const headers=typeof window==='undefined'?{Authorization:'Bearer '+apiKey}:{'api-key':apiKey}
  if(body)headers['Content-Type']='application/json'
  if(token)headers['Idempotency-Key']=token
  const r=await fetch(workflowRoot+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body),
   signal:AbortSignal.timeout(60000),cache:'no-store',redirect:'error'})
  const payload=await r.json().catch(()=>null)
  const data=payload?.data??payload
  if(!r.ok||payload?.status==='error'||!data){
   const detail=workflowError(data)||workflowError(payload)
   throw Error('Sogni workflow ('+r.status+') · '+(detail||'Request failed. Check your key and workflow settings.').replaceAll(apiKey,'[hidden]'))
  }
  return data
 }
 return {
  async start({input,workflowId,inputs,mediaReferences,idempotencyKey,safeContentFilter=true}){
   if(!!input===!!workflowId)throw Error('Choose either workflow steps or one saved template.')
   if(!idempotencyKey)throw Error('Missing workflow request key.')
   if(mediaReferences!=null&&!Array.isArray(mediaReferences))throw Error('Provide a list of cloud workflow references.')
   const plan=input?{input}:{workflow_id:workflowId,inputs:inputs??{}}
   const data=await request('',{...plan,media_references:mediaReferences?.map(workflowReference),...workflowBilling,
    app_source:'takechain',confirm_cost:true,safe_content_filter:safeContentFilter!==false},idempotencyKey)
   return workflowSnapshot(data)
  },
  cancel(id){return request(workflowPath(id)+'/cancel',{})},
  async get(id){
   const w=workflowSnapshot(await request(workflowPath(id)))
   if(w.workflowId!==id)throw Error('Sogni returned a different workflow.')
   return w
  },
  async confirm(id,preview){
   const acceptedCostPreview=estimate(preview)
   if(!acceptedCostPreview)throw Error('Refresh the workflow cost before approving.')
   const until=typeof preview.validityUntil==='number'?preview.validityUntil:Date.parse(preview.validityUntil)
   if(!Number.isFinite(until)||until<=Date.now())throw Error('The estimate expired. Refresh the workflow cost before approving.')
   const token='confirm-'+id.slice(-72)+'-'+until+'-'+preview.totalEstimatedCapacityUnits
   const data=await request(workflowPath(id)+'/confirm-cost',{decision:'confirm',acceptedCostPreview},token)
   if(data.workflow?.workflowId!==id||data.decision!=='confirm'&&!data.idempotent)
    throw Error('Approval was not confirmed. Refresh the workflow status.')
  },
  async resume(id,safeContentFilter=true){
   const data=await request(workflowPath(id)+'/resume',{...workflowBilling,safe_content_filter:safeContentFilter!==false})
   if(data.workflow?.workflowId!==id)throw Error('Resume was not confirmed. Refresh the workflow status.')
  }
 }
}
async function request(j,i){
 const seconds=sequencePlan(j)[i]
 const frames=frameCount(seconds)
 const {width,height}=sequenceSize(j)
 const video={type:'video',numberOfMedia:1,network:'fast',billingMode:'subscription',tokenType:'spark',
  modelId:j.model,frames,generateAudio:true,width,height}
 if(isTextSequence(j.model)){
  const action=actionFor(j,i,'Continue the previous action naturally. ')
  const text=[j.identity,action].filter(Boolean).join('\n')
  const modelId=i?continuationModel(j):j.model
  const alignment=modelId===j.model?'':'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.'
  return {...video,modelId,positivePrompt:basePrompt(text,j.visualStyle?.direction,alignment)}
 }
 validateReferences(j.refs)
 const groups=new Map(),defs=[],retain=[],map=new Map(),images=[],videos=[],audio=[],sound=[]
 for(const a of j.refs){
  if(a.kind==='video'){
   const v='<Video '+videos.push(a)+'>'
   map.set(a.tag,v)
   const role=videoRole(a)
   defs.push(v+' guides '+role+'.')
   retain.push(v+' ('+a.role+'): partially_preserved - transfer '+role+'.')
  }else if(a.kind==='audio'){
   audio.push(a)
  }else{
   const k=a.persona||(a.role.startsWith('Character')?a.role:a.tag)
   if(!groups.has(k))groups.set(k,{label:'<Subject '+(groups.size+1)+'>',role:a.persona?'character '+a.persona.slice(1):a.role,pics:[],sheet:false})
   const g=groups.get(k)
   g.sheet ||= !!a.sheet
   g.pics.push('<Picture '+images.push(a)+'>')
   map.set(a.tag,g.label)
   if(a.persona)map.set(a.persona,g.label)
  }
 }
 for(const g of groups.values()){
  defs.push(g.label+' is the '+g.role+' reference from '+g.pics.join(' and ')+'.')
  const [level,features]=imageRole(g.role)
  retain.push(g.label+' (appears in [Shot 1]): '+level+' - '+features+'.'+
   (g.sheet?' The panels show views of one character. Render a single view in the scene.':''))
 }
 // H3 gives embedded video soundtracks the first audio labels, followed
 // by the standalone clips in upload order. Keep a voice tied to its speaker.
 if(audio.length)for(const v of videos)v.hasAudio??=await hasSoundtrack(v.file)
 const replace=s=>s.replace(/@[\w-]+/g,t=>map.get(t)??t)
 const raw=actionFor(j,i,videos.some(a=>a.timeline)?'':'Continue the previous action naturally. ')
 const tracks=videos.filter(a=>a.hasAudio!==false).length
 for(const [n,a] of audio.entries()){
  const label='<Audio '+(tracks+n+1)+'>',speaker=map.get(a.persona)
  map.set(a.tag,label)
  if(a.persona&&!speaker)throw Error('Missing character photos for '+a.persona+'.')
  const id=speaker&&replace(raw).split(speaker).slice(1).map(s=>s.match(/^\s*(\(S\d+\))/)?.[1]).find(Boolean)
  const use=speaker?'the voice timbre of '+speaker+(id?' '+id:'')+' when speaking':audioRole(a.role)
  defs.push(label+' guides '+use+'.')
  retain.push(label+': reference - preserve '+(speaker?'vocal timbre':use)+' without copying the recording.')
  sound.push('Use '+label+' for '+use+'.')
 }
 const pin=j.pin&&i>0,pic='<Picture '+(images.length+1)+'>'
 if(pin){defs.push(pic+' is the keyframe of [Shot 1], showing the previous closing pose.');retain.push(pic+' ([Shot 1] keyframe): fully_preserved - match framing.')}
 // Saved card times are in the finished movie. Translate to the model's
 // frame grid only here, keeping preview, resume and reuse on the same clock.
 const skip=timeline(j,sequencePlan(j))[i]
 const points=(j.board||[]).filter(b=>b.clip===i)
  .map(b=>({...b,frameIndex:b.frameIndex+skip})).sort((a,b)=>a.frameIndex-b.frameIndex)
 const timed=boardPrompt(points,images.length+Number(!!pin),replace)
 defs.push(...timed.defs)
 retain.push(...timed.retain)
 if(points.length)video.keyframes=points.map(({file,frameIndex})=>({image:file,frameIndex}))
 const {scene,sound:ambience,score,synopsis}=sceneParts(replace(raw))
 const style=j.visualStyle?.direction
 const anchors=replace([j.personaText,j.identity].filter(Boolean).join(' '))
 const guidance=videos.map((a,n)=>'Follow <Video '+(n+1)+'> for '+videoRole(a)+'.').join(' ')
 const sources=[...groups.values()].map(g=>g.label+' for '+g.role).concat(
  videos.map((v,i)=>'<Video '+(i+1)+'> for '+v.role.toLowerCase())).join(', ')+'.'
 const summary=[synopsis,sources,...sound].filter(Boolean).join(' ')
 const positivePrompt=`subject_definitions:
${defs.join('\n')}

summary:
[reference generation${audio.length?' + audio reference':''}${pin||points.length?' + keyframe completion':''}] ${summary}

retention_analysis:
${retain.join('\n')}

detailed_description:
${style?style+'\n':''}[Shot 1] ${[pin?"The shot's keyframe corresponds to "+pic+" at 0.04 seconds. Continue from this pose.":'',anchors,scene,guidance,...sound,...timed.cues].filter(Boolean).join(' ')}

overall_soundscape:
${ambience}

non_diegetic_music:
${score}`
 return {...video,positivePrompt,
 ...(images.length?{referenceImage:images[0].file}:{}),...(images.length>1?{contextImages:images.slice(1).map(a=>a.file)}:{}),
 ...(audio.length?{referenceAudio:audio[0].file}:{}),...(audio.length>1?{referenceAudios:audio.slice(1).map(a=>a.file)}:{}),
 ...(videos.length?{referenceVideo:videos[0].file,referenceVideoDurations:videos.map(a=>a.seconds)}:{}),...(videos.length>1?{referenceVideos:videos.slice(1).map(a=>a.file)}:{})}
}
// A hidden Android WebView may defer its timers. The foreground service
// wakes the same one-shot callbacks, never a second copy of the queue.
const deadlines=new Set()
export function pulseQueue(){
 const now=performance.now()
 for(const task of [...deadlines])if(task.due<=now)task.fire()
}
function after(ms,callback){
 const task={due:performance.now()+ms,fire(){
  if(!deadlines.delete(task))return
  clearTimeout(handle)
  callback()
 }}
 const handle=setTimeout(task.fire,ms)
 deadlines.add(task)
 return ()=>{deadlines.delete(task);clearTimeout(handle)}
}
export const wait=ms=>new Promise(ok=>after(ms,ok))
function expand(x,refs){
 if(typeof x==='string'&&/^@(image|video|audio)\d+$/.test(x)){
 const a=refs.find(a=>a.tag===x);if(!a)throw Error('Missing '+x);return a.file
 }
 if(Array.isArray(x))return x.map(v=>expand(v,refs))
 if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,expand(v,refs)]))
 return x
}
 
const artifactTypes={mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',png:'image/png',jpg:'image/jpeg',
 jpeg:'image/jpeg',webp:'image/webp',gif:'image/gif',avif:'image/avif',mp3:'audio/mpeg',wav:'audio/wav',
 glb:'model/gltf-binary',json:'application/json',txt:'text/plain'}
const withheld=item=>item?.sensitiveContentWithheld||item?.urlUnavailable==='sensitiveContent'||
 item?.triggeredNSFWFilter===true&&item?.nsfwDetected!==true
function resultArtifact(w){
 if(withheld(w))throw Error('Workflow media was withheld by Sogni.')
 const files=(w.artifacts||[]).filter(f=>!withheld(f)&&!withheld(f?.result)&&f?.url?.startsWith('https://'))
 if(!files.length&&w.artifacts?.length)throw Error('Workflow finished but no downloadable artifact is available. Check Sogni History.')
 return files.findLast(f=>[f.type,f.mimeType,f.contentType,f.mediaType].some(type=>/^video(?:\/|$)/i.test(type))||
  /\.(?:mp4|webm|mov)(?:[?#]|$)/i.test(f.url))||files.at(-1)
}
async function workflowOutput(w,api,download,expectMedia){
 let file=resultArtifact(w)
 if(!file){
  if(expectMedia)throw Error('Workflow finished without media. Check Sogni History before trying again.')
  return new Blob([JSON.stringify(w,null,2)],{type:'application/json'})
 }
 for(let attempt=0;attempt<2;attempt++){
  let r
  try{r=await download(file.url,{credentials:'omit',referrerPolicy:'no-referrer'})}
  catch(e){if(!e.expired)throw Error('Could not download the workflow result. Resume to retry the same run.')}
  if(r?.ok){
   const b=await r.blob()
   const type=[file.mimeType,file.contentType,b.type,file.type].map(t=>t?.split(';')[0]?.trim().toLowerCase())
    .find(t=>Object.values(artifactTypes).includes(t))||artifactTypes[new URL(file.url).pathname.split('.').at(-1).toLowerCase()]
   if(!b.size||/^text\/html/i.test(b.type))throw Error('Invalid workflow artifact. Check Sogni History.')
   return type&&type!==b.type?new Blob([b],{type}):b
  }
  // A signed link may have expired since the checkpoint. Get the current
  // signature for this exact artifact once, without starting another run.
  if(attempt||r&&![401,403,404,410].includes(r.status))break
  const next=resultArtifact(await api.get(w.workflowId))
  if(!next||file.id&&next.id!==file.id||next.url===file.url)break
  file=next
 }
 throw Error('Workflow result unavailable. Resume to retry the download or check Sogni History.')
}
async function renderWorkflow(j,api,checkpoint,download,report,signal){
 const end=Date.now()+90*60000
 report(j.remote?'Checking workflow':'Submitting workflow')
 let w
 if(!j.remote){
  const plan=j.params
  w=await submitted(api.start({input:workflowInput(j),workflowId:plan.workflowId??plan.workflow_id,inputs:plan.inputs,
   mediaReferences:plan.mediaReferences??plan.media_references,tokenType:'spark',billingMode:'subscription',
   idempotencyKey:j.uid,confirmCost:true,safeContentFilter:j.disableNSFWFilter!==true}),api,signal)
  workflowPath(w.workflowId)
  j.remote=w.workflowId
  if(!signal?.aborted){
   j.approval=w.approval||null
   j.waitingReason=w.waitingReason||null
  }
  await checkpoint()
  if(!w.status||['queued','running','pending','processing'].includes(w.status)||costReason(w.waitingReason)&&!w.approval)
   w=null
 }
 for(;;){
  signal?.throwIfAborted()
  if(Date.now()>end)throw Error('Workflow still pending. Refresh it in Queue.')
  w??=await bounded(api.get(j.remote),45000,'Workflow status timed out. Refresh it in Queue.',signal)
  report(w.status==='completed'?'Downloading result':w.status==='queued'?'Waiting for a Sogni worker':'Running workflow')
  // A later GET may omit the sibling preview from the original 202.
  const waiting=w.waitingReason||(w.awaitingCostApproval?'cost_approval_required':null)
  const approval=costReason(waiting)?w.approval||estimate(w.billingPreview??w.preview??w.billingPreviews?.at(-1))||j.approval:null
  if(j.waitingReason!==waiting||j.approval!==approval){
   j.waitingReason=waiting
   j.approval=approval
   await checkpoint()
  }
  signal?.throwIfAborted()
  if(costReason(waiting))throw Error('Workflow waiting for cost approval. Review the estimate in Queue.')
  if(waiting==='safety_review_required')throw Error('Sogni paused this workflow for content review. Check Settings, then choose Resume workflow in Queue.')
  if(w.status==='waiting_for_user')throw Error('Workflow paused · '+(waiting||'input required').replaceAll('_',' ')+'. Check Sogni before resuming.')
  if(w.status==='completed'){
   const expectMedia=!!j.params?.input?.steps?.some(s=>visualStep(s)||/^generate_|^upscale_|^restore_/.test(s.toolName))
   return interruptible(workflowOutput(w,api,download,expectMedia&&!!w.workflowId),signal)
  }
  if(w.status==='partial_failure')throw Error('Some workflow steps failed. Check Sogni History for the completed steps.')
  if(!['queued','running','pending','processing'].includes(w.status))
   throw Error('Workflow '+(w.status||'unavailable')+' · '+(workflowError(w)||'Check Sogni before resuming.'))
  await interruptible(wait(6500),signal)
  w=null
 }
}

// The socket is the fast path. A read-only lookup of the same project can
// finish a render after a lost completion event or an interrupted app session.
// Stop waiting even when a provider cannot interrupt its socket or SDK call.
async function interruptible(promise,signal){
 if(!signal)return promise
 let stop
 const canceled=new Promise((_,reject)=>{
  stop=()=>reject(signal.reason)
  if(signal.aborted)stop()
  else signal.addEventListener('abort',stop,{once:true})
 })
 try{return await Promise.race([promise,canceled])}
 finally{signal.removeEventListener('abort',stop)}
}
export async function bounded(promise,ms,message,signal){
 let timer
 try{return await Promise.race([interruptible(promise,signal),new Promise((_,reject)=>{
  timer=after(ms,()=>reject(Error(message)))
 })])}finally{timer?.()}
}
// Retry only connection setup and read-only preflight, never a submission.
export async function retryRead(read,notify,signal,delay=5000){
 for(let attempt=0;;attempt++){
  signal?.throwIfAborted()
  try{return await read()}catch(e){
   if(attempt>=9||signal?.aborted||!e?.retryable)throw e
   notify(attempt+1)
   await interruptible(wait(Math.min(delay*2**attempt,60000)),signal)
  }
 }
}
export async function connected(pending,signal){
 try{return await bounded(pending,45000,'Sogni did not connect. Check your network and key, then resume.',signal)}
 catch(e){pending.then(c=>c?.dispose?.(),()=>{});throw e}
}
const waiting={
 concurrency_limit:'Waiting for a slot on your plan',
 model_concurrency_limit:'Waiting for a slot on this model',
 no_workers:'Waiting for a Sogni worker'
}
function reason(value){
 return typeof value==='string'&&Object.hasOwn(waiting,value)?waiting[value]:'Waiting for a Sogni worker'
}
export async function monitor({project,api,id,media,download,report,signal,poll=25000,limit=90*60000,maxErrors=4}){
 signal?.throwIfAborted()
 let timer,expiry,done=false,downloading=false,lastUpdate=Date.now(),lost=false,checking=false
 let checkNow
 const canCheck=id&&typeof api?.getResult==='function'
 function reconnect(error){
  if(done||signal?.aborted||!canCheck||error?.terminal||['failed','canceled'].includes(project?.status)||
     [401,403].includes(error?.status)||filterError(error))throw error
  lost=true
  update('Reconnecting to Sogni')
  checkNow()
  // Only a verified response for this exact project can finish the shot.
  return new Promise(()=>{})
 }
 const subscriptions=[]
 function update(phase,percent){
  if(done)return
  lastUpdate=Date.now()
  report(phase,percent)
 }
 function listen(event,fn){
  if(!project?.on)return
  const off=project.on(event,fn)
  subscriptions.push(typeof off==='function'?off:()=>project.off?.(event,fn))
 }
 function progress(n){
  if(!lost&&!downloading&&Number.isFinite(n)&&n>0)update('Rendering',Math.min(100,n))
 }
 async function live(){
  try{await project.waitForCompletion()}
  catch(e){
   const detail=filterError(project.jobs?.[0]?.error)||filterError(e)
   if(detail)throw Object.assign(Error(detail),{terminal:project.status==='failed'})
   return reconnect(e)
  }
  if(done||downloading)return new Promise(()=>{})
  downloading=true
  const job=project.jobs[0]
  if(job?.isWithheld||withheld(job))throw Error(heldMessage)
  update('Downloading result',100)
  try{
   const blob=await bounded(job.getResultData(),600000,'Download timed out. Resume to check this result again.',signal)
   if(!blob?.size)throw Error('Empty download')
   return {blob,seed:job.seed}
  }catch(e){
   downloading=false
   return reconnect(e)
  }
 }
 const fallback=new Promise((resolve,reject)=>{
  expiry=after(limit,()=>reject(Error('Sogni has not finished. Resume to check this project again.')))
  if(!canCheck){
   if(!project)reject(Error('Cannot check the earlier project. Check Sogni History.'))
   return
  }
  let errors=0,downloads=0
  function schedule(delay=poll){
   timer?.()
   if(!done)timer=after(delay,check)
  }
  checkNow=()=>{if(!checking)schedule(0)}
  async function check(){
   if(done)return
   if(downloading)return
   if(project&&!lost&&Date.now()-lastUpdate<poll)return schedule()
   let data
   try{
    checking=true
    data=await bounded(api.getResult(id,{kind:media}),25000,'Status timed out',signal)
    if(done||downloading)return
    if(!data||typeof data.id!=='string'||data.id.toUpperCase()!==id.toUpperCase())return reject(Error('Cannot verify this project. Check Sogni History.'))
    errors=0
   }catch(e){
    if(done||downloading)return
    if(++errors>=maxErrors||[401,403,404,410].includes(e?.status))
     return reject(Error('Cannot verify this project. Check your account and Sogni History before resuming.'))
    update('Reconnecting to Sogni')
    return schedule(Math.min(60000,poll*errors))
   }finally{checking=false}
   if(['failed','canceled'].includes(data.status)){
    const error=Error(filterError(data.failure)||filterError(data.jobs?.[0]?.failure)||'Sogni '+(data.status==='canceled'?'canceled this render':'reported a failed render')+'. Review your settings before retrying.')
    error.terminal=true
    return reject(error)
   }
   if(data.status!=='completed'){
    update(data.status==='processing'||data.status==='running'?'Rendering · waiting for progress':reason(data.waitingReason))
    return schedule()
   }
   const job=data.jobs?.find(x=>x.status==='completed')
   if(withheld(job)||data.sensitiveContentWithheld)return reject(Error(heldMessage))
   if(!job||job.urlUnavailable||job.mediaEncrypted||job.sensitiveContentWithheld||!/^https:\/\//i.test(job.url))
    return reject(Error('Sogni finished without a downloadable result. Check History.'))
   downloading=true
   update('Downloading result',100)
   try{
    const blob=await bounded((async()=>{
     const r=await download(job.url,{signal,credentials:'omit',referrerPolicy:'no-referrer'})
     if(!r.ok)throw Error()
     const file=await r.blob()
     if(!file.size)throw Error('Empty download')
     return file
    })(),600000,'Download timed out',signal)
    resolve({blob,seed:job.seed})
   }catch{
    if(done||signal?.aborted)return
    if(++downloads>=6)return reject(Error('Result download failed. Resume to check this project again.'))
    downloading=false;lost=true
    update('Retrying download for the same project')
    schedule(Math.min(60000,poll*downloads))
   }
  }
  if(project)schedule()
  else void check()
 })
 try{
  if(!project)return await interruptible(fallback,signal)
  listen('progress',progress)
  listen('jobStarted',()=>update('Rendering'))
  update(reason(project.waitingReason))
  progress(project.progress)
  return await interruptible(Promise.race([live(),fallback]),signal)
 }finally{
  done=true;expiry?.();timer?.()
  for(const off of subscriptions)off()
 }
}

async function requestStop(api,id){
 if(!id||!api?.cancel)return
 try{await bounded(api.cancel(id),6500,'Cancel request timed out')}catch{
  // Providers can decline a stop. Never retry the submission or block the queue.
 }
}
async function submitted(request,api,signal){
 try{
  return await bounded(request,300000,'Submission timed out. Check Sogni History before retrying.',signal)
 }catch(e){
  if(signal?.aborted){
   // The server may have accepted the job before the SDK returned its ID.
   // Allow a short grace period before disposing the socket. A later receipt
   // can only trigger a stop request, never publish a result or change state.
   const late=Promise.resolve(request).then(r=>requestStop(api,r.workflowId||r.id),()=>{})
   try{await bounded(late,2000,'Submission still pending')}catch{}
  }
  throw e
 }
}
export async function render(j,i,client,frame,checkpoint,apiKey,cut,download=fetch,report=()=>{},signal,beforeSubmit){
 signal?.throwIfAborted()
 const workflow=j.mode==='workflow'
 const api=workflow?(apiKey?workflowClient(apiKey):client.workflows):client?.projects
 try{
  return await renderShot(j,i,api,frame,checkpoint,apiKey,cut,download,report,signal,beforeSubmit)
 }catch(e){
  if(signal?.aborted){
   const sameShot=(j.projectShot??j.completed??i)===i
   await requestStop(api,workflow?j.remote:sameShot&&j.projectId)
  }
  const detail=!signal?.aborted&&filterError(e)
  if(detail)throw Error(detail)
  throw e
 }
}
async function renderShot(j,i,api,frame,checkpoint,apiKey,cut,download,report,signal,beforeSubmit){
 report('Preparing references')
 if(j.media==='text'){
 const r=await fetch('https://api.sogni.ai/v1/chat/completions',{signal,method:'POST',headers:{...(typeof window==='undefined'?{Authorization:'Bearer '+apiKey}:{'api-key':apiKey}),'Content-Type':'application/json'},body:JSON.stringify({model:j.model,safe_content_filter:j.disableNSFWFilter!==true,messages:[{role:'user',content:j.shots[0]}],billing_mode:'subscription',token_type:'spark',sogni_tools:false,stream:false})})
 const d=await r.json()
 if(!r.ok||!d.choices?.length)throw Error(d.error?.message||'Chat failed')
 if(d.choices[0].message?.refusal||d.choices[0].finish_reason==='content_filter')throw Error('Sogni declined this text request.')
 return new Blob([d.choices[0].message.content],{type:'text/plain'})
 }
 if(j.mode==='workflow')return renderWorkflow(j,api,checkpoint,download,report,signal)
 let project
 if(!j.projectId||(j.projectShot??j.completed??i)!==i){
 const p=j.mode==='single'?{...expand(j.params,j.refs),positivePrompt:j.singlePrompt||j.shots[0],modelId:j.model,type:j.media==='model'?'image':j.media,network:j.params.network||'fast',numberOfMedia:1,tokenType:'spark',billingMode:j.paid?'tokens':'subscription'}:await sequenceRequest(j,i,cut)
 if(j.mode==='single')await resolveLinks(j,p,apiKey)
 if(j.mode==='single'&&['video','image'].includes(j.media)){
  const framed=framePrompt(p,j)
  p.positivePrompt=framed===p.positivePrompt?styled(framed,j):framed
 }
 if(j.mode==='sequence'&&Number.isSafeInteger(j.seeds?.[i])&&j.seeds[i]>=0)p.seed=j.seeds[i]
 if(i&&j.mode==='sequence'&&p.modelId!==j.model&&isTextSequence(j.model))p.referenceImage=await frame()
 if(i&&j.pin)p.keyframes=[{image:await frame(),frameIndex:1},...(p.keyframes||[])]
 // An imported draft cannot change this device preference. Take a
 // snapshot at enqueue time, so a later settings change cannot edit a batch.
 p.disableNSFWFilter=j.disableNSFWFilter===true
 signal?.throwIfAborted()
 if(beforeSubmit)await beforeSubmit()
 signal?.throwIfAborted()
 report('Submitting to Sogni')
 project=await submitted(api.create(p),api,signal)
 j.projectId=project.id;j.projectShot=i;await checkpoint()
 }else report('Checking previous submission')
 let result
 try{
  result=await monitor({project,api,id:j.projectId,media:j.media,download,report,signal,maxErrors:18})
 }catch(e){
  if(!signal?.aborted&&(e.terminal||['canceled','failed'].includes(project?.status))){j.projectId=null;await checkpoint()}
  throw e
 }
 const {blob,seed}=result
 if(Number.isSafeInteger(seed)&&seed>=0)(j.seeds??=[])[i]=seed
 if(!blob?.size)throw Error('Empty result')
 return blob
}
export function extension(type,media){
 return Object.keys(artifactTypes).find(ext=>artifactTypes[ext]===type)||({image:'png',video:'mp4',audio:'mp3',model:'glb'}[media]||'bin')
}
