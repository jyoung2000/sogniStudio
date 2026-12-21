// Offline project creation and SDK serialization. No session or uploads.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {imageReferenceSpec,bindImageReferences} from '../image-references.mjs'
import {render} from '../engine.mjs'
import makeMessage from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'
import {getMaxContextImages} from '../node_modules/@sogni-ai/sogni-client/dist-esm/lib/validation.js'

const catalog=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url)))
const models=catalog.filter(m=>imageReferenceSpec(m.id))
const qwen='qwen_image_edit_2511_fp8'
const krea='krea2_general_edit_v2'
const klein='flux3_image_klein_sd_int8_convrot'
const ming='ming_image_02_design_int8_convrot'
const sam='sam3_image_segment_bf16'
const guide='z_image_turbo_bf16'
const prompt='A cat'
const photos=n=>Array.from({length:n},(_,i)=>({
 kind:'image',tag:'@image'+(i+1),file:new Blob(['photo'+i],{type:'image/png'})
}))

test('reference capabilities match the direct SDK fields and limits',()=>{
 for(const [id,min,max] of [[qwen,1,3],[krea,1,2],['flux1-dev-kontext_fp8_scaled',1,2],
  [klein,0,10],['flux2_dev_fp8',0,3],[ming,0,1],['gpt-image-2',0,16],['seedream-5-5',0,10]]){
  const spec=imageReferenceSpec(id)
  assert.equal(spec.field,'contextImages')
  assert.equal(spec.min,min)
  assert.equal(spec.max,max)
 }
 assert.equal(imageReferenceSpec(guide).field,'startingImage')
 assert.equal(imageReferenceSpec(sam).min,1)
 assert.equal(imageReferenceSpec('qwen_image_2512_fp8'),undefined)
 assert.equal(imageReferenceSpec('future_'+krea),undefined)
 for(const {id,mediaType} of models){
  const {min,max,field}=imageReferenceSpec(id)
  assert.equal(mediaType,'image')
  if(field==='contextImages')assert(max<=getMaxContextImages(id),id)
  if(min)assert.throws(()=>bindImageReferences(id,{},[],prompt),/reference photo/,id)
  else assert.deepEqual(bindImageReferences(id,{},[],prompt),{params:{},prompt:undefined},id)
  assert.throws(()=>bindImageReferences(id,{},photos(max+1),prompt),/only one|up to/,id)
 }
})

test('tagged queue entries reach the SDK with all files in order at maximum count',async()=>{
 for(const {id:model} of models){
  const {field,max}=imageReferenceSpec(model)
  const refs=photos(max)
  const {params}=bindImageReferences(model,{width:1024,height:1024},refs,prompt)
  const job={mode:'single',model,media:'image',params,shots:[prompt],refs}
  let sent
  const sdk={projects:{create:async p=>{
   sent=p
   return {id:'id',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob(['ok'])}]}
  }}}
  await render(job,0,sdk,null,async()=>{})
  const frame=makeMessage('id',sent,{type:'image'}).keyFrames[0]
  if(field==='startingImage'){
   assert.equal(sent.startingImage,refs[0].file,model)
   assert(frame.hasStartingImage,model)
   assert(!frame.hasContextImage1,model)
   if(model===sam)assert.equal(frame.sam3Prompt.text,prompt)
  }else{
   assert(!frame.hasStartingImage,model)
   refs.forEach((r,i)=>{
    assert.equal(sent.contextImages[i],r.file,model)
    assert(frame['hasContextImage'+(i+1)],model)
   })
  }
 }
})

test('manual order, exact tag numbers and character views survive reusing a prompt',()=>{
 const refs=photos(3)
 refs[1].persona=refs[2].persona='@Nova'
 const options=Object.freeze({contextImages:Object.freeze(['@image2','@image1']),seed:7})
 const args=[refs,'Place @Nova at @image1 near @Rowan','@Nova is a pilot.',[{handle:'Nova',name:'Nova'}]]
 const first=bindImageReferences(qwen,options,...args)
 assert.deepEqual(first.params,{contextImages:['@image2','@image1','@image3'],seed:7})
 assert.equal(first.prompt,'Place Nova (reference 1, 3) at Image 2 near @Rowan\nNova (reference 1, 3) is a pilot.')
 assert.deepEqual(bindImageReferences(qwen,first.params,...args),first)
 const many=photos(10)
 assert.equal(bindImageReferences(klein,{},many,'@image1, @image10').prompt,'Image 1, Image 10')
})

test('keep explicit guides, masks and ControlNet sources separate from edit references',()=>{
 const refs=photos(2)
 const options={startingImage:'@image2',startingImageStrength:0.8,controlNet:{image:'@image1'}}
 assert.deepEqual(bindImageReferences('legacy',options,refs,prompt).params,options)
 assert.deepEqual(bindImageReferences(klein,{startingImage:'@image1'},photos(1),prompt).params,{startingImage:'@image1'})
 const masked=bindImageReferences('gpt-image-2',{gptImageMask:'@image1'},refs,prompt)
 assert.deepEqual(masked.params,{gptImageMask:'@image1',contextImages:['@image2']})
 const imported=bindImageReferences(krea,{referenceImage:'@image2',contextImages:['@image1']},refs,prompt)
 assert.deepEqual(imported.params,{contextImages:['@image2','@image1']})
 const selection={sam3Prompt:{points:[{x:12,y:22,label:'positive'}]}}
 assert.deepEqual(bindImageReferences(sam,selection,photos(1),prompt).params.sam3Prompt,selection.sam3Prompt)
})

test('fail before queueing unsupported, missing, contradictory and unused inputs',()=>{
 const refs=photos(2)
 assert.throws(()=>bindImageReferences('unknown',{negativePrompt:'@image1'},refs,prompt),/unused/)
 assert.throws(()=>bindImageReferences(qwen,{contextImages:['@image1']},refs,prompt),/@image2 unused/)
 assert.throws(()=>bindImageReferences(qwen,{contextImages:['@image3']},refs,prompt),/Missing image/)
 assert.throws(()=>bindImageReferences(krea,{contextImages:'@image1'},refs,prompt),/list/)
 assert.throws(()=>bindImageReferences(klein,{startingImage:'@image2',contextImages:['@image1']},refs,prompt),/guide image or reference/)
 assert.throws(()=>bindImageReferences('moss_image_sft_int8_convrot',{startingImage:'@image1'},photos(1),prompt),/text only/)
 assert.throws(()=>bindImageReferences(ming,{transparentBackground:true},photos(1),prompt),/opaque/)
 assert.throws(()=>bindImageReferences('gpt-image-2',{gptImageMask:'@image1'},photos(1),prompt),/reference photo/)
 assert.throws(()=>bindImageReferences(krea,{gptImageMask:'@image1'},refs,prompt),/GPT Image model/)
 assert.throws(()=>bindImageReferences('seedream-5-5',{seedreamLayerDecomposition:true},refs,prompt),/one reference/)
 assert.throws(()=>bindImageReferences(sam,{},photos(1),'a'.repeat(241)),/240/)
})
