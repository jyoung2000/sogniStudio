import test from 'node:test'
import assert from 'node:assert/strict'
import {importProject,importFile} from '../history-import.js'
import {videoSeconds,timedStep} from '../history-seconds.mjs'
import {readMetadata} from '../history-metadata.js'
import makeMessage from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'

const h3='minimax-h3-fastvideo-int8_t2v_turbo'
const ltx='ltx25-22b-int8_t2v_distilled'
const model={id:h3,mediaType:'video'}
const j={id:'project',media:'video',model:h3,origin:'remote'}
const status={id:'project',model,positivePrompt:'Moon',width:1344,height:768,steps:20}
const wire=(modelId,options)=>makeMessage('offline',{modelId,type:'video',positivePrompt:'Moon',...options},{type:'video'}).keyFrames[0]
test('recover seconds from the exact SDK grid without changing saved frames',()=>{
 for(const m of [ltx,'seedance-2-0','wan3.0-video','happywan','wan_v2.2-14b-fp8_t2v']){
  const params={duration:8,...(m.startsWith('wan_')?{fps:32}:m===ltx?{fps:30}:{})}
  const {frames,fps}=wire(m,params)
  assert.equal(videoSeconds(m,{frames,fps}),8,m)
 }
 for(let frames=124;frames<=362;frames+=17){
  const seconds=videoSeconds(h3,{frames})
  assert.ok(Math.abs(seconds-frames/24)<.00051)
  assert.equal(wire(h3,{frames}).frames,frames)
  assert.equal(wire(h3,{duration:seconds}).frames,frames)
 }
 assert.equal(videoSeconds(h3,{frames:141,duration:6}),6)
 assert.equal(videoSeconds(h3,{frames:141,durationMs:6000}),5.875)
 assert.equal(videoSeconds('other',{frames:240,fps:24}),10)
 assert.equal(videoSeconds('other',{frames:240}),undefined)
 assert.equal(videoSeconds(h3,{frames:0,fps:24}),undefined)
})
test('selected worker timing, aliases and duration units never use reference length',async()=>{
 const statusRecord={...status,completedWorkerJobs:[
  {id:'a',video_duration_ms:'7500'},{id:'b',request:{keyFrames:[{video_frame_count:'175',frames_per_second:24,referenceVideo1DurationSeconds:3}]}},
  {id:'c',videoDurationSeconds:'12.25'}]}
 for(const [renderId,seconds] of [['a',7.5],['b',7.292],['c',12.25]]){
  const {params}=await importProject({j:{...j,statusRecord},renderId,withReferences:false})
  assert.equal(videoSeconds(h3,params),seconds)
  if(renderId==='b')assert.deepEqual(params,{width:1344,height:768,steps:20,frames:175,fps:24})
 }
})
const integer=n=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
const box=(id,...parts)=>{
 const bytes=Buffer.concat(parts)
 return Buffer.concat([integer(bytes.length+8),Buffer.from(id),bytes])
}
function movie(version,ticks,notes,scale=1000){
 const header=Buffer.alloc(version?32:20)
 header[0]=version
 header.writeUInt32BE(scale,version?20:12)
 header.writeUInt32BE(ticks,version?28:16)
 return new File([box('ftyp',Buffer.from('isom')),box('moov',box('mvhd',header),
  box('udta',box('sogn',Buffer.from(JSON.stringify(notes)))))],'video.mp4',{type:'video/mp4'})
}
test('missing duration can be recovered from a backed up MP4, only when recipe timing is absent',async()=>{
 const statusRecord={...status,completedWorkerJobs:[{id:'a'}]}
 const getArchivedResult=async id=>{
  assert.equal(id,'a')
  return movie(0,7271,{})
 }
 const {params}=await importProject({j:{...j,statusRecord},getArchivedResult})
 assert.equal(params.frames,175)
 const fromFile=await importFile(movie(1,6500,{modelId:ltx,positivePrompt:'Bridge'}))
 assert.equal(fromFile.params.duration,6.5)
 const trimmed=await importFile(movie(0,15000,{modelId:h3,positivePrompt:'Bridge'}))
 assert.equal(trimmed.params.duration,15)
 const exact=await importFile(movie(1,6500,{modelId:ltx,positivePrompt:'Bridge',video_duration_ms:7125}))
 assert.equal(exact.params.duration,7.125)
 const tagged=await importFile(movie(1,6500,{modelId:h3,positivePrompt:'Bridge',frames:192}))
 assert.equal(tagged.params.frames,192)
 assert.equal(tagged.params.duration,undefined)
 assert.deepEqual(await readMetadata(movie(0,500,{},0)),{})
 await assert.rejects(importFile(movie(0,7000,{})),/No generation settings/)
})
test('cloud controls never overwrite an ambiguous or templated timing parameter',()=>{
 const video={toolName:'generate_video',arguments:{duration:9}}
 const plan=(...steps)=>({input:{steps}})
 assert.equal(timedStep(plan(video)),video)
 assert.equal(timedStep(plan({toolName:'inspect_asset',arguments:{}},video)),video)
 assert.equal(timedStep(plan(video,video)),undefined)
 assert.equal(timedStep(plan({...video,arguments:{duration:'{{previous.duration}}'}})),undefined)
 assert.equal(timedStep(plan({toolName:'generate_image',arguments:{duration:4}})),undefined)
})
