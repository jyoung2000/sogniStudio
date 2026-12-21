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
// Keep to the H3 text workflows whose frame and size grids we support.
// Other text models still use their own single-request parameters.
const textModels=new Set([
 'minimax-h3-fastvideo-int8_t2v_turbo','minimax-h3-fastvideo-int8_t2v_turbo_2stage',
 'minimax-h3-fl2va-fp8_t2v','minimax-h3-fl2va-fp8_t2v_balanced','minimax-h3-fl2va-fp8_t2v_turbo'
])
export const isTextSequence=id=>textModels.has(id)
// The queued reference remains whole. Each SDK call gets a fresh cut at the
// cumulative offset (the two final shots can be shorter than 15 seconds).
export function sourceWindow(job,index){
 const plan=sequencePlan(job)
 if(!Number.isInteger(index)||!plan[index])throw Error('Invalid shot number.')
 if((isTextSequence(job.model)||job.promptMode==='whole')&&!job.shots[0]?.trim())
  throw Error('Write a video prompt first.')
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
 if(j.promptMode!=='whole')
  return j.shots[index]||continuation+j.shots.slice(0,index).filter(Boolean).at(-1)
 const plan=sequencePlan(j)
 if(plan.length===1)return j.shots[0]
 const start=plan.slice(0,index).reduce((a,b)=>a+b,0)
 const end=start+plan[index],total=j.duration??plan.length*15
 const beat=index===0?'Establish the scene and begin the action.':
  'Continue the action in progress without repeating the opening or resetting the scene.'
 const ending=end===total?'Complete the final beat as described.':'Keep the action moving into the next shot. Reserve the ending for the final shot.'
 return `Full story: ${j.shots[0]}\nRender only seconds ${start}–${end} of ${total} (part ${index+1} of ${plan.length}). ${beat} ${ending} Keep the subjects, wardrobe, lighting and screen direction consistent unless the story changes them. Speak dialogue only during its matching action.`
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
  width:j.square||j.portrait?768:1344,height:j.portrait?1344:768,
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
 'apply_style','video_to_video','extend_video','replace_video_segment'])
export const visualStep=step=>visualTools.has(step?.toolName)
function styled(text,job){
 const direction=job.visualStyle?.direction
 return direction&&!text?.includes(direction)?[text,direction].filter(Boolean).join('\n'):text
}
function workflowInput(j){
 const input=j.params.input
 if(!j.visualStyle||!Array.isArray(input?.steps))return input
 return {...input,steps:input.steps.map(step=>{
  const args=step.arguments
  if(!visualStep(step)||typeof args?.prompt!=='string'||!args.prompt.trim())return step
  return {...step,arguments:{...args,prompt:styled(args.prompt,j)}}
 })}
}
async function request(j,i){
 const seconds=sequencePlan(j)[i]
 const frames=124+17*Math.max(0,Math.ceil((24*seconds-124)/17))
 // Two-stage models double the requested canvas on the worker.
 const scale=j.model.endsWith('_2stage')?2:1
 const turbo=j.model==='minimax-h3-ref2va-fp8_r2v_turbo'
 const long=turbo?960:1344,short=turbo?544:768,square=turbo?704:768
 const width=(j.square?square:j.portrait?short:long)/scale
 const height=(j.square?square:j.portrait?long:short)/scale
 const video={type:'video',numberOfMedia:1,network:'fast',billingMode:'subscription',tokenType:'spark',
  modelId:j.model,frames,generateAudio:true,width,height}
 if(isTextSequence(j.model)){
  const action=actionFor(j,i,'Continue the previous action naturally. ')
  const text=styled([j.identity,action].filter(Boolean).join('\n'),j)
  return {...video,positivePrompt:`integrated_multimodal_description: [Shot 1] ${text}

overall_soundscape: Follow the described sounds and dialogue. Keep ambient sound consistent with the scene.

non_diegetic_music: None unless requested.`}
 }
 validateReferences(j.refs)
 const groups=new Map(),defs=[],retain=[],map=new Map(),images=[],videos=[],audio=[],sound=[]
 for(const a of j.refs){
  if(a.kind==='video'){
   const v='<Video '+videos.push(a)+'>'
   map.set(a.tag,v)
   defs.push(v+' guides '+a.role.toLowerCase()+'.')
   retain.push(v+' ('+a.role+'): '+(a.role==='Character and action'?'partially_preserved':'weak_reference')+' - use the indicated visual cue.')
  }else if(a.kind==='audio'){
   audio.push(a)
  }else{
   const k=a.persona||(a.role.startsWith('Character')?a.role:a.tag)
   if(!groups.has(k))groups.set(k,{label:'<Subject '+(groups.size+1)+'>',role:a.persona?'character '+a.persona.slice(1):a.role,pics:[]})
   const g=groups.get(k)
   g.pics.push('<Picture '+images.push(a)+'>')
   map.set(a.tag,g.label)
   if(a.persona)map.set(a.persona,g.label)
  }
 }
 for(const g of groups.values()){
  defs.push(g.label+' is the '+g.role+' reference from '+g.pics.join(' and ')+'.')
  retain.push(g.label+' (appears in [Shot 1]): fully_preserved - keep '+g.role+' consistent.')
 }
 // H3 gives embedded video soundtracks the first audio labels, followed
 // by the standalone clips in upload order. Keep a voice tied to its speaker.
 if(audio.length)for(const v of videos)v.hasAudio??=await hasSoundtrack(v.file)
 const tracks=videos.filter(a=>a.hasAudio!==false).length
 for(const [n,a] of audio.entries()){
  const label='<Audio '+(tracks+n+1)+'>',speaker=map.get(a.persona)
  map.set(a.tag,label)
  if(a.persona&&!speaker)throw Error('Missing character photos for '+a.persona+'.')
  const use=speaker?'the voice timbre of '+speaker+' when speaking':'a sound reference for this scene'
  defs.push(label+' guides '+use+'.')
  retain.push(label+': reference - preserve '+use+' without copying the recording.')
  sound.push('Use '+label+' for '+use+'.')
 }
 const pin=j.pin&&i>0,pic='<Picture '+(images.length+1)+'>'
 if(pin){defs.push(pic+' is the keyframe of [Shot 1], showing the previous closing pose.');retain.push(pic+' ([Shot 1] keyframe): fully_preserved - match framing.')}
 const replace=s=>s.replace(/@[\w-]+/g,t=>map.get(t)??t)
 const guided=videos.some(a=>a.timeline)
 const continuation=guided?'':'Continue the previous action naturally. '
 const action=replace(actionFor(j,i,continuation))
  +(guided?' Follow the timing, camera movement and action of this section of <Video 1>.':'')
 const positivePrompt=`subject_definitions:
${defs.join('\n')}

summary:
[reference generation${audio.length?' + audio reference':''}${pin?' + keyframe completion':''}] ${action}

retention_analysis:
${retain.join('\n')}

detailed_description:
[Shot 1] ${replace([j.personaText,j.identity].filter(Boolean).join(' '))} ${pin?"The shot's keyframe corresponds to "+pic+" at 0.04 seconds. Continue from this pose.":''} ${styled(action,j)}

overall_soundscape:
${sound.join(' ')} Keep ambient sound consistent with the described scene.

non_diegetic_music:
None unless requested.`
 return {...video,positivePrompt,
 ...(images.length?{referenceImage:images[0].file}:{}),...(images.length>1?{contextImages:images.slice(1).map(a=>a.file)}:{}),
 ...(audio.length?{referenceAudio:audio[0].file}:{}),...(audio.length>1?{referenceAudios:audio.slice(1).map(a=>a.file)}:{}),
 ...(videos.length?{referenceVideo:videos[0].file,referenceVideoDurations:videos.map(a=>a.seconds)}:{}),...(videos.length>1?{referenceVideos:videos.slice(1).map(a=>a.file)}:{})}
}
export const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
function expand(x,refs){
 if(typeof x==='string'&&/^@(image|video|audio)\d+$/.test(x)){
 const a=refs.find(a=>a.tag===x);if(!a)throw Error('Missing '+x);return a.file
 }
 if(Array.isArray(x))return x.map(v=>expand(v,refs))
 if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,expand(v,refs)]))
 return x
}
 
export async function render(j,i,client,frame,checkpoint,apiKey,cut){
 if(j.media==='text'){
 const r=await fetch('https://api.sogni.ai/v1/chat/completions',{method:'POST',headers:{...(typeof window==='undefined'?{Authorization:'Bearer '+apiKey}:{'api-key':apiKey}),'Content-Type':'application/json'},body:JSON.stringify({model:j.model,messages:[{role:'user',content:j.shots[0]}],billing_mode:'subscription',token_type:'spark',sogni_tools:false,stream:false})})
 const d=await r.json()
 if(!r.ok||!d.choices?.length)throw Error(d.error?.message||'Chat failed')
 return new Blob([d.choices[0].message.content],{type:'text/plain'})
 }
 if(j.mode==='workflow'){
 const api=client.workflows
 if(!j.remote){
 const plan=j.params
 const w=await api.start({input:workflowInput(j),workflowId:plan.workflowId,inputs:plan.inputs,mediaReferences:plan.mediaReferences,tokenType:'spark',billingMode:'subscription',idempotencyKey:j.uid,confirmCost:true})
 if(!w.workflowId)throw Error('No workflow ID returned')
 j.remote=w.workflowId;await checkpoint()
 }
 for(;;){
 const w=await api.get(j.remote)
 j.approval=null
 if(w.waitingReason==='cost_approval_required'||w.awaitingCostApproval){
 const v=w.billingPreview||w.preview||w.billingPreviews?.at(-1)
 if(v?.totalEstimatedCapacityUnits!=null){j.approval={totalEstimatedCapacityUnits:v.totalEstimatedCapacityUnits,tokenType:v.tokenType,validityUntil:v.validityUntil};await checkpoint()}
 }
 if(w.status==='completed'){
 const files=(w.artifacts||[]).filter(f=>f.url?.startsWith('https://'))
 if(!files.length)return new Blob([JSON.stringify(w,null,2)],{type:'application/json'})
 const f=files.findLast(x=>/video|mp4/i.test([x.type,x.mimeType,x.mediaType,x.url].join(' ')))||files.at(-1)
 const r=await fetch(f.url);if(!r.ok)throw Error('Artifact download failed')
 const b=await r.blob()
 return f.mimeType?new Blob([b],{type:f.mimeType}):b
 }
 if(!['queued','running','pending','processing'].includes(w.status))throw Error('Workflow '+j.remote+' · '+(w.waitingReason||w.status)+' · check Sogni before resuming.')
 await wait(6500)
 }
 }
 const p=j.mode==='single'?{...expand(j.params,j.refs),positivePrompt:j.singlePrompt||j.shots[0],modelId:j.model,type:j.media==='model'?'image':j.media,network:j.params.network||'fast',numberOfMedia:1,tokenType:'spark',billingMode:j.paid?'tokens':'subscription'}:await sequenceRequest(j,i,cut)
 if(j.mode==='single'&&['video','image'].includes(j.media))p.positivePrompt=styled(p.positivePrompt,j)
 if(j.mode==='sequence'&&Number.isSafeInteger(j.seeds?.[i])&&j.seeds[i]>=0)p.seed=j.seeds[i]
 if(i&&j.pin)p.keyframes=[{image:await frame(),frameIndex:1}]
 const project=await client.projects.create(p)
 j.projectId=project.id;await checkpoint()
 await project.waitForCompletion()
 const job=project.jobs[0]
 const blob=await job.getResultData()
 if(Number.isSafeInteger(job.seed)&&job.seed>=0)(j.seeds??=[])[i]=job.seed
 if(!blob?.size)throw Error('Empty result')
 return blob
}
export function extension(type,media){
 return {'text/plain':'txt','image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm','audio/mpeg':'mp3','audio/wav':'wav','application/json':'json','model/gltf-binary':'glb'}[type]||({image:'png',video:'mp4',audio:'mp3',model:'glb'}[media]||'bin')
}
