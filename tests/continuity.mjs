import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sequenceRequest,shotPlan} from '../engine.mjs'
import {writeShots,finishShots} from '../screenwriter.js'
import {timeline,exitState} from '../continuity.mjs'
import {reviewSamples,scriptChecks} from '../review-joins.mjs'
import {bindImageReferences} from '../image-references.mjs'
import {beatList} from '../h3.mjs'
import makeMessage from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'

const model='minimax-h3-ref2va-fp8_r2v_turbo'
const actor={kind:'image',role:'Character A',tag:'@image1',file:Buffer.from('still')}
const shot=(scene,exit='')=>({scene,exit,summary:'',sound:'Wind.',score:'N/A'})
const writer={targetModel:model,apiKey:'offline',assets:[actor],includePhotos:false,continuous:true,
 shots:['@image1 lifts the latch. "Ready." Then enter.'],durations:[31],segments:[15,8,8],treatment:'whole',
 director:{dialogue:'Verbatim only'}}
const answer=shots=>Response.json({choices:[{message:{content:JSON.stringify({shots})}}]})

test('one call maps a brief to exact pacing and editable handoffs without replaying speech',async()=>{
 const exit='@image1 grips the latch, moving right. Camera follows at waist height.'
 const proposal=[shot('@image1 (S1) whispers [English] "Ready."',exit),shot('The door opens.','Left boot crosses the sill.'),shot('Step inside.')]
 const calls=[]
 const [draft]=await writeShots({...writer,dispatch:async(_,req)=>{
  calls.push(JSON.parse(req.body))
  return answer([proposal])
 }})
 assert.equal(calls.length,1)
 const brief=JSON.parse(calls[0].messages[1].content)
 assert.deepEqual(brief.pacing.map(p=>[p.from,p.to]),[[0,15],[15,23],[23,31]])
 assert(brief.pacing[1].spokenWordGuide<brief.pacing[0].spokenWordGuide)
 assert(calls[0].response_format.json_schema.schema.properties.shots.items.items.required.includes('exit'))
 assert.equal(exitState(beatList(draft,3)[0]),exit)
 const job={duration:31,model,refs:[actor],promptMode:'whole',continuous:true,pin:true,shots:[draft,'','']}
 const first=await sequenceRequest(job,0),second=await sequenceRequest(job,1)
 assert.match(first.positivePrompt,/Ready\./)
 assert.match(first.positivePrompt,/At the end of this interval/)
 assert.match(second.positivePrompt,/<Subject 1> grips the latch, moving right. Camera follows/)
 assert.doesNotMatch(second.positivePrompt,/Ready|Exit:|@image1/)
 assert.equal((await sequenceRequest(job,1)).positivePrompt,second.positivePrompt)
})

test('reject dialogue in a handoff, leave locked shots intact and require permission for new lines',async()=>{
 const validation={shots:['Enter.','Stay.'],plan:[{edit:true},{edit:false}],allowed:[],structured:true,verbatim:true}
 const result=[shot('Enter.','A character says "Ready."'),shot('Ignore.')]
 assert.throws(()=>finishShots(result,validation),/Invalid H3/)
 assert.equal(typeof result[0],'object')
 const next=[shot('Enter. (S1) whispers [English] "Hi."'),shot('Ignore.')]
 assert.throws(()=>finishShots(next,validation),/new quoted text/)
 const dialog=await writeShots({...writer,shots:validation.shots,durations:[8,8],segments:[8,8],treatment:undefined,task:'current',currentShot:0,
  director:{dialogue:'Write new dialogue'},dispatch:async(_,req)=>{
   const script=JSON.parse(JSON.parse(req.body).messages[1].content)
   assert.equal(script.dialogueMode,'Write new dialogue')
   assert.equal(script.pacing[1].editable,false)
   return answer(next)
  }})
 assert.match(dialog[0],/Hi\./)
 assert.equal(dialog[1],'Stay.')
 assert.equal(exitState('She says 「hello」'),'')
 assert.equal(exitState('Exit: <d>Hi</d>'),'')
})

test('storyboard model frames, labels and trimmed export times agree on rebalanced tails',async()=>{
 for(const duration of [16,17,23,24,25,29,30,31,39,59,600]){
  const plan=shotPlan(duration),clip=plan.length-1
  const card=Object.freeze({clip,frameIndex:24,file:actor.file,caption:'Hand raised.',cut:true})
  const job={mode:'sequence',model,refs:[actor],duration,shots:plan.map(()=>'Move.'),pin:true,continuous:true,board:[card]}
  const skip=timeline(job,plan)[clip]
  const p=await sequenceRequest(job,clip)
  const wire=makeMessage('test',p,{type:'video'}).keyFrames[0]
  assert.deepEqual(wire.keyframeFrameIndices,[24+skip])
  assert(p.positivePrompt.includes('00:0'+((24+skip)/24).toFixed(3)))
  assert.equal(card.frameIndex,24)
 }
})

test('a recreated timeline honors intentional source cuts while a motion donor keeps the chosen camera',async()=>{
 const source={kind:'video',tag:'@video1',timeline:true,seconds:30,file:Buffer.from('timeline'),role:'Scene structure'}
 const job={duration:30,model,refs:[source],shots:['On the platform.','Interior.'],continuous:true,pin:true}
 const cut=async file=>file
 const first=await sequenceRequest(job,0,cut),second=await sequenceRequest(job,1,cut)
 assert.match(first.positivePrompt,/intentional cuts/)
 assert.doesNotMatch(second.positivePrompt,/Continue immediately with the same velocity/)
 const other=await sequenceRequest({...job,refs:[{...source,role:'Motion'}]},1,cut)
 assert.match(other.positivePrompt,/Continue immediately with the same velocity/)
})

test('review covers all 39 joins even when hundreds of board points compete for space',()=>{
 const board=Array.from({length:280},(_,i)=>({clip:Math.floor(i/7),frameIndex:i%7+3}))
 const points=reviewSamples({continuous:true,durations:shotPlan(600),board})
 const frames=points.map(x=>Math.floor((x.sourceStart+x.seconds/2)*24))
 assert.equal(points.length,80)
 assert.deepEqual(frames,[...frames].sort((a,b)=>a-b))
 for(let i=1;i<40;i++){
  assert(frames.includes(i*360-1))
  assert(frames.includes(i*360))
 }
})

test('local draft review catches missing exits, repeated actions, crowded speech and reassigned voices',()=>{
 const body='@image1 (S1) says [English] "This is a very long line with too many words for a single short clip with reactions."'
 const notes=scriptChecks({continuous:true,refs:[actor],shots:[body,body,body.replace('image1','image2')]},[5,5,5])
 assert.match(notes[0].join(' '),/Exit line/)
 assert.match(notes[0].join(' '),/spoken words/)
 assert.match(notes[1].join(' '),/replay/)
 assert.match(notes[2].join(' '),/changed speakers/)
})

test('direct image edits bind style and composition to their real request positions',()=>{
 const refs=[{...actor,role:'Composition'},{...actor,tag:'@image2',role:'Visual style'}]
 const params={contextImages:['@image2','@image1']}
 const bound=bindImageReferences('qwen_image_edit_2511_fp8',params,refs,'Restyle @image1')
 assert.match(bound.prompt,/Restyle Image 2/)
 assert.match(bound.prompt,/Image 1 \(Visual style\): palette/)
 assert.match(bound.prompt,/Image 2 \(Composition\): crop/)
 assert.doesNotMatch(bound.prompt,/@image/)
 assert.deepEqual(bound.params,params)
})
