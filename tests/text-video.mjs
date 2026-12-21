// No network, account or media files required. Exercise the SDK serializer
// and both text-only and source-conditioned render paths.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {isTextSequence,sequenceRequest,sourceWindow,shotPlan,render} from '../engine.mjs'
import makeMessage from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'

const catalog=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url)))
const text=catalog.map(m=>m.id).filter(id=>/^minimax-h3-.*_t2v/.test(id))
const story='A boat leaves port, rounds the cape and comes home.'
const base={mode:'sequence',model:text[0],media:'video',promptMode:'whole',
 refs:[],shots:[story,'','',''],duration:60,pin:false,
 identity:'Blue sails throughout.',visualStyle:{direction:'Bold watercolor washes.'}}

test('a single brief makes four timed requests on all five H3 text models, with no files or keyframes',async()=>{
 assert.equal(text.length,5)
 assert.deepEqual(catalog.map(m=>m.id).filter(isTextSequence),text)
 assert(!isTextSequence('minimax-h3-future_t2v'))
 for(const model of text){
  for(const format of [{},{portrait:true},{square:true}]){
   const job={...base,...format,model}
   const calls=[]
   const sdk={projects:{async create(p){
    calls.push(p)
    return {id:'project-'+calls.length,waitForCompletion:async()=>{},jobs:[{
     getResultData:async()=>new Blob(['ok']),seed:calls.length
    }]}
   }}}
   for(let i=0;i<4;i++){
    const fail=()=>assert.fail('Unexpected keyframe or media operation')
    await render(job,i,sdk,fail,async()=>{},null,fail)
    const p=calls[i],message=makeMessage('test',p,{type:'video'}),wire=message.keyFrames[0]
    assert.equal(message.network,'fast')
    assert.equal(message.billingMode,'subscription')
    assert.equal(message.tokenType,'spark')
    assert.equal(wire.modelID,model)
    assert.equal(wire.frames,362)
    assert.equal(wire.fps,24)
    assert(wire.generateAudio)
    const scale=model.endsWith('_2stage')?2:1
    assert.equal(wire.width*scale,format.portrait||format.square?768:1344)
    assert.equal(wire.height*scale,format.portrait?1344:768)
    assert(!wire.hasReferenceImage&&!wire.hasReferenceVideo&&!wire.keyframeFrameIndices)
    assert(!p.keyframes&&!p.contextImages&&!p.referenceVideo&&!p.referenceAudio)
    const prompt=wire.positivePrompt
    assert.match(prompt,/^integrated_multimodal_description: \[Shot 1\]/)
    assert(prompt.includes(story)&&prompt.includes(job.identity)&&prompt.includes(job.visualStyle.direction))
    assert(prompt.includes('seconds '+(i*15)+'–'+((i+1)*15)+' of 60'))
    assert(prompt.includes('overall_soundscape:')&&prompt.includes('non_diegetic_music:'))
    assert.equal(prompt.includes('Complete the final beat'),i===3)
    assert.equal(prompt.includes('without repeating'),i>0)
   }
   assert.deepEqual(job.seeds,[1,2,3,4])
   assert.deepEqual(job.shots,[story,'','',''])
  }
 }
})

test('rebalanced shots, separate prompts, explicit retries and invalid text inputs',async()=>{
 for(const duration of [5,15,16,31,599,600]){
  const plan=shotPlan(duration),i=plan.length-1
  const job={...base,duration,shots:plan.map((_,k)=>k?'':story)}
  const p=await sequenceRequest(job,i)
  assert(p.frames>=24*plan[i]&&p.frames<24*plan[i]+17)
  if(i)assert(p.positivePrompt.includes('seconds '+(duration-plan[i])+'–'+duration+' of '+duration))
  else assert(!p.positivePrompt.includes('Full story:'))
  assert.deepEqual(await sequenceRequest(job,i),p)
 }
 const edited={...base,promptMode:'shots',shots:['Begin','Drift','Turn','End']}
 const p=await sequenceRequest(edited,2)
 assert.match(p.positivePrompt,/Turn/)
 assert(!p.positivePrompt.includes('Begin')&&!p.positivePrompt.includes('Full story:'))
 for(const kind of ['image','video','audio'])assert.throws(()=>sourceWindow({...base,refs:[{kind}]},0),/Remove references/)
 assert.throws(()=>sourceWindow({...base,pin:true},0),/keyframes/)
 assert.throws(()=>sourceWindow({...base,shots:[' ','','','']},0),/prompt/)
 assert.throws(()=>sourceWindow(base,4),/shot number/)
})

test('whole-video timing also works with H3 Reference, keyframes and matching Control cuts',async()=>{
 const image={tag:'@image1',role:'Character A',kind:'image',file:Buffer.from('image')}
 const ref={...base,model:'minimax-h3-fastvideo-omni-int8_r2v_turbo',pin:true,refs:[image],
  shots:['@image1 follows the boat.','','','']}
 const second=await sequenceRequest(ref,1)
 assert.match(second.positivePrompt,/<Subject 1> follows the boat/)
 assert.match(second.positivePrompt,/15–30 of 60/)
 assert.match(second.positivePrompt,/previous closing pose/)
 assert.equal(second.referenceImage,image.file)
 const guide={tag:'@video1',role:'Motion',kind:'video',timeline:true,seconds:70,start:10,file:'source.mp4'}
 const control={...base,model:'minimax-h3-ref2va-fp8_v2v_controlnet',refs:[guide],
  controlNet:{name:'pose',strength:1,preserveAudio:true},shots:['Copy @video1 in clay.','','','']}
 const clip=await sequenceRequest(control,3,async(file,start,duration)=>{
  assert.deepEqual([file,start,duration],['source.mp4',55,15])
  return Buffer.from('clip')
 })
 assert.equal(clip.referenceVideo.toString(),'clip')
 assert.match(clip.positivePrompt,/Copy the source video in clay/)
 assert.match(clip.positivePrompt,/45–60 of 60/)
})
