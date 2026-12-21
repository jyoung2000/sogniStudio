import {imageReferenceSpec} from './image-references.mjs'
import {restricted as blocked} from './history-media.js'
// Request signed links from Sogni by *input* slot, independently from the
// completed render. The signed host can change. Never send credentials,
// redirects, local requests or API headers to storage.
const MiB=1024*1024
const limit={image:32*MiB,video:128*MiB,audio:32*MiB}
const array=x=>Array.isArray(x)?x:[]
const validId=x=>typeof x==='string'&&/^[\w-]{1,150}$/.test(x)
const role={image:'Character A',audio:'Audio',video:'Motion'}

function storageAddress(value){
 const u=new URL(value)
 const host=u.hostname.toLowerCase().replace(/\.$/,'')
 if(u.protocol!=='https:'||u.username||u.password||u.port||!host.includes('.')||
   host==='api.sogni.ai'||u.origin===globalThis.location?.origin||
   /^(?:[\d.]+|\[.*\])$/.test(host)||/(^|\.)(?:localhost|local|internal|lan|home\.arpa)$/.test(host))
  throw Error('Invalid storage link.')
 return value
}
export async function readStorage(value,kind,signal,remaining=limit[kind]){
 signal?.throwIfAborted()
 const url=storageAddress(value),max=Math.min(limit[kind],remaining)
 if(!(max>0))throw Error('File limit reached.')
 const controller=new AbortController(),abort=()=>controller.abort()
 const timeout=setTimeout(abort,30000)
 signal?.addEventListener('abort',abort,{once:true})
 try{
  const response=await fetch(url,{credentials:'omit',redirect:'error',cache:'no-store',
   referrerPolicy:'no-referrer',signal:controller.signal})
  const type=(response.headers.get('Content-Type')||'').split(';')[0].toLowerCase()
  if(!response.ok||Number(response.headers.get('Content-Length'))>max||
   (type&&!type.startsWith(kind+'/')&&!['application/octet-stream','binary/octet-stream'].includes(type))){
   await response.body?.cancel()
   throw Error('Reference unavailable.')
  }
  const reader=response.body.getReader(),chunks=[]
  let size=0
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   size+=value.byteLength
   if(size>max){await reader.cancel();throw Error('File limit reached.')}
   chunks.push(value)
  }
  return new Blob(chunks,{type})
 }finally{
  clearTimeout(timeout)
  signal?.removeEventListener('abort',abort)
 }
}

export async function asFile(blob,kind,name,local=false){
 if(!blob?.size||blob.size>(local&&kind==='video'?512*MiB:limit[kind]))throw Error('Invalid file size.')
 const b=new Uint8Array(await blob.slice(0,16).arrayBuffer())
 const header=String.fromCharCode(...b)
 const formats={
  image:header.startsWith('\x89PNG\r\n\x1a\n')?'png':header.startsWith('\xff\xd8\xff')?'jpeg':
   header.startsWith('RIFF')&&header.slice(8,12)==='WEBP'?'webp':header.startsWith('GIF8')?'gif':null,
  video:header.slice(4,8)==='ftyp'?(header.slice(8,12)==='qt  '?'quicktime':'mp4'):
   header.startsWith('\x1a\x45\xdf\xa3')?'webm':null,
  audio:header.startsWith('RIFF')&&header.slice(8,12)==='WAVE'?'wav':header.startsWith('fLaC')?'flac':
   header.startsWith('ID3')||b[0]===255&&(b[1]&224)===224?'mpeg':header.slice(4,8)==='ftyp'?'mp4':null
 }
 const type=formats[kind]
 if(!type)throw Error('Invalid media format.')
 const ext=({jpeg:'jpg',quicktime:'mov',mpeg:'mp3'})[type]||(kind==='audio'&&type==='mp4'?'m4a':type)
 return new File([blob],name+'.'+ext,{type:kind+'/'+type})
}
function inline(url,kind,max){
 const prefix=url.slice(0,64).match(/^data:(image|audio|video)\/[\w+.-]+;base64,/i)
 if(!prefix||prefix[1]!==kind||url.length>max*1.34+100)throw Error('Invalid inline media.')
 const data=atob(url.slice(prefix[0].length))
 return new Blob([Uint8Array.from(data,c=>c.charCodeAt(0))])
}

const normalize=name=>String(name??'').replace(/[_ -]/g,'').toLowerCase()
function descriptor(value){
 const d=Object.create(null)
 if(value&&typeof value==='object')for(const [key,v] of Object.entries(value))d[normalize(key)]=v
 return d
}
function address(value){
 const data=descriptor(value)
 return typeof value==='string'?value:data.downloadurl||data.signedurl||data.url||data.src||data.datauri||data.data
}

export async function inputFile({client,projectId,signal,kind,slot,value,max,getSourceResult,archiveRead}){
 const url=address(value),d=descriptor(value)
 const contentType=d.contenttype||d.mimetype
 const hint=typeof contentType==='string'&&contentType.startsWith(kind+'/')&&contentType.length<60?{contentType}:{}
 const read=async u=>{
  if(typeof u!=='string')throw Error('Invalid reference link.')
  if(archiveRead)return archiveRead(u)
  return asFile(u.startsWith('data:')?inline(u,kind,max):await readStorage(u,kind,signal,max),kind,slot)
 }
 // Use an explicit source upload's coordinates when present. Never use a
 // worker's ID, a result URL, or a saved-upload ID as the owner of an input.
 signal?.throwIfAborted()
 const owner=d.projectid||d.jobid||d.uploadjobid||d.sourceprojectid
 if(owner!=null&&!validId(owner))throw Error('Invalid reference owner.')
 const p={jobId:owner||projectId,...hint}
 // A previously generated result is eligible only when the input descriptor
 // itself links the source project and the exact completed artifact.
 const output=d.renderid||d.outputid||d.sourcerenderid||d.sourceoutputid||(d.type==='complete'&&(d.imageid||d.id))
 if(output||d.type==='complete'){
  if(!owner||owner===projectId||!validId(output))throw Error('Invalid source artifact.')
  if(getSourceResult){
   try{
    const local=await getSourceResult(owner,output)
    signal?.throwIfAborted()
    if(local?.size&&local.size<=max)return await asFile(local,kind,slot)
   }catch{signal?.throwIfAborted()}
  }
 }
 if(typeof url==='string'&&/^(https:\/\/|data:)/.test(url)){
  try{return await read(url)}catch{signal?.throwIfAborted()}
 }
 signal?.throwIfAborted()
 if(output){
  return read(kind==='image'?await client.projects.downloadUrl({...p,type:'complete',imageId:output}):
   await client.projects.mediaDownloadUrl({...p,type:'complete',id:output}))
 }
 if(kind==='image'){
  const imageId=d.imageid||d.id||(typeof value==='string'?value:null)
  const type=owner&&/^(startingImage|cnImage|referenceImage(?:End)?|referenceMask|contextImage(?:[1-9]|1[0-6])|keyframeImage[1-8])$/.test(d.type)?d.type:slot
  return read(await client.projects.downloadUrl({...p,type,...(validId(imageId)&&imageId!==type?{imageId}:{})}))
 }
 const type=kind==='video'?'referenceVideo':'referenceAudio'
 const id=owner&&new RegExp('^'+type+'[1-3]$').test(d.id)?d.id:slot!==type?slot:undefined
 return read(await client.projects.mediaDownloadUrl({...p,type,...(id?{id}:{})}))
}

// Preserve explicit slot numbers. Untyped lists of known media kinds still
// carry a stable per-kind order, even when images, videos and audio are mixed.
function inputFields(get){
 const typed=new Map(),grouped={image:[],video:[],audio:[]}
 const inputs=get('references','refs','mediaReferences','inputMedia','inputAssets','inputFiles')
 for(const [name,item] of Object.entries(inputs||{}).slice(0,64)){
  if(!item)continue
  const d=descriptor(item)
  const type=normalize(d.kind||d.mediatype||d.type||d.contenttype||d.mimetype).split('/')[0]
  const slot=[d.slot,d.role,d.inputtype,d.type,!d.kind&&d.id,name].map(normalize)
   .find(k=>/^(?:(?:starting|guide|context|cn|keyframe)image|reference(?:image(?:end)?|audio(?:identity)?|video|mask))\d*$/.test(k))
  if(slot)typed.set(slot,item)
  else if(Array.isArray(inputs)&&Object.hasOwn(grouped,type))grouped[type].push(item)
 }
 function field(name){
  const url=get(name+'Url',name+'DownloadUrl',name+'SignedUrl')
  const id=get(name+'Id'),jobId=get(name+'JobId')
  const contentType=get(name+'ContentType',name+'MimeType')
  const src=get(name)||typed.get(normalize(name))||url||id||jobId||get('has'+name)||contentType
  if(!src||src==='false')return
  if(!url&&!id&&!jobId&&!contentType)return src
  return {contentType,jobId,id,...(typeof src==='object'?src:
    typeof src==='string'&&validId(src)&&src!==jobId?{id:src}:{url:src}),...(url?{url}:{})}
 }
 return {field,grouped}
}
export async function restoreInputs({client,projectId,renderId,archived,archiveInput,recoverInput,getSourceResult,get,model='',media,signal,restricted,params,prompt,warnings}){
 const {field:provided,grouped}=inputFields(get),refs=[],missing=[],counts={image:0,video:0,audio:0}
 const field=name=>provided(name)||(!restricted&&archived?.slots.get(name)?true:undefined)
 const h3=/minimax-h3.*_r2v/.test(model),control=/minimax-h3.*_v2v_controlnet/.test(model)
 const spec=media==='image'?imageReferenceSpec(model):undefined
 const edit=spec?.field==='contextImages'||/qwen.*image.*edit/i.test(model)
 // Vendor URL-only context is a different API from uploaded image anchors.
 // Keep public stable URLs. Do not cache expiring signatures in job options.
 const vendor=/^(?:seedance|wan3|happywan|happyhorse)/i.test(model)
 let budget=192*MiB,rateLimited=false
 if(vendor)for(const key of ['referenceImageUrls','referenceAudioUrls','referenceVideoUrls']){
  const urls=array(get(key))
  const kind=key.slice(9,-4).toLowerCase()
  if(archiveInput){
   for(const [i,url] of urls.slice(0,50).entries()){
    if(!restricted&&typeof url==='string'&&/^https:\/\//i.test(url))
     await archiveInput({projectId,renderId,kind,slot:key+':'+i,value:url,optional:false})
   }
   continue
  }
  const indices=[...archived?.slots.keys()||[]].filter(slot=>slot.startsWith(key+':')).map(slot=>Number(slot.split(':')[1]))
   .filter(i=>Number.isSafeInteger(i)&&i>=0&&i<50)
  if(indices.length&&!restricted){
   const tags=[]
   for(let i=0;i<Math.max(Math.min(urls.length,50),Math.max(...indices)+1);i++){
    const slot=key+':'+i
    if(!indices.includes(i)&&typeof urls[i]==='string'&&!/[?#]/.test(urls[i])){
     try{tags.push(storageAddress(urls[i]));continue}catch{}
    }
    tags.push(await attach(kind,slot,urls[i]||true))
   }
   params[key]=tags
   warnings.push('Sogni will receive the restored files when you run this job.')
   continue
  }
  if(!urls.length)continue
  try{
   if(urls.length>50||urls.some(u=>typeof u!=='string'||/[?#]/.test(storageAddress(u))))throw Error()
   params[key]=urls.slice()
   warnings.push('Review the original public '+key+' in advanced settings.')
  }catch{warnings.push('Replace expired or private '+key+' in advanced settings.')}
 }
 async function attach(kind,slot,value,optional=false){
  if(!value&&!optional)return
  signal?.throwIfAborted()
  const allowed=!restricted&&!blocked(value)&&!blocked(value?.result)
  // A background worker streams to private storage. Only emit the tag
  // needed to preserve SDK slot order here, never load the file into the UI.
  if(archiveInput){
   const hit=allowed&&await archiveInput({projectId,renderId,kind,slot,value,optional})
   if(!hit&&optional)return
   return '@'+kind+(++counts[kind])
  }
  let file=allowed&&archived?await archived.read(kind,slot):null
  if(!file&&allowed&&budget>0){
   try{
    const max=Math.min(limit[kind],budget)
    const read=async()=>{
     signal?.throwIfAborted()
     if(rateLimited)throw Error('Further remote lookups disabled.')
     if(slot.includes(':'))return asFile(await readStorage(value,kind,signal,max),kind,slot.replace(':','-'))
     return inputFile({client,projectId,signal,kind,slot,value,max,getSourceResult})
    }
    const blob=recoverInput?await recoverInput({projectId,renderId,kind,slot,value,read}):await read()
    signal?.throwIfAborted()
    if(!blob||blob.size>max)throw Error('File limit reached.')
    file=recoverInput?await asFile(blob,kind,slot):blob
    budget-=file.size
   }catch(e){
    signal?.throwIfAborted()
    if([401,429].includes(e?.status))rateLimited=true
   }
  }
  if(!file&&optional)return
  const tag='@'+kind+(++counts[kind])
  if(file)refs.push({kind,tag,file,name:file.name,role:role[kind],sourceSlot:slot})
  else missing.push({kind,tag,name:slot})
  return tag
 }
 async function setImage(key,value,slot=key,optional=false){
  const tag=await attach('image',slot,value,optional)
  if(tag)params[key]=tag
 }
 const guide=field('startingImage')||field('guideImage')
 const source=field('sourceImage')||field('inputImage')||field('initImage')
 const first=field('referenceImage')||field('firstFrame')||field('firstFrameImage')||field('startImage')
 const end=field('referenceImageEnd')||field('lastFrameImage')||field('lastFrame')||field('endImage')
 const context=array(get('contextImages','contextImageUrls','contextImageIds'))
 const list=vendor?[]:array(get('referenceImages','referenceImageUrls','imageReferences'))
 const ordered=list.length?list:grouped.image
 const useGuide=media==='image'&&spec?.field==='startingImage'
 const primary=useGuide?guide||source||first||ordered[0]:guide
 if(media!=='video'&&(primary||useGuide&&spec.min))
  await setImage('startingImage',primary,'startingImage',!primary)
 const orderedContext=media==='image'||h3&&field('contextImage1')
 const head=useGuide?null:media==='video'?first||guide||source||field('referenceImage1')||
  (!orderedContext&&ordered[0]):first
 const images=context.length?context:useGuide?[]:orderedContext?ordered:ordered.slice(head&&head!==ordered[0]?0:1)
 const asContext=edit&&!head?(source||field('contextImage')||field('referenceImage1')):null
 // Missing flags are common on older account summaries. Probe only the
 // project's model-specific slots, stopping at the first absent optional
 // file. Explicit false flags and successful guide bindings take precedence.
 const infer=!head&&!images.length&&!asContext&&!primary&&!field('contextImage1')&&!field('contextImage2')
 const keyframes=array(get('keyframes')).filter(frame=>Number.isInteger(frame?.frameIndex??frame?.frame_index))
 const indices=array(get('keyframeFrameIndices'))
 const keyCount=Math.min(8,Math.max(keyframes.length,indices.length))
 const pictures=Array.from(prompt.matchAll(/<Picture\s+(\d+)>/gi),m=>Number(m[1])).slice(0,80)
 const pictureCount=h3?Math.min(9,Math.max(0,...pictures)-keyCount):0
 const imageVideo=/_(?:flf|flfa|ia|i)2v(?:_|$)/.test(model)
 await setImage('referenceImage',head,'referenceImage',!head&&get('hasReferenceImage')!==false&&((infer&&h3)||imageVideo))
 await setImage('referenceImageEnd',end,'referenceImageEnd',!end&&get('hasReferenceImageEnd')!==false&&/_(?:flf|flfa)2v(?:_|$)/.test(model))
 // Socket accepts both referenceImage and contextImage1 on older H3 jobs.
 // The current SDK normally offsets the first context upload to slot 2.
 const offset=h3&&params.referenceImage&&!field('contextImage1')?1:0
 const count=Number(get('contextImageCount','numContextImages'))||0
 const contexts=[]
 let tryNext=infer&&(edit||h3)&&!count
 for(let slot=1+offset;slot<=(h3?9:edit?spec?.max||3:16);slot++){
  const key='contextImage'+slot
  const value=images[slot-1-offset]||field(key)||(slot===1&&asContext)||field('referenceImage'+slot)
  const expected=slot<=pictureCount||slot<=images.length+offset||slot<=count+offset
  if(!value&&get('has'+key)===false){tryNext=false;continue}
  if(!value&&!expected&&!tryNext)continue
  const tag=await attach('image',key,value||expected,!value&&!expected&&tryNext)
  if(tag)contexts.push(tag)
  else tryNext=false
 }
 if(contexts.length)params.contextImages=contexts
 const cn=get('controlNet')||array(get('currentControlNetsJob','currentControlNets'))[0]
 const cnImage=cn?.image||cn?.imageUrl||field('cnImage')||cn?.hasImage
 if(cnImage&&params.controlNet)params.controlNet.image=await attach('image','cnImage',cnImage)
 const mask=field('referenceMask')||field('gptImageMask')
 if(mask)await setImage(media==='image'?'gptImageMask':'referenceMask',mask,'referenceMask')
 for(let i=0;i<keyCount;i++){
  const frame=keyframes[i],frameIndex=frame?.frameIndex??frame?.frame_index??indices[i]
  if(!Number.isInteger(frameIndex)||frameIndex<1)continue
  const slot='keyframeImage'+(i+1)
  const image=await attach('image',slot,frame?.image||frame?.imageUrl||field(slot)||true)
  if(!params.keyframes)params.keyframes=[]
  params.keyframes.push({frameIndex,image})
 }
 for(const kind of ['video','audio']){
  const base=kind==='video'?'referenceVideo':'referenceAudio'
  const main=field(base)||field(kind==='video'?'sourceVideo':'sourceAudio')
  const others=array(vendor?get(base+'s'):get(base+'s',base+'Urls',base+'Ids'))
  if(kind==='audio'&&field('referenceAudioIdentity')){
   params.referenceAudioIdentity=await attach(kind,base,field('referenceAudioIdentity'))
   continue
  }
  const values=main?[main,...others]:others.length?others:grouped[kind]
  const numbered=h3&&!(kind==='video'&&/prism/.test(model)&&get('extendOutput'))
  const known=Number(get(base+'Count'))||0
  const tags=[]
  let next=numbered&&!values.length&&!field(base+'1')&&!known
  for(let i=1;i<=(numbered?3:1);i++){
   const slot=numbered?base+i:base
   const value=values[i-1]||field(slot)
   if(!value&&get('has'+slot)===false){next=false;continue}
   const required=i<=known||h3&&new RegExp('<'+kind+'\\s+'+i+'>','i').test(prompt)
   const probe=next||(i===1&&(kind==='video'?/_v2v(?:_|$)/:/_(?:a|ia|flfa|s)2v(?:_|$)/).test(model))
   if(!value&&!required&&!probe)continue
   const tag=await attach(kind,slot,value||required,!value&&!required&&probe)
   if(tag)tags.push(tag)
   else next=false
  }
  if(tags.length)params[base]=tags[0]
  if(tags.length>1)params[base+'s']=tags.slice(1)
  if(tags.length&&kind==='video'&&h3){
   const durations=tags.map((_,i)=>Number(get('referenceVideoDurations')?.[i]??get('referenceVideo'+(i+1)+'DurationSeconds')))
   if(durations.every(d=>d>0&&d<=15)){
    params.referenceVideoDurations=durations
    for(const a of refs)if(a.kind==='video')a.seconds=durations[tags.indexOf(a.tag)]
   }
  }
 }
 if(control)for(const [key,slot] of [['referenceMaskVideo','referenceVideo2'],['controlVideo','referenceVideo3']]){
  const value=field(key)||field(slot)
  if(value)params[key]=await attach('video',slot,value)
 }
 if(rateLimited)warnings.push('Sogni limited file access. Try again later.')
 if(!counts.image&&!counts.video&&(h3||spec?.min||/_(?:flf|flfa|ia|i|v)2v(?:_|$)/.test(model)))
  warnings.push('The original visual references were unavailable. Add them before rendering.')
 return {refs,missing}
}
