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

for(const invalid of [0,4,100.9,181,Infinity,'15',null])assert.throws(()=>shotPlan(invalid))
assert.deepEqual(sequencePlan(base),[15,15])
assert.deepEqual(shotPlan(121),[15,15,15,15,15,15,15,8,8])
assert.throws(()=>sequencePlan({...base,duration:31}))
for(let seconds=5;seconds<=180;seconds++){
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
console.log('PASS · 176 durations, legacy plans, asset limits, '+ids.length+' H3 models × 3 shapes, persona images and voice')
