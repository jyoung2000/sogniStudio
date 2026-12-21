// Validate coordinates at the SDK boundary, not just the labels on Create.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {videoSize,videoSizes} from '../video-sizes.mjs'
import {isControl,isTextSequence,render,sequenceRequest} from '../engine.mjs'
import stitch from '../web/stitch.js'
import makeMessage from '../node_modules/@sogni-ai/sogni-client/dist-esm/Projects/createJobRequestMessage.js'

const catalog=JSON.parse(readFileSync(new URL('../web/models.json',import.meta.url)))
const ids=catalog.filter(m=>m.mediaType==='video').map(m=>m.id)
const two='minimax-h3-fastvideo-omni-int8_r2v_turbo_2stage'
const one=two.replace('_2stage','')
const turbo='minimax-h3-ref2va-fp8_r2v_turbo'
const video={kind:'video',file:Buffer.from('video'),tag:'@video1',timeline:true,seconds:30}
const image={role:'Character A',kind:'image',file:Buffer.from('photo'),tag:'@image1'}
const wire=p=>makeMessage('offline',p,{type:'video'}).keyFrames[0]
const job=model=>({
 mode:'sequence',model,duration:30,shots:['A boat','It turns'],media:'video',
 refs:isControl(model)?[video]:isTextSequence(model)?[]:[image],
 controlNet:isControl(model)?{name:'depth',strength:.5,preserveAudio:true}:undefined
})

test('legacy defaults and H3 grids use the real output and request dimensions',async()=>{
 assert.deepEqual(videoSizes('unknown-model'),[])
 assert.deepEqual(videoSizes('sam3_video_segment_fp16'),[])
 assert.equal(videoSize(one).id,'768')
 assert.equal(videoSize(turbo,'square').width,704)
 assert.equal(videoSize(turbo,'portrait').height,960)
 for(const [id,width,height] of [['768',1344,768],['1080',1920,1088],['1440',2688,1536]]){
  const selected=videoSize(two,'landscape',id)
  assert.deepEqual([selected.width,selected.height],[width,height])
  assert.deepEqual(selected.params,{width:width/2,height:height/2})
  assert.deepEqual(videoSize(two,'portrait',id).params,{width:height/2,height:width/2})
  assert.deepEqual(videoSize(two,'square',id).params,{width:height/2,height:height/2})
 }
 await assert.rejects(sequenceRequest({...job(one),videoResolution:'1440'},0),/supported resolution/)
 await assert.rejects(sequenceRequest({...job(turbo),videoResolution:'768'},0),/supported resolution/)
 assert.equal((await sequenceRequest({...job(two),square:true},0)).width,384)
})

test('all sequence shots, including a reloaded job and H3 Control, keep the chosen size and model',async()=>{
 for(const model of ids.filter(id=>isControl(id)||isTextSequence(id)||id.includes('_r2v'))){
  for(const {id,shape,width,height} of videoSizes(model)){
   const j={...job(model),portrait:shape==='portrait',square:shape==='square',videoResolution:id}
   for(const index of [0,1]){
    const p=await sequenceRequest(index?structuredClone(j):j,index,async()=>video.file)
    const request=wire(p),scale=model.endsWith('_2stage')?2:1
    assert.equal(request.modelID,model)
    assert.equal(request.width*scale,width)
    assert.equal(request.height*scale,height)
    assert.equal(request.width%32+request.height%32,0)
    assert.equal(p.billingMode,'subscription')
   }
  }
 }
})

test('single video presets reach the SDK, with model-specific resolution caps and source upscaling',async()=>{
 for(const model of ids){
  const sizes=videoSizes(model)
  if(model==='sam3_video_segment_fp16')continue
  assert.ok(sizes.length,model)
  if(/^seedance-.+-(fast|mini|flash)/.test(model))assert(sizes.every(c=>+c.id<=720))
  for(const choice of sizes){
   const upscale=choice.shape==='source'
   const params={...choice.params,...(upscale?{referenceVideo:'@video1'}:{duration:6})}
   if(model.includes('_r2v')||/_(i2v|ia2v|flf2v|flfa2v|s2v|animate)/.test(model))params.referenceImage='@image1'
   if(/_(flf2v|flfa2v)/.test(model))params.referenceImageEnd='@image1'
   if(/_(a2v|ia2v|flfa2v|s2v)/.test(model))params.referenceAudio='@audio1'
   if(/_(v2v|animate)/.test(model))params.referenceVideo='@video1'
   if(isControl(model))params.controlNet=job(model).controlNet
   const j={mode:'single',media:'video',model,params,shots:[upscale?'':'A boat'],
    refs:[image,video,{kind:'audio',tag:'@audio1',file:Buffer.from('audio')}]}
   let request
   const sdk={projects:{create:async p=>{
    request=wire(p)
    return {id:'offline',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob(['ok'])}]}
   }}}
   await render(j,0,sdk,null,async()=>{})
   if(upscale){
    assert.equal(request.upscaleResolution,+choice.id)
    assert.equal(request.hasReferenceVideo,true)
   }else{
    assert.equal(request.width,choice.params.width,model)
    assert.equal(request.height,choice.params.height,model)
    if(choice.params.ratio)assert.equal(request.ratio,choice.ratio,model)
   }
  }
 }
})

test('FFmpeg stitching preserves the delivered canvas in both paths',()=>{
 const folder=mkdtempSync(join(tmpdir(),'takechain-sizes-'))
 const exec=args=>execFileSync(process.env.FFMPEG||'ffmpeg',args,{cwd:folder})
 try{
  for(const mobile of [false,true]){
   const {width,height}=videoSize(two,mobile?'portrait':'landscape',mobile?'1440':'1080')
   exec(['-loglevel','error','-y','-f','lavfi','-i','color=blue:s='+width+'x'+height+':r=24','-t','0.25','-threads','1','clip.mp4'])
   exec(['-y',...stitch.prepareShot('clip.mp4',.25,'shot.mkv',{mobile,silent:true})])
   writeFileSync(join(folder,'list.txt'),"file 'shot.mkv'\nfile 'shot.mkv'\n")
   exec(['-y',...stitch.finishMovie('list.txt',.5,'final.mp4',mobile)])
   const observed=execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries','stream=width,height','-of','csv=s=x:p=0','final.mp4'],{cwd:folder,encoding:'utf8'})
   assert.equal(observed.trim(),width+'x'+height)
  }
 }finally{rmSync(folder,{recursive:true,force:true})}
})
