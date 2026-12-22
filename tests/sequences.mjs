// node tests/sequences.mjs after npm ci. No Sogni account or network required.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {render,shotPlan,sequencePlan,validateReferences} from '../engine.mjs'
import makeMessage from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'

const catalog=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url)))
const ids=catalog.map(m=>m.id).filter(id=>/^minimax-h3-.*_r2v/.test(id))
const pic={tag:'@image1',persona:'@Nova',role:'Character @Nova',kind:'image',file:Buffer.from('image')}
const vid={tag:'@video1',kind:'video',role:'Motion',seconds:3,file:Buffer.from('video')}
const voice={tag:'@audio1',persona:'@Nova',role:'Voice for @Nova',kind:'audio',seconds:5,file:Buffer.from('voice')}
const base={mode:'sequence',model:ids[0],refs:[pic],pin:true,identity:'',shots:['@Nova runs','@Nova jumps']}
async function params(job,shot=0){
 let result
 const client={projects:{create:async p=>{
  result=p
  return {id:'test',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob(['ok'])}]}
 }}}
 await render({...job},shot,client,async()=>pic.file,async()=>{})
 return result
}

for(const invalid of [0,4,100.9,601,Infinity,'15',null])assert.throws(()=>shotPlan(invalid))
assert.deepEqual(sequencePlan(base),[15,15])
assert.deepEqual(shotPlan(121),[15,15,15,15,15,15,15,8,8])
assert.throws(()=>sequencePlan({...base,duration:31}))
for(let seconds=5;seconds<=600;seconds++){
 const plan=shotPlan(seconds)
 assert.equal(plan.length,Math.ceil(seconds/15))
 assert.equal(plan.reduce((a,b)=>a+b),seconds)
 for(const [n,d] of plan.entries()){
  assert(d>=5&&d<=15)
  const p=await params({...base,duration:seconds,shots:plan.map(()=>'Run')},n)
  assert(p.frames>=124&&p.frames<=362&&(p.frames-124)%17===0)
  assert(p.frames>=d*24&&p.frames<d*24+17)
 }
}
for(const refs of [[voice],Array(10).fill(pic),[pic,...Array(4).fill(voice)],[pic,...Array(4).fill(vid)],
 [...Array(9).fill(pic),vid,...Array(3).fill(voice)],[{...vid,seconds:1}],[vid,{...vid,seconds:13}]]){
 assert.throws(()=>validateReferences(refs))
}

for(const model of ids){
 for(const shape of [{square:true},{portrait:true},{}]){
  const p=await params({...base,...shape,model,duration:17,personaText:'@Nova wears gold.',
   refs:[pic,{...pic,tag:'@image2'},vid,voice]},1)
  const wire=makeMessage('test',p,{type:'video'}).keyFrames[0]
  assert(wire.hasReferenceImage&&wire.hasReferenceAudio1&&wire.hasReferenceVideo1)
  assert.deepEqual(wire.keyframeFrameIndices,[1])
  assert.equal(wire.frames,192)
  assert.equal(wire.width===wire.height,!!shape.square)
  assert.equal(wire.height>wire.width,!!shape.portrait)
  assert.equal(wire.width%32+wire.height%32,0)
  assert(wire.width*wire.height<=(model==='minimax-h3-ref2va-fp8_r2v_turbo'?522240:1032192))
  assert.equal(p.contextImages.length,1)
  assert.match(p.positivePrompt,/<Picture 1> and <Picture 2>/)
  assert.match(p.positivePrompt,/<Picture 3> is the keyframe/)
  assert.match(p.positivePrompt,/<Subject 1> wears gold/)
  assert.match(p.positivePrompt,/<Audio 2> guides the voice timbre of <Subject 1>/)
  assert(!p.positivePrompt.includes('@'))
 }
}
const single=await params({...base,mode:'single',media:'image',params:{contextImages:['@image1']},singlePrompt:'Character reference'})
assert.equal(single.positivePrompt,'Character reference')
assert.equal(single.contextImages[0],pic.file)
console.log('PASS · 596 durations, legacy plans, asset limits, '+ids.length+' H3 models × 3 shapes, persona images and voice')

// The clip at the SDK boundary must always be the matching cut, even after
// resuming a later shot and even when the last two sections were rebalanced.
const source={...vid,timeline:true,start:10,seconds:610}
const movie={...base,refs:[source],duration:600,shots:Array(40).fill('Restyle @video1')}
async function clip(job,i){
 const cuts=[]
 let sent
 const client={projects:{create:async p=>{
  sent=p
  return {waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob(['ok'])}]}
 }}}
 await render({...job},i,client,async()=>pic.file,async()=>{},null,async(file,start,d)=>{
  assert.equal(file,source.file)
  cuts.push([start,d])
  return Buffer.from('cut')
 })
 assert.equal(sent.referenceVideo.toString(),'cut')
 const wire=makeMessage('test',sent,{type:'video'}).keyFrames[0]
 return {cuts,wire,sent}
}
const last=await clip(movie,39)
assert.deepEqual(last.cuts,[[595,15]])
assert.deepEqual(last.sent.referenceVideoDurations,[15])
assert.equal(last.wire.frames,362)
assert(last.wire.hasReferenceVideo1)
// A long motion donor must not also dictate the camera path.
assert.match(last.sent.positivePrompt,/body movement, trajectory and tempo only/)
assert.doesNotMatch(last.sent.positivePrompt,/timing, camera movement/)
const fullGuide=await clip({...movie,refs:[{...source,role:'Character and action'}]},39)
assert.match(fullGuide.sent.positivePrompt,/timing, camera movement and action/)
const control={...movie,model:'minimax-h3-ref2va-fp8_v2v_controlnet',pin:false,
 duration:31,shots:movie.shots.slice(0,3),controlNet:{name:'pose',strength:.85,preserveAudio:true}}
const scene=await clip(control,2)
assert.deepEqual(scene.cuts,[[33,8]])
assert(scene.wire.hasReferenceVideo)
assert.equal(scene.wire.frames,192)
assert.deepEqual(scene.wire.currentControlNetsJob,[{name:'pose',controlStrength:.85,preserveAudio:true}])
assert(!scene.sent.keyframes&&!scene.sent.positivePrompt.includes('@'))
await assert.rejects(()=>clip({...control,refs:[source,pic,pic]},0),/one appearance/)
await assert.rejects(()=>clip({...control,refs:[source,voice]},1),/separate audio/)
await assert.rejects(()=>clip({...control,pin:true},0),/keyframes/)
await assert.rejects(()=>clip({...control,refs:[source,vid]},0),/one video/)
await assert.rejects(()=>clip({...movie,refs:[{...source,start:11}]},39),/beyond/)
console.log('PASS · 10-minute timeline, H3 Control SDK inputs, offsets and incompatible references')
