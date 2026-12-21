// TCL1: four magic bytes, big-endian uint32 JSON length, UTF-8 JSON,
// then the untouched photos (cover first), optional sheet and optional WAV.
// Keep the manifest and the binary slices separate even for large profiles.
// Transport identity, local database versions and secrets never enter it.
import {shotPlan} from './engine.mjs'
import {styleSnapshot} from './styles.js'

const MiB=1024*1024, maxManifest=2*MiB, maxEntry=200*MiB
const magic=0x54434c31
const kinds=['prompt','style','persona']
const mediaTypes=['video','image','audio','model','text','workflow']
const profileLimits={aliases:240,relationship:120,description:4000,wardrobe:700,
  personality:700,backstory:2000,voiceNotes:600}
function check(ok){
  if(!ok)throw Error('Invalid or unsupported library entry.')
}
function text(value,max){
  check(typeof value==='string'&&value.length<=max&&!value.includes('\0'))
  return value
}
function name(value,max){
  check(text(value,max).trim()&&!/[\r\n]/.test(value))
  return value.trim()
}
function style(input,attached=false){
  const preset=text(input?.preset,32),strength=text(input.strength,16),notes=text(input.notes,600)
  const value={preset,strength,notes}
  if(input.basePrompt!==undefined)value.basePrompt=text(input.basePrompt,600)
  const snapshot=styleSnapshot(value)
  check(snapshot&&snapshot.preset===preset&&snapshot.strength===strength)
  if(attached&&input.customName!==undefined)value.customName=name(input.customName,80)
  return value
}
function prompt(input){
  const {media,shots,duration,identity}=input??{}
  check(mediaTypes.includes(media)&&Array.isArray(shots)&&shots.length>0&&shots.length<=40)
  const value={media,shots:Array.from(shots,s=>text(s,32768))}
  check(value.shots.some(s=>s.trim()))
  if(duration!==undefined){
    check(media==='video'&&shotPlan(duration).length===shots.length)
    value.duration=duration
  }else check(shots.length===1)
  if(input.promptMode==='whole'){
    check(duration!==undefined&&value.shots.slice(1).every(text=>text===''))
    value.promptMode='whole'
  }
  if(identity!==undefined)value.identity=text(identity,32768)
  if(input.style!==undefined)value.style=style(input.style,true)
  return value
}

// Construct a fresh record at every level. Never spread a database row,
// a parsed JSON object or file metadata directly into the other database.
function manifest(kind,row,attach){
  check(kinds.includes(kind)&&row&&(!row.kind||row.kind===kind))
  const value={kind,name:name(row.name,kind==='persona'?64:80)}
  if(kind!=='persona'){
    check(typeof row.pinned==='boolean')
    value.pinned=row.pinned
    value.payload=kind==='prompt'?prompt(row.payload):style(row.payload)
    return value
  }
  const handle=text(row.handle,32)
  check(/^[a-z][a-z0-9_]*$/i.test(handle)&&!/^(image|video|audio)\d+$/i.test(handle))
  value.handle=handle
  for(const [field,max] of Object.entries(profileLimits))value[field]=text(row[field]??'',max)
  check(Array.isArray(row.photos))
  const count=row.photos.length+Number(!!row.sheet)
  check(count>=1&&count<=9)
  value.photos=Array.from(row.photos,file=>attach(file,'portrait'))
  value.sheet=row.sheet?attach(row.sheet,'sheet'):null
  value.voice=row.voice?attach(row.voice,'voice'):null
  const seconds=row.voiceSeconds??0
  check(value.voice?Number.isFinite(seconds)&&seconds>=.1&&seconds<=15:seconds===0)
  value.voiceSeconds=seconds
  return value
}

function descriptor(file,role){
  const {type,size}=file??{}
  check(Number.isSafeInteger(size)&&size>0)
  if(role==='voice')check(type==='audio/wav'&&size<=44+15*32000*2)
  else{
    // The editor draws WebP sources into PNG before saving to IndexedDB.
    check((type==='image/jpeg'||type==='image/png')&&size<=(role==='sheet'?40:20)*MiB)
  }
  return {type,size}
}
async function view(blob,start,length){
  return new DataView(await blob.slice(start,start+length).arrayBuffer())
}
function jpegDimensions(v){
  check(v.getUint16(0)===0xffd8)
  for(let offset=2;offset+9<v.byteLength;){
    check(v.getUint8(offset)===0xff)
    const marker=v.getUint8(offset+1),length=v.getUint16(offset+2)
    check(length>=2)
    if([0xc0,0xc1,0xc2].includes(marker)){
      check(length>=8)
      return [v.getUint16(offset+7),v.getUint16(offset+5)]
    }
    offset+=2+length
  }
  throw Error('Invalid persona photo header.')
}
async function validateFile(file,role,seconds){
  check(file.size>=44)
  const v=await view(file,0,file.type==='image/jpeg'?65536:44)
  if(role==='voice'){
    // Only accept the editor's mono 16-bit PCM WAV, including an exact
    // sample count. Never trust a separate, client-provided duration.
    check(v.getUint32(0)===0x52494646&&v.getUint32(4,true)===file.size-8&&
      v.getUint32(8)===0x57415645&&v.getUint32(12)===0x666d7420&&v.getUint32(16,true)===16&&
      v.getUint16(20,true)===1&&v.getUint16(22,true)===1&&v.getUint32(24,true)===32000&&
      v.getUint32(28,true)===64000&&v.getUint16(32,true)===2&&v.getUint16(34,true)===16&&
      v.getUint32(36)===0x64617461&&v.getUint32(40,true)===file.size-44&&
      file.size%2===0&&seconds===(file.size-44)/64000)
    return
  }
  const tail=await view(file,file.size-12,12)
  let dimensions
  if(file.type==='image/png'){
    check(v.getUint32(0)===0x89504e47&&v.getUint32(4)===0x0d0a1a0a&&
      v.getUint32(8)===13&&v.getUint32(12)===0x49484452&&tail.getUint32(0)===0&&
      tail.getUint32(4)===0x49454e44&&tail.getUint32(8)===0xae426082)
    dimensions=[v.getUint32(16),v.getUint32(20)]
  }else{
    check(tail.getUint16(10)===0xffd9)
    dimensions=jpegDimensions(v)
  }
  check(dimensions.every(d=>d>0&&d<=(role==='sheet'?3072:2048)))
}

export async function encodeEntry(kind,row){
  const parts=[]
  let total=8
  const data=manifest(kind,row,(file,role)=>{
    check(file instanceof Blob)
    const meta=descriptor(file,role)
    total+=meta.size
    parts.push({file,role})
    return meta
  })
  const json=new TextEncoder().encode(JSON.stringify(data))
  check(json.length<=maxManifest&&total+json.length<=maxEntry)
  const header=new DataView(new ArrayBuffer(8))
  header.setUint32(0,magic)
  header.setUint32(4,json.length)
  for(const {file,role} of parts)await validateFile(file,role,data.voiceSeconds)
  return new Blob([header,json,...parts.map(p=>p.file)],{type:'application/octet-stream'})
}

export async function decodeEntry(kind,id,blob){
  check(kinds.includes(kind)&&typeof id==='string'&&
    /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(id))
  check(blob instanceof Blob&&blob.size>=8&&blob.size<=maxEntry)
  const header=await view(blob,0,8),length=header.getUint32(4)
  check(header.getUint32(0)===magic&&length>0&&length<=maxManifest&&length+8<=blob.size)
  const bytes=await blob.slice(8,8+length).arrayBuffer()
  let input,json
  try{
    json=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
    input=JSON.parse(json)
  }catch{throw Error('Invalid library entry metadata.')}
  const parts=[]
  let offset=8+length
  const data=manifest(kind,input,(file,role)=>{
    const meta=descriptor(file,role)
    check(meta.size<=blob.size-offset)
    const bytes=blob.slice(offset,offset+meta.size,meta.type)
    offset+=meta.size
    const ext=role==='voice'?'wav':meta.type==='image/png'?'png':'jpg'
    parts.push({role,file:new File([bytes],role+'.'+ext,{type:meta.type,lastModified:0})})
    return meta
  })
  // Enforce the canonical v1 representation, rejecting unsolicited metadata,
  // duplicate fields, appended payloads and missing attachments.
  check(JSON.stringify(data)===json&&offset===blob.size)
  if(kind!=='persona')return {...data,id,nameKey:data.name.normalize('NFC').toLowerCase()}
  for(const {role,file} of parts)await validateFile(file,role,data.voiceSeconds)
  const {kind:ignored,...profile}=data
  profile.id=id
  profile.handleKey=data.handle.toLowerCase()
  profile.photos=parts.filter(p=>p.role==='portrait').map(p=>p.file)
  profile.sheet=parts.find(p=>p.role==='sheet')?.file??null
  profile.voice=parts.find(p=>p.role==='voice')?.file??null
  return profile
}
