import test from 'node:test'
import assert from 'node:assert/strict'
import {EventEmitter} from 'node:events'
import {render,monitor,bounded} from '../engine.mjs'
const data=new Blob(['result'],{type:'video/mp4'})
const id='submitted-once'
const completed={id,status:'completed',jobs:[{status:'completed',seed:0,url:'https://example.org/result'}]}
const download=async(url,options)=>{
 assert.equal(url,completed.jobs[0].url)
 assert.equal(options.credentials,'omit')
 return new Response(data)
}
const never=new Promise(()=>{})
test('recover a missed completion event while showing live progress, plan limits and download',async()=>{
 const project=Object.assign(new EventEmitter(),{id,waitForCompletion:()=>never})
 const events=[]
 let calls=0
 const api={getResult:async(key,opts)=>{
  assert.equal(key,id)
  assert.equal(opts.kind,'video')
  if(++calls===1)return {id,status:'queued',waitingReason:'concurrency_limit'}
  return completed
 }}
 const run=monitor({project,api,id,media:'video',poll:8,limit:500,report:(...args)=>events.push(args),download})
 project.emit('jobStarted')
 project.emit('progress',42)
 const result=await run
 assert.equal(await result.blob.text(),'result')
 assert.equal(result.seed,0)
 assert.equal(calls,2)
 assert.ok(events.some(([s,v])=>s==='Rendering'&&v===42))
 assert.ok(events.some(([s])=>s.includes('your plan')))
 assert.equal(events.at(-1)[0],'Downloading result')
 assert.equal(project.listenerCount('progress'),0)
})
test('resume retrieves the original render without a second create or uploading references',async()=>{
 const j={mode:'sequence',media:'video',projectId:id}
 const blob=await render(j,0,{projects:{getResult:async()=>completed,
  create:()=>assert.fail('resubmitted')}},null,async()=>{},'demo',null,download)
 assert.equal(await blob.text(),'result')
 assert.equal(j.seeds[0],0)
})
test('reject wrong project, withheld result, repeated outages, failed jobs and a silent transport',async()=>{
 const report=()=>{},base={id,report,limit:200,poll:5,download:()=>assert.fail('unexpected download')}
 for(const row of [{...completed,id:'wrong'}, {...completed,jobs:[{...completed.jobs[0],urlUnavailable:'sensitiveContent'}]}, {id,status:'failed'}])
  await assert.rejects(monitor({...base,api:{getResult:async()=>row}}),/verify|downloadable|failed/)
 await assert.rejects(monitor({...base,api:{getResult:async()=>{throw Error()}}}),/verify/)
 await assert.rejects(monitor({...base,limit:30,project:{waitForCompletion:()=>never}}),/has not finished/)
 await assert.rejects(bounded(never,5,'timed out'),/timed out/)
})
test('cancel releases the live monitor even when the provider refuses the request',async()=>{
 const stop=new AbortController(),calls=[]
 const project=Object.assign(new EventEmitter(),{id,waitForCompletion:()=>never})
 const api={create:async()=>project,cancel:async key=>{calls.push(key);throw Error('declined')}}
 const job={mode:'single',media:'image',params:{},refs:[],shots:['test']}
 const run=render(job,0,{projects:api},null,async()=>{},'demo',null,download,
  phase=>{if(phase.startsWith('Waiting'))queueMicrotask(()=>stop.abort())},stop.signal)
 await assert.rejects(run,{name:'AbortError'})
 assert.deepEqual(calls,[id])
 assert.equal(project.listenerCount('progress'),0)
 assert.equal(job.projectId,id)
})
test('a canceled submission uses a late ID only to request a stop',async()=>{
 const stop=new AbortController(),calls=[]
 const api={create:()=>new Promise(ok=>{
  stop.abort()
  setTimeout(()=>ok({id}),15)
 }),cancel:async key=>calls.push(key)}
 const job={mode:'single',media:'image',params:{},refs:[],shots:['test']}
 await assert.rejects(render(job,0,{projects:api},null,async()=>{},'demo',null,download,()=>{},stop.signal),{name:'AbortError'})
 assert.deepEqual(calls,[id])
 assert.equal(job.projectId,undefined)
})
test('cancel an active workflow without another start, poll, approval or output',async()=>{
 const stop=new AbortController(),calls=[]
 const workflows={get:key=>{calls.push(key);queueMicrotask(()=>stop.abort());return never},
  cancel:async key=>calls.push('cancel '+key)}
 await assert.rejects(render({mode:'workflow',remote:id},0,{workflows},null,async()=>{},null,null,download,()=>{},stop.signal),{name:'AbortError'})
 assert.deepEqual(calls,[id,'cancel '+id])
})
