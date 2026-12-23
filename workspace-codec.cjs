// The browser and Docker serialize the same read-only recipe. Never serialize
// native handles, job recovery records, signed provider links or file contents.
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s)
const id=s=>typeof s==='string'&&/^[\w-]{1,160}$/.test(s)
const object=v=>v&&typeof v==='object'&&!Array.isArray(v)
const privateField=/^(?:__proto__|constructor|prototype|key|headers?|request|response|file|files|blob|base64|authorization|auth|jwt|session|credential[s]?|payload|binary|body|data)$|(?:api[_-]?key|owner[_-]?key|client[_-]?id|private[_-]?key|password|secret|token|cookie|signature|signed[_-]?url|access[_-]?key)/i
const links=/(?:\b(?:https?|file|blob|content):\/\/|\bdata:[^\s,]*;base64,)[^\s"'<>]*/gi
const placeholder=i=>'https://takechain.invalid/ref'+i
const text=value=>value.replace(links,'[link removed]').replace(/\b(?:Bearer\s+|TC[12]:)[^\s"'<>]+/gi,'[private]')
const fields='uid id batchId mode model modelName media state finished created phase percent ext duration workflowName promptMode singlePrompt personaText identity continuous smooth pin portrait square genre writerNotes assistantModel assistantStyle paid disableNSFWFilter shotFiles archiveCopy pendingSubmission'.split(' ')
const recipes='params controlNet direction visualStyle videoResolution personas literalTags promptIds seeds'.split(' ')
const references='name kind tag role persona sheet seconds start timeline inputKey inputSize mimeType clip frameIndex caption cut cloudSlot'.split(' ')
function pick(source,names){
 const result={}
 for(const k of names){
  const value=source[k]
  if(typeof value==='string')result[k]=text(value)
  else if(typeof value==='boolean'||Number.isFinite(value))result[k]=value
 }
 return result
}

function sanitizeJob(job){
 if(!object(job)||!uuid(job.uid)||!['sequence','single','workflow'].includes(job.mode)||
    !Array.isArray(job.shots)||!job.shots.length||job.shots.length>100||
    !job.shots.every(x=>typeof x==='string'))throw Error('Invalid shared job.')
 const output=pick(job,fields)
 // Retain only a blocking flag for stateful records. Approval details and
 // in-flight provider receipts never need to leave the submitting device.
 if(job.approval)output.approval=true
 output.shots=job.shots.map(text)
 output.completed=Number.isInteger(job.completed)?Math.max(0,Math.min(job.completed,output.shots.length)):0
 const bindings=new Map()
 for(const key of ['refs','board']){
  const entries=job[key]??[]
  if(!Array.isArray(entries)||entries.length>512)throw Error('Invalid shared inputs.')
  output[key]=entries.map((ref,i)=>{
   if(!object(ref))throw Error('Invalid shared input.')
   const copy=pick(ref,references)
   if(key==='refs'&&typeof ref.cloudUrl==='string'&&ref.cloudUrl){
    // Keep the media binding. On reuse, Takechain obtains a fresh link
    // from the transferred original instead of forwarding an old signed URL.
    bindings.set(ref.cloudUrl,placeholder(i))
    copy.cloudUrl=placeholder(i)
   }
   return copy
  })
 }
 let count=0
 function clean(value,depth=0){
  if(++count>65536||depth>24)throw Error('Shared settings are too complex.')
  if(typeof value==='string')return bindings.get(value)??text(value)
  if(value===null||typeof value==='boolean'||Number.isFinite(value))return value
  if(Array.isArray(value))return value.map(v=>clean(v,depth+1))
  if(!object(value)||Object.getPrototypeOf(value)!==Object.prototype)return
  const out={}
  for(const [key,v] of Object.entries(value)){
   if(privateField.test(key)||key.length>160||text(key)!==key)continue
   if(/(?:url[s]?|href|uri)$/i.test(key)&&!bindings.has(v))continue
   const safe=clean(v,depth+1)
   if(safe!==undefined)out[key]=safe
  }
  return out
 }
 for(const key of recipes){
  if(job[key]==null)continue
  const value=clean(job[key])
  if(value!==undefined)output[key]=value
 }
 for(const key of ['projectId','remote'])if(id(job[key]))output[key]=job[key]
 if(Array.isArray(job.projectIds))output.projectIds=job.projectIds.filter(id).slice(0,100)
 return output
}

// Account history is deliberately limited to projectIndex's wallet-scoped
// records. Never merge the provider response or its access URLs into this list.
function sanitizeHistory(row){
 if(!object(row)||!id(row.id))return null
 const copy={id:row.id}
 for(const k of ['modelId','modelName','appSource'])
  if(typeof row[k]==='string')copy[k]=text(row[k]).slice(0,256)
 if(['image','video','audio','model'].includes(row.mediaType))copy.mediaType=row.mediaType
 const when=Number(row.finishedAt)||Date.parse(row.finishedAt)
 if(Number.isFinite(when)&&when>0&&when<8640000000000000)copy.finishedAt=when
 copy.renderIds=Array.isArray(row.renderIds)?Array.from(new Set(row.renderIds.filter(id))).slice(0,512):[]
 copy.renderCount=Math.max(copy.renderIds.length,Number.isSafeInteger(row.renderCount)?row.renderCount:1)
 return copy
}
module.exports={sanitizeJob,sanitizeHistory,uuid}
