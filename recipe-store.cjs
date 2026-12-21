// Per-account recipe snapshots live separately from the gallery and public status.
const fs=require('node:fs'),path=require('node:path'),{createHash}=require('node:crypto')
const {workflowPlan}=require('./history-draft.js')
const {restricted,jobKind,validID}=require('./history-media.js')
const fields=require('./web/recipe-fields.json')
const sha=s=>createHash('sha256').update(s).digest('hex')
const safeId=s=>typeof s==='string'&&/^[\w.-]{1,160}$/.test(s)
function clean(value,depth=0){
 if(depth>10||value==null)return
 if(typeof value==='boolean'||Number.isFinite(value))return value
 if(typeof value==='string'){
  if(value.length>100000||/^(?:data:|blob:|https?:\/\/)/i.test(value.trim()))return
  return value.replace(/https?:\/\/[^\s]+[?#][^\s]+/gi,'[link removed]')
 }
 if(Array.isArray(value))return value.slice(0,128).map(x=>clean(x,depth+1))
 if(typeof value!=='object'||restricted(value))return
 const out=Object.create(null)
 for(const [key,v] of Object.entries(value).slice(0,256)){
  if(!/^[\w .-]{1,100}$/.test(key)||/^(?:constructor|prototype|__proto__)$|passwor|secret|credential|api.?key|authorization|cookie|token|wallet|webhook|headers|signature|billing|account/i.test(key))continue
  const item=clean(v,depth+1)
  if(item!==undefined)out[key]=item
 }
 return out
}
function settings(field,timing){
 const params={...timing}
 for(const spec of fields){
  const names=spec.split(' '),value=clean(field(...names))
  if(value!==undefined)params[names[0]]=value
 }
 const frames=field('keyframes')
 if(Array.isArray(frames)&&frames.length&&frames.every(f=>Number.isInteger(f?.frameIndex)))
  params.keyframeFrameIndices=frames.map(f=>f.frameIndex)
 return params
}
function hosted(item,slots){
 const {flow,summary,workflowId:id,time:finishedAt}=item
 const plan=workflowPlan(flow)||workflowPlan(summary)
 const artifacts=(flow.artifacts||summary.artifacts||[]).flatMap((a,i)=>{
  if(!a||restricted(a)||restricted(a.result))return []
  return [{id:validID(a.id)?a.id:undefined,index:i,kind:jobKind(a)}]
 })
 const result={id,renderId:'workflow',workflow:true,finishedAt,artifacts}
 if(!plan)return result
 result.plan=clean(plan)
 if(Array.isArray(plan.mediaReferences))result.plan.mediaReferences=plan.mediaReferences.map((m,i)=>({
  kind:m.kind||jobKind(m),url:'https://takechain.invalid/media/'+i}))
 if(result.plan.input)for(const k of ['mediaReferences','media_references'])delete result.plan.input[k]
 for(const s of slots)if(s.slot.startsWith('template:')&&result.plan.inputs)
  result.plan.inputs[s.slot.slice(9)]='https://takechain.invalid/template/'+encodeURIComponent(s.slot.slice(9))
 return result
}
function recipeStore(dir,index,persist){
 const folder=path.join(dir,'recipes'),entries=index.recipeIndex??={}
 function write(scope,record){
  const token=sha([scope,record.workflow?'workflow':'project',record.id,record.renderId].join('/'))
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  if(!fs.lstatSync(folder).isDirectory())throw Error('Invalid recipe storage')
  const file=path.join(folder,token)
  if(entries[token]===scope&&fs.lstatSync(file,{throwIfNoEntry:false})?.isFile()){
   const prev=JSON.parse(fs.readFileSync(file,'utf8'))
   if(record.workflow&&!record.plan&&prev.plan)record.plan=prev.plan
   if(!record.workflow)record.parameters={...prev.parameters,...record.parameters}
  }
  const body=JSON.stringify(record)
  if(Buffer.byteLength(body)>1024*1024)throw Error('Oversized generation settings')
  fs.rmSync(file+'.part',{force:true})
  fs.writeFileSync(file+'.part',body,{mode:0o600,flag:'wx'})
  fs.renameSync(file+'.part',file)
  entries[token]=scope
  persist()
 }
 function read(scope,offset){
  const ids=Object.keys(entries).filter(k=>entries[k]===scope&&/^[a-f0-9]{64}$/.test(k)).sort()
  const records=[]
  for(const id of ids.slice(offset,offset+25)){
   const file=path.join(folder,id)
   try{
    if(!fs.lstatSync(folder).isDirectory()||!fs.lstatSync(file).isFile())continue
    records.push(JSON.parse(fs.readFileSync(file,'utf8')))
   }catch{}
  }
  return {records,next:ids.length>offset+25?offset+25:null}
 }
 return {write,read,count:()=>Object.keys(entries).length}
}
module.exports={settings,hosted,recipeStore}
