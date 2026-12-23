// Exercise routing and the real prompt/response validator for every image
// and video entry. This is offline. It cannot measure generation quality.
import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {assertIncluded} from '../plan-guard.mjs'
import {coverage} from '../coverage.mjs'
import {flow,isSequence} from '../catalog.js'
import {isTextSequence} from '../engine.mjs'
import {writeShots} from '../screenwriter.js'

const models=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url)))
for(const media of ['image','video']){
 const entries=models.filter(m=>m.mediaType===media)
 test('Screenwriter routing and Unlimited guard for '+entries.length+' '+media+' entries',async()=>{
  assert(entries.length>0)
  for(const m of entries){
   const workflow=flow(m),targetModel=m.id
   assert(workflow,targetModel)
   const sequence=media==='video'&&(isTextSequence(targetModel)||isSequence(targetModel))
   const check=()=>assertIncluded({mode:sequence?'sequence':'single',model:targetModel,media,continuous:sequence},models)
   if(coverage(m)==='included')check()
   else assert.throws(check,/Unlimited only/,targetModel)
   const prompt='A blue boat in a sunlit bay.'
   let seen=false
   const writer={stage(){},prepare:()=>async(_url,init)=>{
    const body=JSON.parse(init.body)
    const brief=JSON.parse(body.messages[1].content)
    assert.equal(brief.targetModel,targetModel)
    assert.equal(brief.workflow,workflow)
    assert.equal(brief.media,media)
    assert.equal(body.billing_mode,'subscription')
    assert(!body.sogni_tool_execution)
    const schema=body.response_format.json_schema.schema.properties.shots.items
    const answer=schema.type==='object'?{scene:prompt,sound:'Waves',summary:'Boat in bay',score:'N/A'}:prompt
    seen=true
    return Response.json({choices:[{message:{content:JSON.stringify({shots:[answer]})}}]})
   }}
   const result=await writeShots({writer,shots:[prompt],apiKey:'offline',targetModel,workflow,media,durations:[media==='video'?8:0]})
   assert(seen&&result[0].includes(prompt),targetModel)
  }
 })
}
