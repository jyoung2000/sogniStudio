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

async function asFile(blob,kind,name){
 if(!blob?.size||blob.size>limit[kind])throw Error('Invalid file size.')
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

async function inputFile({client,projectId,signal,kind,slot,value,max}){
 const url=typeof value==='string'?value:value?.downloadUrl||value?.url||value?.src||value?.data
 const contentType=value?.contentType||value?.mimeType
 const hint=typeof contentType==='string'&&contentType.startsWith(kind+'/')&&contentType.length<60?{contentType}:{}
 const read=async u=>asFile(u.startsWith('data:')?inline(u,kind,max):await readStorage(u,kind,signal,max),kind,slot)
 if(typeof url==='string'&&/^(https:\/\/|data:)/.test(url)){
  try{return await read(url)}catch{signal?.throwIfAborted()}
 }
 // Original reference slots are identified by the owning project and type.
 // Only output artifacts require imageId. H3 media use numbered input IDs.
 signal?.throwIfAborted()
 const p={jobId:projectId,...hint}
 if(kind==='image'){
  const imageId=value?.imageId||value?.id||(typeof value==='string'?value:null)
  const link=await client.projects.downloadUrl({...p,type:slot,...(validId(imageId)?{imageId}:{})})
  return read(link)
 }
 const type=kind==='video'?'referenceVideo':'referenceAudio'
 return read(await client.projects.mediaDownloadUrl({...p,type,...(slot!==type?{id:slot}:{})}))
}

// Project metadata may describe a reference as a URL, uploaded ID, a flag on
// the worker's keyFrame, or a typed entry in a media list.
function inputFields(get){
 const typed=new Map()
 for(const item of array(get('references','refs','mediaReferences','inputMedia')).slice(0,32)){
  const name=item?.slot||item?.type||item?.role
  if(typeof name==='string')typed.set(name,item)
 }
 return name=>{
  const src=get(name,name+'Url',name+'Id')||typed.get(name)||get('has'+name)
  if(!src)return
  const contentType=get(name+'ContentType')
  if(!contentType||typeof src==='object')return src
  return {contentType,...(typeof src==='string'&&validId(src)?{imageId:src}:{url:src})}
 }
}
export async function restoreInputs({client,projectId,get,model='',media,signal,restricted,params,prompt,warnings}){
 const field=inputFields(get),refs=[],missing=[],counts={image:0,video:0,audio:0}
 const h3=/minimax-h3.*_r2v/.test(model),control=/minimax-h3.*_v2v_controlnet/.test(model)
 const qwen=/qwen.*image.*edit/i.test(model)
 // Vendor URL-only context is a different API from uploaded image anchors.
 // Keep public stable URLs. Do not cache expiring signatures in job options.
 const vendor=/^(?:seedance|wan3|happywan|happyhorse)/i.test(model)
 if(vendor)for(const key of ['referenceImageUrls','referenceAudioUrls','referenceVideoUrls']){
  const urls=array(get(key))
  if(!urls.length)continue
  try{
   if(urls.length>50||urls.some(u=>typeof u!=='string'||/[?#]/.test(storageAddress(u))))throw Error()
   params[key]=urls.slice()
   warnings.push('Review the original public '+key+' in advanced settings.')
  }catch{warnings.push('Replace expired or private '+key+' in advanced settings.')}
 }
 let budget=192*MiB,rateLimited=false
 async function attach(kind,slot,value,optional=false){
  if(!value&&!optional)return
  signal?.throwIfAborted()
  let file
  if(!restricted&&!rateLimited&&budget>0){
   try{
    file=await inputFile({client,projectId,signal,kind,slot,value,max:Math.min(limit[kind],budget)})
    budget-=file.size
   }catch(e){
    signal?.throwIfAborted()
    if([401,403,429].includes(e?.status))rateLimited=true
   }
  }
  if(!file&&optional)return
  const tag='@'+kind+(++counts[kind])
  if(file)refs.push({kind,tag,file,name:file.name,role:role[kind]})
  else missing.push({kind,tag,name:slot})
  return tag
 }
 async function setImage(key,value,slot=key,optional=false){
  const tag=await attach('image',slot,value,optional)
  if(tag)params[key]=tag
 }
 const guide=field('startingImage')||field('guideImage')
 if(guide&&media!=='video')await setImage('startingImage',guide)
 const first=field('referenceImage')||field('firstFrame')||field('startImage')||(media==='video'&&guide)
 const end=field('referenceImageEnd')||field('lastFrameImage')||field('endImage')
 const context=array(get('contextImages','contextImageUrls','contextImageIds'))
 const list=vendor?[]:array(get('referenceImages','referenceImageUrls','imageReferences'))
 const asContext=media==='image'&&(qwen||!first)
 const images=context.length?context:asContext?list:list.slice(first?0:1)
 const head=first||(!asContext&&list[0])
 // Some older status records carry only the model ID. Try its documented
 // project slots, stopping at the first absent optional input. A failed
 // optional lookup must never create a fake reference.
 const infer=!head&&!images.length&&!field('contextImage1')&&!field('contextImage2')
 const keyframes=array(get('keyframes')).filter(frame=>Number.isInteger(frame?.frameIndex))
 const indices=array(get('keyframeFrameIndices'))
 const keyCount=Math.min(8,Math.max(keyframes.length,indices.length))
 const pictures=Array.from(prompt.matchAll(/<Picture\s+(\d+)>/gi),m=>Number(m[1])).slice(0,80)
 const pictureCount=h3?Math.min(9,Math.max(0,...pictures)-keyCount):0
 await setImage('referenceImage',head,'referenceImage',!head&&((infer&&h3)||/_((?:flf|flfa|ia|i)2v)(?:_|$)/.test(model)))
 await setImage('referenceImageEnd',end,'referenceImageEnd',!end&&/_(?:flf|flfa)2v(?:_|$)/.test(model))
 const offset=h3&&params.referenceImage?1:0
 const contexts=[]
 let tryNext=infer&&(qwen||h3)
 for(let slot=1+offset;slot<=(h3?9:qwen?3:16);slot++){
  const key='contextImage'+slot
  const value=images[slot-1-offset]||field(key)
  const expected=slot<=pictureCount||slot<=images.length+offset||slot<=Number(get('contextImageCount'))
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
  const frame=keyframes[i],frameIndex=frame?.frameIndex??indices[i]
  if(!Number.isInteger(frameIndex)||frameIndex<1)continue
  const slot='keyframeImage'+(i+1)
  const image=await attach('image',slot,frame?.image||field(slot)||true)
  if(!params.keyframes)params.keyframes=[]
  params.keyframes.push({frameIndex,image})
 }
 for(const kind of ['video','audio']){
  const base=kind==='video'?'referenceVideo':'referenceAudio'
  const main=field(base),others=array(vendor?get(base+'s'):get(base+'s',base+'Urls'))
  if(kind==='audio'&&field('referenceAudioIdentity')){
   params.referenceAudioIdentity=await attach(kind,base,field('referenceAudioIdentity'))
   continue
  }
  const values=main?[main,...others]:others
  const tags=[]
  let next=h3&&!values.length&&!field(base+'1')
  for(let i=1;i<=(h3?3:1);i++){
   const slot=h3?base+i:base
   const value=values[i-1]||field(slot)
   const required=h3&&new RegExp('<'+kind+'\\s+'+i+'>','i').test(prompt)
   const probe=next||(kind==='video'&&i===1&&/_v2v(?:_|$)/.test(model))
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
 if(!counts.image&&!counts.video&&(h3||qwen||/_(?:flf|flfa|ia|i|v)2v(?:_|$)/.test(model)))
  warnings.push('The original visual references were unavailable. Add them before rendering.')
 return {refs,missing}
}
