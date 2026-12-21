// Recover editable values from embedded generation notes. Treat every byte as
// untrusted: no external lookups, file references, workflow execution or raw
// object merges. Skip encoded pixels/frames and bound all metadata decoding.
import {timingFields} from './history-seconds.mjs'
const limit=512*1024
const utf8=new TextDecoder()
function text(bytes){
 try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
 catch{return new TextDecoder('windows-1252').decode(bytes)}
}
const id=s=>s.toLowerCase().replace(/[^a-z0-9]/g,'')
const fields=new Map()
for(const [name,...aliases] of [
 ['positivePrompt','positive','prompt','promptText','textPrompt','mainPrompt','originalPrompt','userPrompt','expandedPrompt'],
 ['negativePrompt','negative','negativeText'],['stylePrompt'],['modelId','model'],
 ['width','imageWidth','outputWidth'],['height','imageHeight','outputHeight'],['steps','stepCount','samplingSteps','numInferenceSteps'],
 ['guidance','guidanceScale','cfg','cfgScale'],['seed','seedUsed','noiseSeed','randomSeed'],
 ...Object.entries(timingFields).map(([key,aliases])=>[key,...aliases]),
 ['sampler','samplerName','comfySampler'],['scheduler','comfyScheduler'],['network'],['sizePreset','sizePresetId'],
 ['startingImageStrength','guideImageStrength'],['denoiseStrength','denoisingStrength'],['controlNet'],['shift'],['loras'],['loraStrengths'],
 ['generateAudio'],['outputFormat'],['ratio','aspectRatio'],['upscaleResolution'],['keyframeFrameIndices'],
 ['contextImageCount','numContextImages'],['referenceVideoCount'],['referenceAudioCount']
])for(const alias of [name,...aliases])fields.set(id(alias),name)
// Presence hints allow a fresh *project-owned* input lookup. The only
// transferable value for each enumerated slot is a boolean.
const inputHints=new Set()
for(const [name,count] of [['ContextImage',16],['ReferenceVideo',3],['ReferenceAudio',3],
 ['KeyframeImage',8],['StartingImage',0],['ReferenceImage',9],['ReferenceImageEnd',0],
 ['ReferenceAudioIdentity',0],['ReferenceMask',0],['GuideImage',0],['CnImage',0]]){
 for(let n=0;n<=count;n++){
  const key='has'+name+(n||'')
  fields.set(id(key),key)
  inputHints.add(key)
 }
}
const containers=new Set(['sogni','sogniai','sognimetadata','settings','generation','generationsettings',
 'generationparameters','metadata','request','jobrequest','project','job','data','params','parameters',
 'projectparams','generationparams','recipe','input','inputs','arguments','prompts','image','video','options','workflow','dimensions','prompt','config','extra','comment'])
const modes=new Set(['network','sampler','scheduler','sizePreset','modelId','outputFormat'])
const token=x=>typeof x==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.+ -]{0,160}$/.test(x)
function put(out,k,v){
 const key=fields.get(k)
 if(!key||out[key]!=null)return
 if(key.endsWith('Prompt')){
  if(typeof v==='string'&&v.trim()&&v.length<=65536&&!v.includes('\0'))out[key]=v
 }else if(key==='ratio'){
  if(typeof v==='string'&&/^\d{1,3}:\d{1,3}$/.test(v))out[key]=v
 }else if(key==='keyframeFrameIndices'){
  if(Array.isArray(v)&&v.length>0&&v.length<=8&&v.every(x=>Number.isInteger(x)&&x>=1&&x<=65536))out[key]=v.slice()
 }else if(key.endsWith('Count')){
  if(Number.isInteger(v)&&v>=0&&v<=(key==='contextImageCount'?16:3))out[key]=v
 }else if(key==='controlNet'){
  if(!token(v?.name))return
  const c={name:v.name}
  if(Number.isFinite(v.strength)&&v.strength>=0&&v.strength<=2)c.strength=v.strength
  if(typeof v.preserveAudio==='boolean')c.preserveAudio=v.preserveAudio
  out[key]=c
 }else if(key==='loras'||key==='loraStrengths'){
  const valid=key==='loras'?token:n=>Number.isFinite(n)&&Math.abs(n)<=10
  if(Array.isArray(v)&&v.length>0&&v.length<=32&&v.every(valid))out[key]=[...v]
 }else if(key==='generateAudio'||inputHints.has(key)){
  if(typeof v==='boolean')out[key]=v
 }else if(modes.has(key)){
  if(key==='modelId'&&v?.id)v=v.id
  if(token(v))out[key]=v
 }else{
  if(typeof v==='string'&&/^-?\d{1,16}(?:\.\d+)?$/.test(v.trim()))v=Number(v)
  if(!Number.isFinite(v)||v<0||v>Number.MAX_SAFE_INTEGER)return
  if(['steps','width','height','frames','seed'].includes(key)&&!Number.isInteger(v))return
  if(key!=='seed'&&v>(key==='durationMs'?65536000:65536))return
  out[key]=v
 }
}

// Only follow the sampler's linked text/latent nodes. A saved graph can
// contain many unrelated text fields (e.g. titles, filenames and previews).
function comfy(graph,out){
 for(const node of Object.values(graph)){
  if(!/^KSampler(?:Advanced)?$/i.test(node?.class_type))continue
  const a=node.inputs
  if(!a)continue
  const source=ref=>Array.isArray(ref)&&['string','number'].includes(typeof ref[0])?graph[ref[0]]?.inputs:null
  for(const key of ['positive','negative']){
   const input=source(a[key])
   put(out,key,input?.text??input?.text_g)
  }
  for(const key of ['seed','noise_seed','cfg','sampler_name','scheduler','steps'])put(out,id(key),a[key])
  const latent=source(a.latent_image)
  for(const key of ['width','height','frames'])put(out,key,latent?.[key])
  break
 }
}

function notes(out){
 let visited=0
 function read(key,value,depth=0){
  if(value==null||depth>8||++visited>8192)return
  const k=id(key)
  if(k==='keyframes'&&Array.isArray(value)){
   const a=value[0]
   if(!a||a.frameIndex!=null)return
   // Sogni puts raw worker settings in keyFrames[0]. Modern Comfy
   // and legacy Forge workers use different sampler/scheduler names.
   put(out,'sampler',a.comfySampler??(a.timeStepSpacing?a.scheduler:null))
   put(out,'scheduler',a.comfyScheduler??a.timeStepSpacing)
   if(a.hasStartingImage===true&&Number.isFinite(a.strength)&&a.strength>=0&&a.strength<=1){
    put(out,'startingimagestrength',Number((1-a.strength).toFixed(8)))
   }
   return read('settings',a,depth+1)
  }
  if(typeof value==='object'&&!Array.isArray(value)){
   put(out,k,value)
   if(!containers.has(k)&&depth>1&&!k.includes('sogni'))return
   if(k==='prompt'||depth<=1)comfy(value,out)
   // Explicit positivePrompt wins over a provider's fallback "prompt".
   put(out,'positiveprompt',value.positivePrompt)
   for(const [name,v] of Object.entries(value)){
    if(visited>8192)break
    read(name,v,depth+1)
   }
   return
  }
  if(typeof value!=='string')return put(out,k,value)
  const s=value.replaceAll('\0','').trim()
  if(!s)return
  if(s.startsWith('{')||/^sogni[\w .-]*:\s*\{/i.test(s)){
   try{return read(key,JSON.parse(s.slice(s.indexOf('{'))),depth+1)}catch{}
   if(!fields.has(k))return
  }
  if(k==='size'||k==='resolution'){
   const match=s.match(/^(\d{1,5})\s*[x×]\s*(\d{1,5})$/i)
   if(match){put(out,'width',match[1]);put(out,'height',match[2])}
  }
  if(depth===0||k==='parameters'){
   // A1111-style parameters can occur in EXIF, PNG comments, and MP4 notes.
   const parts=s.split(/(?:^|\r?\n)Steps:\s*/i,2)
   if(parts.length===2){
    const [main,negative]=parts[0].split(/(?:^|\r?\n)Negative prompt:\s*/i,2)
    put(out,'positiveprompt',main.replace(/^(?:Positive )?Prompt:\s*/i,''))
    put(out,'negativeprompt',negative)
    for(const pair of ('Steps: '+parts[1]).split(',',64)){
     const colon=pair.indexOf(':')
     if(colon>0)read(pair.slice(0,colon),pair.slice(colon+1).trim(),depth+1)
    }
    return
   }
  }
  put(out,k,s)
 }
 return read
}

async function inflate(bytes,max){
 if(!globalThis.DecompressionStream)return
 // Feed small slices so a highly compressible input cannot inflate the
 // entire chunk before the output limit is checked.
 let at=0
 const stream=new ReadableStream({pull(controller){
  if(at>=bytes.length)return controller.close()
  controller.enqueue(bytes.subarray(at,at+1024))
  at+=1024
 }}).pipeThrough(new DecompressionStream('deflate'))
 const reader=stream.getReader(),parts=[]
 let size=0
 try{
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   size+=value.length
   if(size>max)return
   parts.push(value)
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer())
 }finally{await reader.cancel().catch(()=>{})}
}
const view=bytes=>new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
function exif(bytes,read){
 if(utf8.decode(bytes.subarray(0,6))==='Exif\0\0')bytes=bytes.subarray(6)
 const d=view(bytes),little=d.getUint16(0)===0x4949
 const u16=i=>d.getUint16(i,little),u32=i=>d.getUint32(i,little)
 if(u16(2)!==42)return
 let remaining=1024,quota=limit
 function directory(start,root){
  const n=Math.min(512,u16(start))
  for(let i=0;i<n&&--remaining>0;i++){
   const p=start+2+i*12,tag=u16(p)
   if(root&&tag===0x8769){directory(u32(p+8),false);continue}
   if(![0x010e,0x9286,0x9c9c].includes(tag)||![1,2,7].includes(u16(p+2)))continue
   const size=u32(p+4),offset=size<=4?p+8:u32(p+8)
   if(!size||offset+size>bytes.length||(quota-=size)<0)continue
   let value=bytes.subarray(offset,offset+size),unicode=tag===0x9c9c
   if(tag===0x9286){
    const prefix=utf8.decode(value.subarray(0,8))
    unicode=prefix==='UNICODE\0'
    if(unicode||prefix==='ASCII\0\0\0')value=value.subarray(8)
   }
   const be=value[0]===0xfe||value[0]===0
   read('comment',unicode?new TextDecoder(be?'utf-16be':'utf-16le').decode(value):text(value))
  }
 }
 directory(u32(4),true)
}
function xmp(bytes,read){
 // No XML document or external entity loading. Limit parsing to simple
 // generation attributes and text nodes containing an embedded object.
 const decode=s=>s.replaceAll('&quot;','"').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&')
 const xml=utf8.decode(bytes)
 for(const match of xml.matchAll(/(?:sogni|exif):([\w.-]+)="([^"]*)"/gi))read(match[1],decode(match[2]))
 for(const match of xml.matchAll(/<([\w:.-]{1,64})(?:\s[^<>]*)?>([^<>]+)</g)){
  const val=decode(match[2]).trim()
  if(val.startsWith('{')||/^sogni:/i.test(match[1])||val.includes('\nSteps:'))read(match[1].split(':').pop(),val)
 }
}

export async function readMetadata(blob){
 const out={}
 if(!(blob instanceof Blob)||blob.size<8)return out
 const read=notes(out)
 let budget=4*limit,headers=2048,compressed=8
 async function bytes(offset,n){
  if(n<0||n>limit||offset<0||offset+n>blob.size||(budget-=n)<0)throw Error('Invalid metadata')
  return new Uint8Array(await blob.slice(offset,offset+n).arrayBuffer())
 }
 async function pngText(type,b){
  const zero=b.indexOf(0)
  if(zero<=0||zero>79)return
  const name=text(b.subarray(0,zero))
  let p=zero+1
  const zipped=type==='zTXt'||(type==='iTXt'&&b[p]===1)
  if(type==='zTXt')p++
  if(type==='iTXt'){
   p+=2
   for(let i=0;i<2;i++){
    p=b.indexOf(0,p)+1
    if(!p)return
   }
  }
  let data=b.subarray(p)
  if(zipped){
   if(--compressed<0)return
   data=await inflate(data,Math.min(budget,limit))
   if(!data)return
   budget-=data.length
  }
  if(name==='XML:com.adobe.xmp')xmp(data,read)
  else read(name,text(data))
 }
 async function image(kind,at){
  while(at+8<=blob.size&&--headers>0){
   const head=await bytes(at,8),d=view(head)
   const jpeg=kind==='jpeg',webp=kind==='webp'
   let type,size
   if(jpeg){
    if(head[0]!==255||head[1]===0xda||head[1]===0xd9)return
    if(head[1]===255){at++;continue}
    type=head[1]===0xe1?'APP1':head[1]===0xfe?'COM':''
    size=d.getUint16(2)-2
    at+=4
   }else{
    type=utf8.decode(webp?head.subarray(0,4):head.subarray(4))
    if(type==='IEND')return
    size=webp?d.getUint32(4,true):d.getUint32(0)
    at+=8
   }
   if(size<0||at+size>blob.size)return
   if(size<=limit&&['APP1','COM','tEXt','zTXt','iTXt','eXIf','EXIF','XMP '].includes(type)){
    const b=await bytes(at,size)
    try{
     if(type==='COM')read('comment',text(b))
     else if(type==='XMP '||type==='APP1'&&b[0]!==69)xmp(b,read)
     else if(['APP1','eXIf','EXIF'].includes(type))exif(b,read)
     else await pngText(type,b)
    }catch{} // A single malformed ancillary block need not hide other notes.
   }
   at+=size+(webp?size%2:jpeg?0:4)
  }
 }
 // ISO BMFF tags: QuickTime/iTunes comment atoms, custom freeform values
 // and indexed mdta tags (FFmpeg -movflags use_metadata_tags).
 async function boxes(start,end,path=[],keys=[]){
  if(path.length>8)return
  let parent=path.at(-1)
  for(let pos=start;pos+8<=end&&--headers>0;){
   const b=await bytes(pos,8),d=view(b)
   let size=d.getUint32(0)||end-pos,p=pos+8
   if(size===1){
    size=Number(view(await bytes(p,8)).getBigUint64(0))
    p+=8
   }
   if(size<p-pos||size>end-pos)return
   pos+=size
   const name=String.fromCharCode(...b.subarray(4))
   if(name==='mvhd'&&parent==='moov'&&pos-p>=20){
    // ISO BMFF movie duration uses a movie-wide timescale in both versions.
    const movie=view(await bytes(p,Math.min(32,pos-p))),version=movie.getUint8(0)
    if(version===0||version===1&&movie.byteLength>=32){
     const scale=movie.getUint32(version?20:12)
     const ticks=version?Number(movie.getBigUint64(24)):movie.getUint32(16)
     if(scale&&Number.isSafeInteger(ticks)&&ticks!==0xffffffff&&ticks/scale>=.001&&ticks/scale<=65536)
      out.movieSeconds=ticks/scale
    }
   }else if(name==='keys'&&parent==='meta'&&pos-p<=limit){
    const data=await bytes(p,pos-p),k=view(data)
    for(let a=8;a+8<=data.length&&keys.length<128;){
     const n=k.getUint32(a)
     if(n<8||a+n>data.length)break
     keys.push(n<=512?text(data.subarray(a+8,a+n)).split('.').pop():'')
     a+=n
    }
   }else if(parent==='ilst'){
    const label=keys[d.getUint32(4)-1]||name
    await boxes(p,pos,[...path,label])
   }else if(name==='data'&&path.at(-2)==='ilst'&&pos-p>8&&pos-p<=limit){
    const data=await bytes(p,pos-p)
    read(parent,data[3]===2?new TextDecoder('utf-16be').decode(data.subarray(8)):text(data.subarray(8)))
   }else if(name==='name'&&parent==='----'&&pos-p>4&&pos-p<256){
    parent=text(await bytes(p+4,pos-p-4))
   }else if(['moov','udta','meta','ilst','trak'].includes(name)){
    await boxes(p+(name==='meta'?4:0),pos,[...path,name],name==='meta'?[]:keys)
   }else if(parent==='udta'&&['©cmt','©des','desc','sogn'].includes(name)&&pos-p<=limit){
    const data=await bytes(p,pos-p)
    read('comment',text(data.length>=4&&view(data).getUint16(0)===data.length-4?data.subarray(4):data))
   }
  }
 }
 try{
  const h=await bytes(0,Math.min(12,blob.size))
  const magic=String.fromCharCode(...h)
  if(magic.startsWith('\x89PNG\r\n\x1a\n'))await image('png',8)
  else if(h[0]===255&&h[1]===216)await image('jpeg',2)
  else if(magic.startsWith('RIFF')&&magic.slice(8)==='WEBP')await image('webp',12)
  else if(['ftyp','moov','wide','free','mdat'].includes(magic.slice(4,8)))await boxes(0,blob.size)
 }catch{} // Truncated or unsupported files return only already verified values.
 return out
}
