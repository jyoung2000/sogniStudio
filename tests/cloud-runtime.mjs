// The worker, SDK and Android adapter never contact a live account here.
import test from 'node:test'
import assert from 'node:assert/strict'
import {buildSync} from 'esbuild'
import {once} from 'node:events'
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import os from 'node:os'
import path from 'node:path'
import {Readable} from 'node:stream'
import {setTimeout as delay} from 'node:timers/promises'
import {render,workflowClient,extension} from '../engine.mjs'

const key='fixture-key'
const api='https://api.sogni.ai/v1/creative-agent/workflows'
const run='wf_durable_12'
const uid=crypto.randomUUID()
const preview={totalEstimatedCapacityUnits:12,tokenType:'spark',validityUntil:new Date(Date.now()+240000).toISOString()}
const job=params=>({uid,mode:'workflow',media:'artifact',model:'Sogni workflow',shots:['Test'],refs:[],params})
const template={workflowId:'wf_template_123',inputs:{brief:'A cliff'}}
const step={toolName:'generate_video',arguments:{prompt:'A sea otter',model:'wan22'}}
const success=(workflow,extra={},status=200)=>Response.json({status:'success',data:{workflow:{workflowId:run,...workflow},...extra}},{status})
const paused={status:'waiting_for_user',waitingReason:'cost_approval_required',awaitingCostApproval:true}
const held=()=>success(paused,{waitingForCostApproval:true,preview},202)
const workflow=(j,checkpoint=()=>{})=>render(j,0,{workflows:{start(){assert.fail('Unexpected SDK')}}},null,checkpoint,key)

test('legacy hosted video steps get unique IDs, typed references and the correct selector, including after a retry',async t=>{
 const j=job({input:{title:'Clips',status:'old',steps:[step,{...step,id:'step1',toolName:'sound_to_video'}]},
  mediaReferences:[{url:'https://storage.example/reference.png?signature=1'}]})
 j.visualStyle={direction:'Fine grain'}
 const before=structuredClone(j.params)
 const requests=[]
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  requests.push({url,init})
  if(requests.length===1)throw Error('Timed out')
  if(url===api)return success({status:'queued'},{},201)
  if(url===api+'/'+run)return success({status:'completed',artifacts:[
   {url:'https://storage.example/clip.mp4?signature=1',id:'clip'},
   {url:'https://storage.example/poster.jpg',mediaType:'image'}]})
  return new Response(new Blob(['media']))
 })
 await assert.rejects(workflow(j),/Timed out/)
 assert.equal(j.remote,undefined)
 const result=await workflow(j)
 assert.equal(j.remote,run)
 assert.deepEqual(j.params,before)
 assert.equal(extension(result.type),'mp4')
 assert.equal(await result.text(),'media')
 assert.deepEqual(requests.map(x=>x.url),[api,api,api+'/'+run,'https://storage.example/clip.mp4?signature=1'])
 assert.equal(requests.at(-1).init.headers,undefined)
 for(const {init} of requests.slice(0,2)){
  assert.equal(init.headers['Idempotency-Key'],uid)
  assert.equal(init.headers.Authorization,'Bearer '+key)
  const body=JSON.parse(init.body)
  assert.equal(body.billing_mode,'subscription')
  assert.equal(body.safe_content_filter,true)
  assert.equal(body.input.status,undefined)
  assert.equal(body.media_references[0].kind,'image')
  assert.deepEqual(body.input.steps.map(s=>s.id),['step2','step1'])
  for(const s of body.input.steps)assert.deepEqual(s.arguments,{prompt:'A sea otter\nFine grain',videoModel:'wan22'})
 }
})

test('template 202 sibling estimate survives checkpoint, reauthorization, stale preview and reconnect without a second start',async t=>{
 const j={...job(template),disableNSFWFilter:true},snapshots=[],calls=[]
 let approved=false
 const fresh={...preview,totalEstimatedCapacityUnits:15}
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  calls.push({url,init})
  if(url===api)return held()
  if(url.endsWith('/confirm-cost')){
   approved=true
   return success({status:'running'},{decision:'confirm'})
  }
  if(!approved)return success({...paused,waitingReason:'cost_reauthorization_required',billingPreview:fresh})
  return success({status:'completed',artifacts:[]})
 })
 const save=()=>snapshots.push(structuredClone(j))
 await assert.rejects(workflow(j,save),/approval/)
 assert.equal(calls.length,1)
 const body=JSON.parse(calls[0].init.body)
 assert.equal(body.safe_content_filter,false)
 assert.equal(body.workflow_id,template.workflowId)
 assert.deepEqual(body.inputs,template.inputs)
 assert.equal(body.input,undefined)
 assert.deepEqual(snapshots.at(-1).approval,preview)
 await assert.rejects(workflow(j,save),/approval/)
 assert.deepEqual(j.approval,fresh)
 const client=workflowClient(key)
 await assert.rejects(client.confirm(run,{...preview,validityUntil:'2020-01-01'}),/expired/)
 const current=await client.get(run)
 await client.confirm(run,current.approval)
 assert.deepEqual(JSON.parse(calls.at(-1).init.body),{decision:'confirm',acceptedCostPreview:fresh})
 assert.ok(calls.at(-1).init.headers['Idempotency-Key'])
 assert.equal((await workflow(j,save)).type,'application/json')
 assert.equal(snapshots.at(-1).approval,null)
 assert.equal(calls.filter(c=>c.url===api).length,1)
})

test('cloud errors expose the cause and preserve the same ID without releasing a non-cost pause',async t=>{
 const j=job({input:{steps:[step]}})
 const client=workflowClient(key)
 let count=0,response
 t.mock.method(globalThis,'fetch',async()=>{count++;return response})
 for(const url of ['data:image/png;base64,bad','https://storage.example/no-extension'])
  await assert.rejects(workflow({...j,params:{...j.params,mediaReferences:[{url}]}}),/workflow reference/)
 assert.equal(count,0)
 response=Response.json({status:'error',details:{compileErrors:[{message:'Missing brief'}]}},{status:422})
 await assert.rejects(workflow(j),/Missing brief/)
 response=success({status:'waiting_for_user',waitingReason:'select_media_required'})
 await assert.rejects(workflow(j),/select media required/)
 assert.equal(j.waitingReason,'select_media_required')
 assert.equal(j.approval,null)
 response=success({status:'running'},{resumed:true},202)
 await client.resume(run)
 for(const [data,pattern] of [
  [{status:'failed',error:{message:'Bad model selector'}},/Bad model selector/],
  [{status:'partial_failure'},/steps failed/],
  [{status:'completed',artifacts:[]},/without media/],
  [{status:'completed',artifacts:[{sensitiveContentWithheld:true,url:'https://storage.example/result.jpg'}]},/no downloadable/]
 ]){
  response=success(data)
  await assert.rejects(workflow(j),pattern)
  assert.equal(j.remote,run)
 }
})

test('expired signed link refreshes once, same workflow and artifact, without credentials',async t=>{
 const j={...job(template),remote:run}
 const calls=[]
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  calls.push(url)
  if(url===api+'/'+run)return success({status:'completed',artifacts:[
   {id:'photo',url:'https://storage.example/'+calls.length,mimeType:'image/webp'}]})
  assert.equal(init.credentials,'omit')
  return calls.length===2?new Response('',{status:403}):new Response('image')
 })
 assert.equal((await workflow(j)).type,'image/webp')
 assert.deepEqual(calls,[api+'/'+run,'https://storage.example/1',api+'/'+run,'https://storage.example/3'])
})

test('Docker relays protected workflow actions and upload links, then collects only the approved job',async t=>{
 const local=globalThis.fetch,oldDir=process.env.DATA_DIR
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tc-cloud-'))
 process.env.DATA_DIR=dir
 let server
 t.after(async()=>{
  if(server)await new Promise(ok=>server.close(ok))
  if(oldDir===undefined)delete process.env.DATA_DIR
  else process.env.DATA_DIR=oldDir
  fs.rmSync(dir,{recursive:true,force:true})
 })
 fs.writeFileSync(dir+'/sdk.cjs',"exports.SogniClient={createInstance(){throw Error('Unexpected SDK connection')}}")
 buildSync({entryPoints:['server.cjs'],bundle:true,platform:'node',outfile:dir+'/worker.cjs',
  alias:{'@sogni-ai/sogni-client':dir+'/sdk.cjs'}})
 const listen=http.Server.prototype.listen
 t.mock.method(http.Server.prototype,'listen',function(){
  server=this
  return listen.call(server,0,'127.0.0.1')
 })
 let starts=0,actions=0
 t.mock.method(globalThis,'fetch',async(url,init)=>{
  if(url.includes('/uploadUrl?')){
   assert.equal(init.headers['api-key'],key)
   assert.equal(init.headers.Authorization,undefined)
   return Response.json({status:'success',data:{uploadUrl:'https://storage.example/input'}})
  }
  assert.equal(init.headers.Authorization,'Bearer '+key)
  if(url===api){starts++;return held()}
  if(url===api+'/'+run)return success({status:'completed',artifacts:[{id:'result',url:'https://storage.example/output.png'}]})
  actions++
  if(url.endsWith('/resume')){
   assert.deepEqual(JSON.parse(init.body),{billing_mode:'subscription',token_type:'spark',safe_content_filter:false})
   return success({status:'running'},{resumed:true},202)
  }
  assert.equal(url,api+'/'+run+'/confirm-cost')
  assert.equal(init.headers['Idempotency-Key'],'confirm-abc')
  return success({status:'running'},{decision:'confirm'})
 })
 t.mock.method(https,'get',(url,options,callback)=>{
  assert.equal(url.href,'https://storage.example/output.png')
  assert.equal(options.headers,undefined)
  const response=Readable.from([Buffer.from('render')])
  Object.assign(response,{statusCode:200,headers:{'content-type':'image/png'}})
  callback(response)
  return response
 })
 await import(dir+'/worker.cjs')
 if(!server.listening)await once(server,'listening')
 const origin='http://127.0.0.1:'+server.address().port
 async function request(path,body,code=200,extra={}){
  const form=body instanceof FormData
  const r=await local(origin+path,{method:body?'POST':'GET',
   headers:{'x-takechain':'1','api-key':key,...(!form?{'Content-Type':'application/json'}:{}),...extra},
   body:form?body:JSON.stringify(body)})
  const data=await r.json()
  assert.equal(r.status,code,path+' '+JSON.stringify(data))
  return data
 }
 async function finished(){
  for(let i=0;i<120;i++){
   const data=await request('/status')
   if(!data.running)return data
   await delay(10)
  }
  assert.fail('worker did not finish')
 }
 const route='/sogni/v1/creative-agent/workflows/'+run
 const approval={decision:'confirm',acceptedCostPreview:preview}
 const options={billing_mode:'subscription',token_type:'spark',safe_content_filter:false}
 for(const kind of ['image','media'])await request('/sogni/v1/'+kind+'/uploadUrl?jobId=mock')
 for(const id of [crypto.randomUUID(),uid]){
  const form=new FormData()
  form.append('job',JSON.stringify({...job(template),uid:id}))
  await request('/add',form)
 }
 await request('/run-selected',{uids:[uid]})
 const paused=await finished()
 assert.deepEqual(paused.jobs[1].approval,preview,paused.message)
 await request('/unlimited-only',{enabled:true})
 await request(route+'/confirm-cost',approval,400)
 await request(route+'/resume',options,400)
 await request('/run-selected',{uids:[uid]},400)
 assert.equal(actions,0)
 await request('/unlimited-only',{enabled:false})
 await request(route+'/resume',{...options,billing_mode:'tokens'},400)
 await request(route+'/resume',{...options,safe_content_filter:'false'},400)
 await request(route+'/resume',{...options,other:false},400)
 await request(route+'/resume',options,202)
 await request(route+'/confirm-cost',approval,200,{'Idempotency-Key':'confirm-abc'})
 await request('/run-selected',{uids:[uid]})
 const done=await finished()
 assert.deepEqual(done.jobs.map(j=>j.state),['Waiting','Done'],done.message)
 assert.equal(done.jobs[1].approval,null)
 assert.equal(fs.readFileSync(dir+'/gallery/'+done.jobs[1].output,'utf8'),'render')
 assert.equal(starts,1)
 assert.equal(actions,2)
})
