import test from 'node:test'
import assert from 'node:assert/strict'
import {importFile,importProject,listedPrompt} from '../history-import.js'
import {readStorage} from '../history-inputs.js'
import {render} from '../engine.mjs'

const image=Buffer.from('89504e470d0a1a0a1700','hex')
const video=Buffer.from('000000146674797069736f6d','hex')
const audio=Buffer.from('RIFF0000WAVE')
const j={id:'p1',origin:'remote',media:'image',model:'z_image_turbo_bf16',shots:['2 renders · Sogni']}
const client=(status,extra={})=>({projects:{getStatus:async()=>status,...extra}})
const link=type=>'https://storage.example.org/'+type+'?signature=test'
function tagged(settings){
 const note=Buffer.from('Sogni\0'+JSON.stringify(settings))
 const size=Buffer.alloc(4);size.writeUInt32BE(note.length)
 return new Blob([image.subarray(0,8),size,'tEXt',note,Buffer.alloc(8),'IEND',Buffer.alloc(4)])
}
function storage(t,all={}){
 const calls=[]
 t.mock.method(globalThis,'fetch',async (url,request)=>{
  assert.equal(request.credentials,'omit')
  assert.equal(request.referrerPolicy,'no-referrer')
  assert.equal(request.redirect,'error')
  assert.equal(request.headers,undefined)
  calls.push(url)
  const bytes=all[url]
  return bytes?new Response(bytes):new Response(null,{status:404})
 })
 return calls
}

test('list and import select the worker prompt matching a render, even under a shared project prompt',async t=>{
 const calls=storage(t)
 const record={positivePrompt:'Shared template',jobs:[
  {id:'first',status:'jobCompleted',prompt:'A cat',seedUsed:5},
  {id:'worker',imgID:'second',status:'jobCompleted',settings:{prompt:'A dog'},seedUsed:0}
 ]}
 assert.equal(listedPrompt(record),'A cat')
 assert.equal(listedPrompt(record,'second'),'A dog')
 const item=await importProject({j:{...j,record},client:client({completedWorkerJobs:[
  {id:'first',positivePrompt:'Another cat'}, {id:'second',params:{height:512,width:512,steps:8}}
 ]}),renderId:'second',withReferences:false})
 assert.deepEqual(item.shots,['A dog'])
 assert.deepEqual(item.params,{height:512,width:512,steps:8,seed:0})
 assert.deepEqual(item.warnings,[])
 assert.deepEqual(calls,[])
})

test('a missing render prompt falls back to project or exact embedded metadata, never a sibling',async t=>{
 const calls=storage(t)
 const jobs=[null,{id:'first',positivePrompt:'Sibling'},{id:'second'}]
 assert.equal(listedPrompt({jobs},'second'),'')
 assert.equal(listedPrompt({jobs,params:{positive_prompt:'Fallback'}},'second'),'Fallback')
 assert.equal(listedPrompt({jobs:[{id:'second',parentRequest:{prompt:'Original'}}]},'second'),'Original')
 assert.equal(listedPrompt(null,'second'),'')
 assert.equal(listedPrompt({jobs:null}),'')
 const lookups=[]
 const item=await importProject({j,client:client({completedWorkerJobs:jobs}),renderId:'second',
  getArchivedResult:async id=>{lookups.push(id);return tagged({prompt:'Original file'})}})
 assert.deepEqual(item.shots,['Original file'])
 assert.deepEqual(lookups,['second'])
 assert.deepEqual(calls,[])
})

test('a restricted or unknown render cannot be restored by selecting it explicitly',async t=>{
 const calls=storage(t)
 const jobs=[{id:'a',prompt:'Visible'},{id:'b',prompt:'Unavailable'}]
 const record={jobs:[...jobs,{id:'b',result:{mediaEncrypted:true}}],positivePrompt:'Parent'}
 assert.equal(listedPrompt(record,'b'),'')
 assert.equal(listedPrompt(record,'a'),'Visible')
 assert.equal(listedPrompt({...record,sensitiveContentWithheld:true},'a'),'')
 for(const renderId of ['b','missing','../bad']){
  await assert.rejects(importProject({j:{...j,record},client:client({completedWorkerJobs:jobs}),renderId}),/render/)
 }
 assert.deepEqual(calls,[])
})

test('raw status and worker request restore nested settings, zero seed and the intended render',async t=>{
 const calls=storage(t,{[link('guide')]:image})
 const status={id:'p1',model:{id:'sdxl'},hasGuideImage:true,denoiseStrength:'0.75',stepCount:16,
  completedWorkerJobs:[{id:'j1',seedUsed:0,result:{metadata:{negative_prompt:'noise'}}},{id:'j2',seedUsed:19}],
  request:{jobRequest:{keyFrames:[{modelID:'wrong',positivePrompt:'A street in the rain',width:912,height:1152,
    guidanceScale:0,stylePrompt:'Noir',comfySampler:'euler',comfyScheduler:'normal',
    tokenType:'sogni',billingMode:'tokens',disableNSFWFilter:true,apiKey:'do not retain',numberOfMedia:45}]}}}
 const result=await importProject({j,client:client(status,{downloadUrl:async params=>{
  assert.deepEqual(params,{jobId:'p1',type:'startingImage'})
  return link('guide')
 }})})
 assert.deepEqual(result.shots,['A street in the rain'])
 assert.equal(result.model,'sdxl')
 assert.deepEqual(result.params,{width:912,height:1152,steps:16,guidance:0,seed:0,negativePrompt:'noise',
  stylePrompt:'Noir',sampler:'euler',scheduler:'normal',startingImageStrength:0.25,startingImage:'@image1'})
 assert.equal(result.refs[0].file.type,'image/png')
 assert.deepEqual(calls,[link('guide')])
 assert.match(result.warnings.join(' '),/batch/)
 assert.doesNotMatch(JSON.stringify(result),/signature|apiKey|tokens/)
})

test('use cached result metadata when status has expired, with no result-as-input substitution',async t=>{
 const calls=storage(t)
 const record={id:'p1',jobs:[{id:'jobId',imgID:'resultId',status:'jobCompleted',seedUsed:12,
  parentRequest:{params:{negativePrompt:'fog',modelId:j.model}}}]}
 const cli=client({}, {getStatus:async()=>{throw Error('expired')}})
 const getArchivedResult=async id=>{
  assert.equal(id,'resultId')
  return tagged({params:{positivePrompt:'On the bay',seed:3,width:800,height:960,steps:9,guidanceScale:3.25,
   startingImage:'https://untrusted.example/secret'}})
 }
 const result=await importProject({j:{...j,record},client:cli,getArchivedResult})
 assert.deepEqual(result.params,{seed:12,width:800,height:960,guidance:3.25,steps:9,negativePrompt:'fog'})
 assert.deepEqual(result.shots,['On the bay'])
 assert.deepEqual(result.refs,[])
 assert.equal(result.record,undefined)
 assert.deepEqual(calls,[])
})

test('expired output URL refreshes once for signed metadata, no download for save-only references',async t=>{
 const calls=storage(t,{[link('new')]:tagged({prompt:'Prompt in file',seed:0})})
 const cli=client({completedWorkerJobs:[{id:'render',resultUrl:link('stale')}],startingImage:link('unused')},{
  downloadUrl:async p=>{assert.deepEqual(p,{jobId:'p1',imageId:'render',type:'complete'});return link('new')}
 })
 const result=await importProject({j,client:cli,withReferences:false})
 assert.deepEqual(calls,[link('stale'),link('new')])
 assert.deepEqual(result.shots,['Prompt in file'])
 assert.equal(result.params.seed,0)
 assert.deepEqual(result.refs,[])
})

test('nested image-edit uploads restore with expected ordinals when one URL expires',async t=>{
 const calls=storage(t,{[link('front')]:image,[link('side')]:image})
 const cli=client({settings:JSON.stringify({positive_prompt:'A flight suit',context_images:[
  {url:link('front')},{id:'stale'},link('side')]})},{
  downloadUrl:async p=>{assert.deepEqual(p,{jobId:'p1',type:'contextImage2',imageId:'stale'});throw Error('expired')}
 })
 const result=await importProject({j:{...j,model:'qwen_image_edit_2511_fp8'},client:cli})
 assert.deepEqual(result.shots,['A flight suit'])
 assert.deepEqual(result.params.contextImages,['@image1','@image2','@image3'])
 assert.deepEqual(result.refs.map(a=>a.tag),['@image1','@image3'])
 assert.deepEqual(result.missing,[{kind:'image',tag:'@image2',name:'contextImage2'}])
 assert.deepEqual(calls,[link('front'),link('side')])
 assert.doesNotMatch(JSON.stringify(result),/signature|expired/)
})

test('Sogni H3 keyFrame restores original uploaded media in SDK order and re-expands on render',async t=>{
 const jobs=[]
 const calls=storage(t,{[link('referenceImage')]:image,[link('contextImage2')]:image,
  [link('referenceVideo1')]:video,[link('referenceAudio1')]:audio})
 const sign=async p=>{jobs.push(p);return link(p.id||p.type)}
 const cli=client({request:{keyFrames:[{positivePrompt:'<Picture 2> walks',hasReferenceImage:true,hasContextImage2:true,
   hasReferenceAudio1:true,hasReferenceVideo1:true,referenceVideo1DurationSeconds:7,frames:175,fps:24,generateAudio:false}]}},
  {downloadUrl:sign,mediaDownloadUrl:sign})
 const result=await importProject({j:{...j,model:'minimax-h3-ref2va-fp8_r2v',media:'video'},client:cli})
 assert.deepEqual(result.params,{frames:175,fps:24,generateAudio:false,referenceImage:'@image1',contextImages:['@image2'],
  referenceVideo:'@video1',referenceAudio:'@audio1',referenceVideoDurations:[7]})
 assert.deepEqual(jobs,[{jobId:'p1',type:'referenceImage'},{jobId:'p1',type:'contextImage2'},
  {jobId:'p1',type:'referenceVideo',id:'referenceVideo1'},{jobId:'p1',type:'referenceAudio',id:'referenceAudio1'}])
 assert.equal(calls.length,4)
 assert.deepEqual(result.refs.map(a=>a.file.type),['image/png','image/png','video/mp4','audio/wav'])
 assert.equal(result.refs[2].seconds,7)
 let request
 const execute={projects:{create:async p=>{
  request=p
  return {id:'new',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob([video])}]}
 }}}
 await render(result,0,execute,null,async()=>{})
 assert.equal(request.positivePrompt,result.shots[0])
 assert.equal(request.referenceImage,result.refs[0].file)
 assert.equal(request.contextImages[0],result.refs[1].file)
 assert.equal(request.referenceVideo,result.refs[2].file)
 assert.equal(request.referenceAudio,result.refs[3].file)
})

test('withheld, encrypted, invalid and oversized media never become inputs',async t=>{
 const calls=storage(t,{[link('markup')]:'<html>Not an image</html>'})
 for(const extra of [{mediaEncrypted:true},{completedWorkerJobs:[{id:'hidden',triggeredNSFWFilter:true}]}]){
  const result=await importProject({j,client:client({...extra,startingImage:link('reference')})})
  assert.equal(result.refs.length,0)
  assert.equal(result.shots[0],'')
  assert.match(result.warnings.join(' '),/withheld/)
 }
 for(const url of ['http://example.org/a','https://user:pass@storage.example.org/','https://127.0.0.1/',
  'https://[::1]/','https://api.sogni.ai/','https://host.local/','https://localhost/'])
  await assert.rejects(readStorage(url,'image'))
 assert.deepEqual(calls,[])
 await assert.rejects(readStorage(link('markup'),'image',undefined,3))
 const invalid=await importProject({j,client:client({params:{startingImage:link('markup')}})})
 assert.equal(invalid.refs.length,0)
 assert.deepEqual(invalid.missing.map(x=>x.tag),['@image1'])
})

test('changing accounts during lookup cancels all remaining downloads',async t=>{
 const calls=storage(t)
 const controller=new AbortController()
 const cli=client({startingImage:true},{downloadUrl:async()=>{controller.abort();return link('guide')}})
 await assert.rejects(importProject({j,client:cli,signal:controller.signal}),{name:'AbortError'})
 assert.deepEqual(calls,[])
})

test('saved local file imports settings and missing input tags without any network calls',async t=>{
 const calls=storage(t)
 const file=tagged({jobRequest:{keyFrames:[{modelID:'qwen_image_edit_2511_fp8',positivePrompt:'Amber jacket',
  guidanceScale:1,hasContextImage1:true,hasContextImage2:true,hasContextImage3:false,
  contextImages:[link('do-not-fetch')]}]}})
 const result=await importFile(file)
 assert.deepEqual(result.shots,['Amber jacket'])
 assert.equal(result.media,'image')
 assert.equal(result.model,'qwen_image_edit_2511_fp8')
 assert.deepEqual(result.params,{guidance:1,contextImages:['@image1','@image2']})
 assert.deepEqual(result.missing.map(x=>x.tag),['@image1','@image2'])
 assert.deepEqual(result.refs,[])
 await assert.rejects(importFile(new Blob(['not metadata'])),/No generation settings/)
 assert.deepEqual(calls,[])
})

test('embedded metadata can recover confirmed slots from the API but never supplies a fetch URL',async t=>{
 const calls=storage(t,{[link('photo')]:image})
 const status={completedWorkerJobs:[{id:'r1',seedUsed:75}]}
 const cli=client(status,{downloadUrl:async p=>{
  assert.deepEqual(p,{jobId:'p1',type:'contextImage1'})
  return link('photo')
 }})
 const result=await importProject({client:cli,j:{...j,model:'qwen_image_edit_2511_fp8'},
  getArchivedResult:async()=>tagged({prompt:'Winter',hasContextImage1:true,contextImages:[link('ignored')]})})
 assert.deepEqual(result.params,{seed:75,contextImages:['@image1']})
 assert.deepEqual(result.refs.map(x=>x.tag),['@image1'])
 assert.deepEqual(calls,[link('photo')])
})

test('legacy worker control fields, frame indices and missing audio preserve SDK structure',async t=>{
 const calls=storage(t,{[link('front')]:image,[link('keyframe')]:image})
 const params={positivePrompt:'<Picture 1> waves. Keyframe <Picture 2>.',referenceImage:link('front'),
  keyframeFrameIndices:[21],hasKeyframeImage1:true,hasReferenceAudio1:true,currentControlNetsJob:[
   {name:'pose',controlStrength:0.5,preserveAudio:false,controlGuidanceStart:0,controlGuidanceEnd:1}]}
 const cli=client({request:{keyFrames:[params]}},{downloadUrl:async p=>{
  assert.deepEqual(p,{jobId:'p1',type:'keyframeImage1'})
  return link('keyframe')
 }})
 const result=await importProject({client:cli,j:{...j,model:'minimax-h3-ref2va-fp8_r2v',media:'video'}})
 assert.deepEqual(result.params,{referenceImage:'@image1',keyframes:[{frameIndex:21,image:'@image2'}],
  controlNet:{name:'pose',strength:0.5,preserveAudio:false,guidanceStart:0,guidanceEnd:1},referenceAudio:'@audio1'})
 assert.deepEqual(result.missing.map(x=>x.tag),['@audio1'])
 assert.deepEqual(calls,[link('front'),link('keyframe')])
})

test('typed inputs resolve exact old owners, expire independently and retain explicit context order',async t=>{
 const calls=storage(t,{[link('fresh')]:image,[link('last')]:image})
 const signed=[]
 const status={projectSettings:{input_assets:[
  {slot:'context_image_3',download_url:link('last')},
  {role:'contextImage2',jobId:'missing',imageId:'missing-source'},
  {type:'contextImage1',job_id:'source-job',image_id:'front',signed_url:link('expired'),content_type:'image/png'}
 ]}}
 const cli=client(status,{downloadUrl:async p=>{
  signed.push(p)
  if(p.jobId==='missing')throw Object.assign(Error('That input is unavailable.'),{status:403})
  return link('fresh')
 }})
 const result=await importProject({j:{...j,model:'flux3_image_klein_sd_int8_convrot'},client:cli})
 assert.deepEqual(result.params.contextImages,['@image1','@image2','@image3'])
 assert.deepEqual(result.refs.map(x=>x.tag),['@image1','@image3'])
 assert.deepEqual(result.missing,[{kind:'image',tag:'@image2',name:'contextImage2'}])
 assert.deepEqual(calls,[link('expired'),link('fresh'),link('last')])
 assert.deepEqual(signed,[{jobId:'source-job',type:'contextImage1',imageId:'front',contentType:'image/png'},
  {jobId:'missing',type:'contextImage2',imageId:'missing-source'}])
 assert.doesNotMatch(JSON.stringify(result),/signature|source-job|missing-source/)
})

test('mixed typed images, video and audio preserve per-kind order even when links change',async t=>{
 const calls=storage(t,{[link('im1')]:image,[link('im2')]:image,[link('music')]:audio,[link('fresh')]:video})
 const status={request:{inputs:{mediaReferences:[
  {kind:'image',url:link('im1')},{kind:'audio',url:link('music')},
  {kind:'video',jobId:'exact',id:'referenceVideo2',downloadUrl:link('old')},{kind:'image',url:link('im2')}
 ]}}}
 const signed=[]
 const cli=client(status,{mediaDownloadUrl:async p=>{signed.push(p);return link('fresh')}})
 const result=await importProject({j:{...j,media:'video',model:'minimax-h3-ref2va-fp8_r2v'},client:cli})
 assert.deepEqual(result.params,{referenceImage:'@image1',contextImages:['@image2'],referenceVideo:'@video1',referenceAudio:'@audio1'})
 assert.deepEqual(signed,[{jobId:'exact',id:'referenceVideo2',type:'referenceVideo'}])
 assert.deepEqual(calls,[link('im1'),link('im2'),link('old'),link('fresh'),link('music')])
})

test('probe sparse edit models using only project slots and stop at the first absent optional asset',async t=>{
 const calls=storage(t,{[link('one')]:image,[link('two')]:image})
 const signed=[]
 const cli=client({positivePrompt:'Match pose'},{downloadUrl:async p=>{
  signed.push(p)
  return link(({contextImage1:'one',contextImage2:'two'})[p.type]||'no')
 }})
 const result=await importProject({j:{...j,model:'flux3_image_klein_sd_int8_convrot'},client:cli})
 assert.deepEqual(result.params.contextImages,['@image1','@image2'])
 assert.deepEqual(result.missing,[])
 assert.deepEqual(signed,['contextImage1','contextImage2','contextImage3'].map(type=>({type,jobId:j.id})))
 assert.deepEqual(calls,[link('one'),link('two'),link('no')])
})

test('archive hints and cache lookups are scoped to the requested render and never used for withheld bytes',async t=>{
 const calls=storage(t)
 const status={prompt:'On a bridge',steps:12,width:1024,height:1024,
  completed_worker_jobs:[{id:'other',status:'completed'},{img_id:'chosen',status:'completed'}]}
 const recoveries=[]
 const getArchivedResult=async id=>{
  assert.equal(id,'chosen')
  return tagged({hasGuideImage:true})
 }
 const result=await importProject({j,renderId:'chosen',client:client(status),getArchivedResult,
  recoverInput:async({projectId,renderId,kind,slot})=>{
   recoveries.push({projectId,renderId,kind,slot})
   return new Blob([image])
  }})
 assert.deepEqual(recoveries,[{projectId:'p1',renderId:'chosen',kind:'image',slot:'startingImage'}])
 assert.equal(result.params.startingImage,'@image1')
 assert.equal(result.refs[0].file.type,'image/png')
 for(const opts of [{mediaEncrypted:true,startingImage:true},{startingImage:{url:link('private'),media_encrypted:true}},
  {startingImage:{sensitiveContentWithheld:true}},{startingImage:{result:{mediaEncrypted:true}}}]){
  const item=await importProject({j,client:client(opts),recoverInput:async()=>{recoveries.push('unexpected')}})
  assert.deepEqual(item.refs,[])
 }
 assert.equal(recoveries.length,1)
 assert.deepEqual(calls,[])
})

test('wire frame timings, masks and explicit reference numbered flags stay in their original SDK fields',async t=>{
 const calls=storage(t,{[link('referenceImage')]:image,[link('contextImage2')]:image,[link('keyframeImage1')]:image})
 const cli=client({request:{keyFrames:[{hasReferenceImage1:true,hasReferenceImage2:true,hasReferenceVideo1:false,
  hasReferenceAudio1:false,keyframeFrameIndices:[12],hasKeyframeImage1:true}]}},
 {downloadUrl:async p=>link(p.type)})
 const item=await importProject({j:{...j,media:'video',model:'minimax-h3-ref2va-fp8_r2v'},client:cli})
 assert.deepEqual(item.params,{referenceImage:'@image1',contextImages:['@image2'],keyframes:[{image:'@image3',frameIndex:12}]})
 assert.deepEqual(calls,[link('referenceImage'),link('contextImage2'),link('keyframeImage1')])
})

test('explicit previous-output bindings use only that exact artifact or its own renewed URL',async t=>{
 const calls=storage(t,{[link('refreshed')]:image})
 const owners=[],mint=[]
 const status={contextImages:[
  {sourceProjectId:'earlier',sourceRenderId:'A',url:link('expired')},
  {jobId:'different',type:'complete',imageId:'B'},
  {jobId:'p1',type:'complete',imageId:'same-project'},
  {projectId:'unrelated',outputId:'../bad'}
 ]}
 const cli=client(status,{downloadUrl:async p=>{mint.push(p);return link('refreshed')}})
 const result=await importProject({j:{...j,model:'flux3_image_klein_sd_int8_convrot'},client:cli,
  getSourceResult:async(p,id)=>{owners.push([p,id]);return p==='earlier'?new Blob([image]):null}})
 assert.deepEqual(owners,[['earlier','A'],['different','B']])
 assert.deepEqual(mint,[{jobId:'different',imageId:'B',type:'complete'}])
 assert.deepEqual(calls,[link('refreshed')])
 assert.deepEqual(result.refs.map(a=>a.tag),['@image1','@image2'])
 assert.deepEqual(result.missing.map(a=>a.tag),['@image3','@image4'])
})

test('rate limit stops further signed lookups but remaining exact local copies can still recover',async t=>{
 const calls=storage(t)
 const signed=[]
 const cli=client({contextImageCount:3},{downloadUrl:async p=>{
  signed.push(p)
  throw Object.assign(Error('Slow down'),{status:429})
 }})
 const item=await importProject({j:{...j,model:'qwen_image_edit_2511_fp8'},client:cli,
  recoverInput:async({slot,read})=>slot==='contextImage3'?new Blob([image]):read()})
 assert.deepEqual(signed,[{jobId:'p1',type:'contextImage1'}])
 assert.deepEqual(item.refs.map(r=>r.tag),['@image3'])
 assert.deepEqual(item.missing.map(r=>r.tag),['@image1','@image2'])
 assert.match(item.warnings.join(' '),/limited/)
 assert.deepEqual(calls,[])
})

test('URL-only references stay local through reuse and get fresh links only upon rendering',async t=>{
 const trace=[],rows=[]
 const input={...j,media:'video',model:'wan3.0-video'}
 const cli=client({positivePrompt:'Image 1 moves',referenceImageUrls:['https://example.org/expired?signature=no']})
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  trace.push(options.method)
  if(options.method==='PUT'){
   assert.equal(options.body.type,'image/png')
   assert.equal(url,link('upload'))
   return new Response()
  }
  assert.equal(options.headers['api-key'],'offline')
  return Response.json({status:'success',data:{uploadUrl:link('upload'),downloadUrl:link('new')}})
 })
 const slot='referenceImageUrls:0',file=new File([image],'photo.png',{type:'image/png'})
 const archive=()=>({slots:new Map([[slot,{kind:'image'}]]),read:async(kind,key)=>key===slot&&kind==='image'?file:null})
 const result=await importProject({client:cli,j:input,archive})
 assert.equal(trace.length,0)
 assert.deepEqual(result.params.referenceImageUrls,['@image1'])
 assert.equal(result.refs[0].file,file)
 assert.doesNotMatch(JSON.stringify(result),/signature|expired/)
 const worker={projects:{create:async p=>{
  rows.push(p)
  return {id:'new',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob([video])}]}
 }}}
 for(const contents of [file,image]){
  const local={...result,refs:[{...result.refs[0],file:contents,mimeType:'image/png'}]}
  await render(local,0,worker,null,async()=>{},'offline')
  assert.deepEqual(local.params.referenceImageUrls,['@image1'])
  assert.deepEqual(rows.at(-1).referenceImageUrls,[link('new')])
 }
 assert.deepEqual(trace,['GET','PUT','GET','GET','PUT','GET'])
})
