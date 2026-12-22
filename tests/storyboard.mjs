import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {render,sequenceRequest} from '../engine.mjs'
import {validateBoard} from '../storyboard.mjs'
import {writeShots} from '../screenwriter.js'
import {sheetRequest} from '../character-sheet.mjs'
import message from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'

const models=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url))).map(x=>x.id).filter(id=>/^minimax-h3-.*_r2v/.test(id))
const image=Buffer.from('image')
const point=(frameIndex,clip=1)=>({frameIndex,clip,file:image,caption:'@Nova touches the envelope'})
const base={mode:'sequence',model:models[0],shots:['@Nova enters','@Nova sits'],pin:true,duration:30,
 refs:[{kind:'image',tag:'@image1',persona:'@Nova',role:'Character A',file:image}]}

test('real SDK preserves sorted keyframes, clip offsets and the previous closing image',async()=>{
 assert.ok(models.length)
 for(const model of models){
  const job={...base,model,board:[{...point(96),cut:true},point(15,0),point(24)]}
  const first=await sequenceRequest(job,0)
  assert.deepEqual(first.keyframes.map(k=>k.frameIndex),[15])
  let params
  await render(job,1,{projects:{create:async p=>{
   params=p
   return {id:'x',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob(['ok'])}]}
  }}},async()=>image,async()=>{})
  assert.deepEqual(message('test',params,{type:'video'}).keyFrames[0].keyframeFrameIndices,[1,24,96])
  assert.match(params.positivePrompt,/<Picture 2> is the keyframe of \[Shot 1\], showing the previous/)
  assert.match(params.positivePrompt,/<Picture 4> is the keyframe of \[Shot 2\], showing <Subject 1>/)
  assert.match(params.positivePrompt,/00:04.000, the camera cuts/)
  assert.ok(!params.positivePrompt.includes('@Nova'))
 }
})
test('reject missing, ambiguous and out-of-range anchors before billing',()=>{
 for(const board of [[point(1)],[point(0)],[point(359)],[point(360)],[point(1,2)],[point(1.5)],
 [point(2),point(2)],[{...point(3),file:null}],[{...point(2),caption:'@missing waves'}],
 Array.from({length:8},(_,i)=>point(i+2))]){
  assert.throws(()=>validateBoard({...base,board},[15,15]))
 }
 for(const model of ['minimax-h3-fl2va-fp8_t2v','minimax-h3-ref2va-fp8_v2v_controlnet']){
  assert.throws(()=>validateBoard({...base,model,board:[point(2)]},[15,15]))
 }
})
test('Studio requests a second pass and keeps stills private unless enabled',async t=>{
 const bodies=[]
 t.mock.method(globalThis,'fetch',async(_,req)=>{
  bodies.push(JSON.parse(req.body))
  return Response.json({choices:[{message:{content:JSON.stringify({shots:[bodies.length===1?'She waves.':'She waves once.']})}}]})
 })
 const out=await writeShots({apiKey:'dummy',shots:['She waves.'],durations:[10],targetModel:base.model,
   director:{mode:'Studio',notes:['Lock camera'],temperature:.16},anchors:[point(24,0)]})
 assert.deepEqual(out,['She waves once.'])
 assert.equal(bodies.length,2)
 const brief=JSON.parse(bodies[1].messages[1].content)
 assert.deepEqual(brief.proposal,['She waves.'])
 assert.equal(brief.keyframes[0].seconds,1)
 assert.ok(!Object.hasOwn(brief.keyframes[0],'file'))
 assert.equal(bodies[1].sogni_tools,false)
})
test('still previews keep a fixed subscription model and requested composition',()=>{
 const params=sheetRequest({purpose:'storyboard',scene:'left hand raised',shape:1,modelId:'other'},[image])
 assert.equal(params.billingMode,'subscription')
 assert.equal(params.modelId,'qwen_image_edit_2511_fp8')
 assert.ok(params.width<params.height)
 assert.match(params.positivePrompt,/left hand raised/)
})
test('same quoted words assigned to the wrong speaker are rejected',async t=>{
 const shots=['@Ada (S1) whispers [English] "Wait." @Ben listens.']
 t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{content:JSON.stringify({
  shots:['@Ben (S1) whispers [English] "Wait." @Ada listens.']
 })}}]}))
 await assert.rejects(writeShots({apiKey:'dummy',shots,durations:[6],targetModel:base.model,
  personas:[{handle:'Ada'},{handle:'Ben'}]}),/quoted text/)
})
