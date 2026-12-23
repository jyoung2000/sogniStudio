import {test} from 'node:test'
import assert from 'node:assert/strict'
import {writeShots,h3Direction} from '../screenwriter.js'
import {sequenceRequest,sourceWindow} from '../engine.mjs'
import {newImageRole,framePrompt,dialogue,beatList} from '../h3.mjs'

const model='minimax-h3-fastvideo-omni-int8_r2v_turbo'
const image=(n,role)=>({tag:'@image'+n,role,kind:'image',file:'photo-'+n})
const layer=(scene,summary='',sound='Wind in the reeds.',score='N/A')=>({scene,summary,sound,score})
const job={model,refs:[image(1,'Character A'),image(2,'Character B')],duration:8,shots:['@image1 faces @image2']}
const writer={includePhotos:false,includeVideoFrames:false,apiKey:'mock',assets:job.refs,targetModel:model,shots:job.shots,durations:[8]}
function respond(t,shots) {
  return t.mock.method(globalThis,'fetch',async(url,p)=>Response.json({
    choices:[{message:{content:JSON.stringify({shots})}}]
  }))
}

test('new people stay separate, explicit additional views merge, role scopes stay distinct',async()=>{
  const refs=[]
  for(let i=1;i<=5;i++) refs.push(image(i,newImageRole(refs)))
  assert.deepEqual(refs.map(r=>r.role),['Character A','Character B','Character C','Separate subject','Separate subject'])
  refs.push(image(6,'Character A'),image(7,'Wardrobe'),image(8,'Setting'),image(9,'Visual style'))
  const {positivePrompt:p}=await sequenceRequest({...job,refs,shots:['@image1 and @image2 wave to @image5.']},0)
  assert.match(p,/<Picture 1> and <Picture 6>/)
  assert.match(p,/<Subject 1> and <Subject 2> wave to <Subject 5>/)
  assert.match(p,/attribute_transfer - garment/)
  assert.match(p,/weak_reference - palette/)
  assert.match(p,/location, layout/)
  assert.doesNotMatch(p,/@image/)
})

test('Sogni audio offsets, speaker tags, signs, ambient effects and score survive independently',async()=>{
  const refs=[{...image(1,'Character A'),persona:'@May',sheet:true},
    {tag:'@video1',kind:'video',seconds:5,role:'Camera movement',hasAudio:true},
    {tag:'@audio1',kind:'audio',role:'Voice for @May',persona:'@May'}]
  const {positivePrompt:p}=await sequenceRequest({...job,refs,shots:[
    '@May (S1) whispers [French] "Attends." A sign reads "ICI".\nSummary: @May signals a halt.\nSound: A latch clicks.\nScore: Two cello notes.'
  ]},0)
  assert.match(p,/<Audio 2> guides the voice timbre of <Subject 1> \(S1\)/)
  assert.match(p,/camera path, framing changes and speed only/)
  assert.match(p,/<d>\[French\] Attends\.<\/d> A sign reads "ICI"/)
  assert.equal(p.split('Attends.').length,2)
  assert.match(p,/overall_soundscape:\nA latch clicks\.\n\nnon_diegetic_music:\nTwo cello notes\./)
  assert.match(p,/panels show views of one character/)
  assert.deepEqual([...p.matchAll(/^(\w+):$/gm)].map(m=>m[1]),
    ['subject_definitions','summary','retention_analysis','detailed_description','overall_soundscape','non_diegetic_music'])
  assert.equal(dialogue('The sign reads "Open"'),'The sign reads "Open"')
})

test('one editable minute, four separate requests, one spoken line at the end',async t=>{
  const beats=[layer('@image1 waits.'),layer('@image1 opens the door.'),layer('@image2 steps inside.'),
    layer('@image2 (S1) says [English] "Home."','@image2 stops on the mat.','Key rattles.')]
  const call=respond(t,[beats])
  const [master]=await writeShots({...writer,shots:['@image1 lets @image2 in. At the end she says "Home."'],
    treatment:'whole',durations:[60],segments:[15,15,15,15]})
  assert.equal(call.mock.callCount(),1)
  const request=JSON.parse(call.mock.calls[0].arguments[1].body)
  assert.deepEqual(JSON.parse(request.messages[1].content).renderPlan.map(c=>c.start),[0,15,30,45])
  assert.equal(request.response_format.json_schema.schema.properties.shots.items.minItems,4)
  assert.equal(beatList(master,4).length,4)
  const full={...job,duration:60,shots:[master,'','',''],promptMode:'whole',pin:true}
  for(let i=0;i<4;i++){
    const {positivePrompt:p}=await sequenceRequest(full,i)
    assert.equal(p.includes('Home.'),i===3)
    assert.equal(p.includes('opens the door'),i===1)
    assert.equal(p.includes('<Picture 3> is the keyframe'),i>0)
    assert.doesNotMatch(p,/Beat \d|Full story|@image/)
  }
  assert.throws(()=>sourceWindow({...full,duration:30,shots:[master,'']},0),/beats/)
})

test('bad nested length, missing scene, extra dialogue and fabricated asset fail before drafting',async t=>{
  const args={...writer,treatment:'whole',segments:[8,8],durations:[16],shots:['"Hi"']}
  for(const [value,pattern] of [
    [[layer('"Hi"')],/beats/],[[layer('"Hi"'),layer('')],/Invalid H3/],
    [[layer('"Hi"'),layer('"Hi"')],/repeated/],[[layer('"Hi"'),layer('@image3')],/reference/]
  ]){
    const call=respond(t,[value])
    await assert.rejects(writeShots(args),pattern)
    call.mock.restore()
  }
})

test('text and image anchors use base fields, existing full prompts and other models stay intact',async()=>{
  const params={referenceImage:'@image2',referenceImageEnd:'@image1',frames:141,positivePrompt:'@image2 turns to @image1.\nSound: Wind.'}
  const model='minimax-h3-fl2va-fp8_flf2v_balanced'
  const p=framePrompt(params,{params,model})
  assert.match(p,/5\.83-second/)
  assert.equal(framePrompt({...params,frames:undefined,duration:6},{params,model}),p)
  assert.match(p,/integrated_multimodal_description: \[Shot 1\] <Picture 1> turns to <Picture 2>/)
  assert.equal(framePrompt({...params,positivePrompt:p},{params,model}),p)
  assert.equal(framePrompt(params,{params,model:'wan3'}),params.positivePrompt)
  assert.match(h3Direction(model),/bridge/)
  assert.match(h3Direction('minimax-h3-ref2va-fp8_v2v_controlnet'),/preserve source/)
  const {positivePrompt:text}=await sequenceRequest({...job,model:'minimax-h3-fl2va-fp8_t2v',refs:[],shots:['Lock off.\nSound: N/A\nScore: N/A']},0)
  assert.match(text,/overall_soundscape: N\/A\n\nnon_diegetic_music: N\/A/)
})

test('every bundled H3 variant selects its own writing instructions',async()=>{
 const {readFileSync}=await import('node:fs')
 const models=JSON.parse(readFileSync('web/models.json')).map(m=>m.id).filter(id=>id.startsWith('minimax-h3-'))
 assert.ok(models.length>=25)
 for(const id of models){
  const guide=h3Direction(id)
  assert.ok(guide,id)
  if(id.includes('fastvideo'))assert.match(guide,/FastH3/)
  if(id.includes('_r2v'))assert.match(guide,/six Ref2VA/)
  if(id.includes('_t2v'))assert.match(guide,/three H3 fields/)
  if(id.includes('_flf'))assert.match(guide,/second composition/)
  if(/_ia?2v/.test(id))assert.match(guide,/supplied composition/)
  if(/_(a2v|ia2v|flfa2v)/.test(id))assert.match(guide,/uploaded audio/)
  if(id.endsWith('_2stage'))assert.match(guide,/same duration/)
 }
 assert.equal(h3Direction('other'),'')
})
