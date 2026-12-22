import test from 'node:test'
import assert from 'node:assert/strict'
import {allowedRead,requireCovered,openHosted,h3} from '../hosted-mcp.mjs'
import {hostedRead} from '../mcp-server.cjs'
import {sequenceRequest} from '../engine.mjs'

const job={model:h3,duration:8,mode:'sequence',shots:['A marble rolls.'],refs:[]}
const valid={available:true,covered_by_subscription:true}
test('reject unavailable, ambiguous, paid and mismatched quotes',()=>{
 for(const q of [null,{},false,{...valid,available:false},{...valid,covered_by_subscription:false},
  {...valid,covered_by_subscription:'true'},{...valid,requires_approval:true},{...valid,model:'other'},
  {...valid,billing_mode:'tokens'},{...valid,premium:true},{available:false,quote:valid}])
  assert.throws(()=>requireCovered(q))
 requireCovered({quote:valid})
})
test('the hosted bridge cannot submit, approve, run agents or batch tools',async()=>{
 for(const name of ['generate_video','approve_cost','run_creative_agent','create_upload']){
  const rpc={jsonrpc:'2.0',method:'tools/call',params:{name}}
  assert.equal(allowedRead(rpc),false)
  assert.equal(allowedRead([rpc]),false)
  await assert.rejects(hostedRead({headers:{'mcp-protocol-version':'2025-06-18'}},{},'test',rpc),/Invalid MCP read/)
 }
})
test('SSE, binding to a single session and exact 768p subscription request',async()=>{
 const calls=[]
 const quote=await openHosted(async(rpc,sid,version)=>{
  assert.ok(allowedRead(rpc))
  assert.equal(sid,calls.length?'opaque':'')
  assert.equal(version,'2025-06-18')
  calls.push(rpc)
  if(!rpc.id)return new Response(null,{status:202})
  const result=rpc.method==='initialize'?{protocolVersion:version}:rpc.method==='tools/list'?
   {tools:['get_balance','quote','generate_video'].map(name=>({name}))}:{structuredContent:{data:rpc.params.name==='quote'?valid:{subscription:{active:true}}}}
  const json=JSON.stringify({id:rpc.id,jsonrpc:'2.0',result})
  return new Response('event: message\r\ndata: '+json+'\r\n\r\n',{headers:{'Mcp-Session-Id':'opaque'}})
 })
 const p=await sequenceRequest(job,0)
 await assert.rejects(quote({...p,billingMode:'auto'}))
 await quote(p)
 assert.equal(calls.length,5)
 const q=calls.at(-1).params.arguments
 assert.equal(q.tool,'generate_video')
 assert.equal(q.arguments.model,p.modelId)
 assert.equal(q.arguments.duration*24,p.frames)
 assert.equal(q.arguments.prompt,p.positivePrompt)
 assert.equal(q.arguments.billing_mode,'subscription')
})
test('Docker always sends a Bearer to the fixed origin without following redirects',async t=>{
 let read=false
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  assert.equal(url,'https://mcp.sogni.ai/mcp')
  assert.equal(init.headers.Authorization,'Bearer test')
  assert.equal(init.redirect,'error')
  assert.equal(init.headers.Origin,undefined)
  read=true
  return Response.json({id:1})
 })
 await hostedRead({headers:{'mcp-protocol-version':'2025-06-18'}},{writeHead(){},end(){}},'test',{jsonrpc:'2.0',method:'tools/list'})
 assert.ok(read)
})
