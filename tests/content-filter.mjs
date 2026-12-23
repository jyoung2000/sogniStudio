import {test} from 'node:test'
import assert from 'node:assert/strict'
import {filterOff,setFilterOff,editableFilter} from '../content-filter.mjs'
import {render,monitor,workflowClient} from '../engine.mjs'
import {createSheet} from '../character-sheet.mjs'
import {createStyleTest} from '../style-test.mjs'
import {writeShots} from '../screenwriter.js'

test('preserve the actual v1 setting, never read media or the key on startup',async t=>{
 let stored
 globalThis.window={localStorage:{getItem:()=>stored,setItem:(_,v)=>{stored=v}}}
 t.after(()=>delete globalThis.window)
 for(const value of [undefined,'on','off','other']){
  stored=value
  assert.equal(filterOff(),value==='off')
 }
 const calls=[]
 t.mock.method(globalThis,'fetch',async(_,req)=>{
  calls.push(JSON.parse(req.body))
  return Response.json({choices:[{message:{content:JSON.stringify({shots:['Wind']})}}]})
 })
 for(const off of [true,false]){
  assert.equal(setFilterOff(off),true)
  assert.equal(stored,off?'off':'on')
  await writeShots({apiKey:'test',shots:['Wind'],director:{mode:'Studio'}})
  assert.ok(calls.splice(0,2).every(c=>c.safe_content_filter===!off&&c.model.includes('vision')&&typeof c.messages[1].content==='string'))
 }
})

test('direct renders and previews use the switch, ignoring conflicting imported params',async()=>{
 const calls=[]
 const data=new Blob(['fixture'],{type:'image/png'})
 const client={projects:{create:async p=>{
  calls.push(p)
  return {id:'project',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>data}]}
 }}}
 const sdk={createInstance:async()=>client}
 for(const off of [false,true]){
  const j={mode:'single',media:'image',shots:['A harbor'],params:{disableNSFWFilter:!off},refs:[],disableNSFWFilter:off}
  await render(j,0,client,null,async()=>{})
  await createStyleTest(sdk,'test','Watercolor',data,()=>true,off)
  await createSheet(sdk,'test',{name:'Character'},[data],()=>true,off)
  await createSheet(sdk,'test',{purpose:'storyboard',scene:'A harbor'},[data],()=>true,off)
  assert.equal(calls.length,4)
  for(const p of calls.splice(0))assert.ok(p.disableNSFWFilter===off&&p.billingMode==='subscription')
 }
})

test('manual workflow resume and queued text carry the preference without changing billing',async t=>{
 const calls=[]
 t.mock.method(globalThis,'fetch',async(url,req)=>{
  calls.push(JSON.parse(req.body))
  if(url.endsWith('/resume'))return Response.json({data:{workflow:{workflowId:'w'}}})
  return Response.json({choices:[{message:{content:'Okay'}}]})
 })
 for(const off of [false,true]){
  await workflowClient('test').resume('w',!off)
  await render({mode:'single',media:'text',shots:['Test'],disableNSFWFilter:off},0,{},null,async()=>{},'test')
  assert.equal(calls.length,2)
  for(const c of calls.splice(0))assert.ok(c.safe_content_filter===!off&&c.billing_mode==='subscription')
 }
})

test('only untouched waiting jobs can change and a withheld result is never retried',async()=>{
 const j={state:'Waiting',completed:0}
 assert.ok(editableFilter(j))
 for(const values of [{projectId:'id'},{completed:1},{remote:'w'},{pendingSubmission:true},{state:'Done'},{state:'Canceled'}])
  assert.ok(!editableFilter({...j,...values}))
 const check=row=>monitor({id:'id',api:{getResult:async()=>({id:'id',...row})},report(){},download:()=>assert.fail('unexpected download')})
 await assert.rejects(check({status:'failed',failure:{code:'OutputAudioSensitiveContentDetected.PolicyViolation'}}),/declined the audio/)
 await assert.rejects(check({status:'completed',jobs:[{status:'completed',sensitiveContentWithheld:true}]}),/withheld/)
})

test('a blocked render reports eligibility separately from a provider decision',async()=>{
 const job={mode:'single',media:'video',params:{},shots:['Test'],refs:[],disableNSFWFilter:true}
 const projects={create(){throw Error('Disabling the Sensitive Content Filter requires a subscription, Premium Spark, or SOGNI')}}
 await assert.rejects(render(job,0,{projects},null,async()=>{}),/eligibility/)
})
