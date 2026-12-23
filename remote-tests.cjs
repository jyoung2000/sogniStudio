// Streamable HTTP MCP, stateless JSON responses. A grant permits diagnostics
// or one pre-approved, fixed test. No client-supplied prompts, IDs or URLs.
const TOKEN_TTL_MS=60*60*1000
const {randomBytes,timingSafeEqual}=require('node:crypto')
const {assertIncluded}=require('./plan-guard.mjs')
const {writer,h3,openHosted}=require('./hosted-mcp.mjs')
const {sequenceRequest}=require('./engine.mjs')
const {writeShots}=require('./screenwriter.js')
const {sendRead}=require('./mcp-server.cjs')
const versions=['2025-11-25','2025-06-18','2025-03-26']
const scene='One continuous tabletop shot. A red marble rolls left to right down a wooden ramp, strikes one brass bell and settles beside it. Hold the final pose. One chime on contact. No dialogue or music.'
const setup=(shots=[scene])=>({mode:'sequence',media:'video',model:h3,videoResolution:'768',duration:8,
 shots,identity:'',refs:[],params:{},promptMode:'whole',pin:false,paid:false,screenwriterTest:true,
 disableNSFWFilter:false,completed:0,state:'Waiting',created:Date.now(),uid:crypto.randomUUID(),batchId:crypto.randomUUID()})
function tools(live){
 const list=[['takechain_status','Read aggregate queue counts, test progress and protection status.'],
  ['takechain_continuity','Check 60-second H3 text, reference and frame handoffs offline.']]
 if(live)list.push(['takechain_test_h3','Use the one approved test. Two Screenwriter calls and one eight-second FastH3 video. Uses Unlimited capacity. Poll takechain_status.'])
 return list.map(([name,description])=>({name,description,inputSchema:{type:'object',properties:{},additionalProperties:false},
  annotations:{readOnlyHint:name!=='takechain_test_h3',destructiveHint:false,openWorldHint:name==='takechain_test_h3'}}))
}
async function continuity(models){
 const shots=['The marble rolls east.','It gains speed.','It reaches the bell.','It settles.']
 const text={...setup(shots),continuous:true,duration:60,promptMode:'shots'}
 const ref={...text,videoResolution:'544',model:'minimax-h3-ref2va-fp8_r2v_turbo',pin:true,refs:[{kind:'image',tag:'@image1',role:'Character A',file:Buffer.of(1)}]}
 for(const j of [text,ref]){
  assertIncluded(j,models)
  for(let i=0;i<4;i++){
   const p=await sequenceRequest(j,i)
   if(p.billingMode!=='subscription'||p.frames!==362||!p.positivePrompt.includes(shots[i])||
      (j===ref&&(p.referenceImage!==ref.refs[0].file||i&&!p.positivePrompt.includes('previous closing pose')))||
      (j===text&&i&&!p.modelId.includes('_i2v_')))throw Error()
  }
 }
 return {offline:true,seconds:60,clips:4,referenceRetained:true,continuationChecked:true}
}
function remoteTests({models,enabled,status,verify,submit,busy,now=Date.now,send=sendRead,chat=fetch}){
 let grant,expiry,working=false
 function revoke(owner){
  if(!grant||owner&&grant.owner!==owner)return
  clearTimeout(expiry)
  grant.key=undefined
  grant.controller.abort()
  grant=null
 }
 function issue(owner,live,key){
  if(!enabled()||working||live&&(!key||key.length>4096||busy()))throw Error('Unavailable')
  revoke()
  const token=randomBytes(32).toString('base64url')
  grant={owner,token,live,key:live?key:undefined,until:now()+TOKEN_TTL_MS,controller:new AbortController(),phase:'ready'}
  expiry=setTimeout(()=>revoke(),TOKEN_TTL_MS)
  expiry.unref()
  return token
 }
 const active=g=>g&&grant===g&&enabled()&&now()<g.until
 function info(){
  if(!active(grant))return {active:false}
  const {until,live,phase,job}=grant
  return {active:true,until,live,phase:job&&['Done','Canceled','Stopped','Interrupted','Paused'].includes(job.state)?job.state:phase}
 }
 async function run(g){
  // Reserve before the first await. Replays and parallel calls cannot spend twice.
  working=true
  const key=g.key
  g.key=undefined
  const guard=()=>{if(!active(g))throw Error('Revoked')}
  const check=async()=>{guard();await verify(key);guard()}
  try{
   g.phase='verifying'
   assertIncluded({mode:'single',media:'text',model:writer},models)
   assertIncluded(setup(),models)
   await check()
   const quote=await openHosted((rpc,session,version)=>{guard();return send(key,rpc,session,version,g.controller.signal)})
   const covered=async job=>{guard();await quote({...await sequenceRequest(job,0),disableNSFWFilter:false});guard()}
   await covered(setup())
   let calls=0
   const dispatch=async(url,options)=>{
    const p=JSON.parse(options.body)
    if(url!=='https://api.sogni.ai/v1/chat/completions'||++calls>2||p.model!==writer||
       p.billing_mode!=='subscription'||p.token_type!=='spark'||p.tools||p.sogni_tools!==false||
       p.sogni_tool_execution!==false||!p.safe_content_filter)throw Error()
    await check()
    g.phase=calls===1?'writing':'review'
    return chat(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
     body:options.body,signal:AbortSignal.any([g.controller.signal,AbortSignal.timeout(300000)])})
   }
   const shots=await writeShots({apiKey:key,model:writer,targetModel:h3,media:'video',shots:[scene],durations:[8],
    segments:[8],treatment:'whole',workflow:'Text to video',director:{mode:'Studio',temperature:.16,notes:[]},dispatch})
   const job=setup(shots)
   if(calls!==2||shots.length!==1)throw Error()
   g.phase='quoting'
   await covered(job)
   await check()
   if(busy())throw Error()
   g.phase='submitting'
   await submit(job,key,guard)
   g.job=job
   g.phase='rendering'
  }catch{g.phase='blocked at '+g.phase}
  finally{working=false}
 }
 async function handle(req,res,read){
  const g=grant
  const respond=(code,value)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(value))}
  const unauthorized=()=>{res.setHeader('WWW-Authenticate','Bearer realm="Takechain tests"');respond(401,{error:'Test grant required'})}
  const supplied=req.headers.authorization?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1]
  if(!supplied||!active(g)||!timingSafeEqual(Buffer.from(supplied),Buffer.from(g.token)))return unauthorized()
  if(req.method!=='POST'){res.setHeader('Allow','POST');return respond(405,{})}
  const version=req.headers['mcp-protocol-version']
  if(version&&!versions.includes(version))return respond(400,{error:'Unknown MCP version'})
  let msg,id=null
  const fail=(code,message)=>respond(200,{jsonrpc:'2.0',id,error:{code,message}})
  const ok=result=>respond(200,{jsonrpc:'2.0',id,result})
  try{msg=await read(req,16384)}catch{return fail(-32700,'Invalid JSON request')}
  if(!active(g))return unauthorized()
  if(msg?.jsonrpc!=='2.0'||typeof msg.method!=='string')return fail(-32600,'Invalid request')
  if(msg.method.startsWith('notifications/')&&msg.id===undefined){res.writeHead(202);return res.end()}
  if(!Number.isSafeInteger(msg.id)&&!(typeof msg.id==='string'&&msg.id.length<=128))return fail(-32600,'Invalid ID')
  id=msg.id
  const p=msg.params
  if(msg.method==='initialize')return ok({protocolVersion:versions.includes(p?.protocolVersion)?p.protocolVersion:versions[0],
    capabilities:{tools:{}},serverInfo:{name:'takechain-tests',version:'0.39'}})
  if(msg.method==='ping')return ok({})
  if(msg.method==='tools/list')return ok({tools:tools(g.live)})
  if(msg.method!=='tools/call')return fail(-32601,'Method unavailable')
  const args=p?.arguments
  if(!tools(g.live).some(t=>t.name===p?.name)||args!==undefined&&(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).length)||
     Object.keys(p).some(k=>!['name','arguments','_meta'].includes(k)))return fail(-32602,'Only named tests without arguments are accepted')
  const report=o=>ok({content:[{type:'text',text:JSON.stringify(o)}],structuredContent:o})
  if(p.name==='takechain_status')return report({...status(),...info()})
  if(p.name==='takechain_continuity'){
   try{return report(await continuity(models))}catch{return fail(-32000,'Model or continuity check failed')}
  }
  if(!g.key||working||busy())return fail(-32000,'Test already used or worker busy')
  void run(g)
  return report({accepted:true,phase:g.phase})
 }
 return {handle,issue,revoke,info,working:()=>working}
}
module.exports={remoteTests}
