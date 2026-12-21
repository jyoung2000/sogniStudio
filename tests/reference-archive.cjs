// The Docker scheduler, private index and HTTP endpoints, without a live key.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {createHash,randomUUID}=require('node:crypto')
const {Readable}=require('node:stream')
const {setTimeout:sleep}=require('node:timers/promises')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {buildSync}=require('esbuild')
const {createArchive}=require('../archive.cjs')

const sha=s=>createHash('sha256').update(s).digest('hex')
const wallet='0x'+'Ab'.repeat(20),scope='inputs/v1/'+wallet.toLowerCase()
const project=id=>sha(scope+'/project/'+id),workflow=id=>sha(scope+'/workflow/'+id)
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/CTq7XQAAAABJRU5ErkJggg==','base64')
const video=Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431','hex')
const audio=Buffer.from('RIFF0000WAVEfmt 12345678901234567890')
const url=id=>'https://cdn.example/'+id+'?token=ephemeral'
function response(bytes,mime='image/png',statusCode=200,length=bytes.length){
 const stream=Readable.from([bytes.subarray(0,4),bytes.subarray(4)])
 return Object.assign(stream,{headers:{'content-length':String(length),'content-type':mime},statusCode})
}
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tc-input-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(dir+'/gallery')
 return dir
}
async function sync(archive){
 archive.action('sync','demo-token')
 for(let n=0;n<500;n++){
  if(!archive.status().running)return archive.status()
  await sleep(8)
 }
 throw Error('Sync stalled')
}
function fake(projects,flow,sign=()=>{throw Object.assign(Error('Missing'),{status:404})}){
 return async endpoint=>{
  const [pathname,query]=endpoint.split('?')
  if(pathname==='/v1/account/me')return {walletAddress:wallet}
  if(pathname==='/v1/jobs/list')return {jobs:projects.map(p=>({id:p.completedWorkerJobs[0].id,status:'jobCompleted',
   parentRequest:{id:p.id,model:p.model,appSource:'sogni-web'}}))}
  if(pathname.startsWith('/v2/projects/'))return {project:projects.find(p=>p.id===pathname.split('/').pop())}
  if(pathname==='/v1/creative-agent/workflows')return {workflows:flow?[{workflowId:flow.workflowId,status:'completed'}]:[]}
  if(pathname==='/v1/creative-agent/workflows/'+flow?.workflowId)return {workflow:flow}
  if(pathname.endsWith('/downloadUrl'))return sign(pathname,Object.fromEntries(new URLSearchParams(query)))
  throw Error('Unknown API path')
 }
}
const job=(id,fields={})=>({id,status:'jobCompleted',resultUrl:url('render'),...fields})
const base=(id,extra={})=>({id,model:{id:'qwen_image_edit_2511_fp8',mediaType:'image'},
 completedWorkerJobs:[job('selected')],...extra})

test('backup indexes off-app references before reuse, deduplicates bytes and serves protected HTTP after restart',async t=>{
 const dir=setup(t),uid=randomUUID(),requests=[],signatures=[]
 fs.mkdirSync(dir+'/'+uid)
 fs.writeFileSync(dir+'/'+uid+'/asset0',png)
 fs.writeFileSync(dir+'/queue.json',JSON.stringify([{uid,state:'Done',refs:[{tag:'@image1'}]}]))
 const modelId='minimax-h3-ref2va-fp8_r2v'
 const projectId='outside',renderId='selected'
 const info=base(projectId,{model:{id:modelId,mediaType:'video'},endTime:1730000000000,
  keyFrames:[{positivePrompt:'Private prompt',hasReferenceImage:true,hasContextImage2:true,
   hasReferenceVideo1:true,hasReferenceAudio1:true,durationSeconds:7,frameRate:24,numFrames:168}],
  completedWorkerJobs:[job(renderId,{resultUrl:url('video')}),job('two',{resultUrl:url('video')})]})
 const flow={workflowId:'hosted',media_references:[{kind:'image',url:url('host-photo')},
  {kind:'video',url:url('video')},{kind:'audio',url:url('mic')}],
  template:{inputs:[{type:'image',name:'background'}]},
  inputs:{background:url('host-photo'),portraitImage:url('host-photo'),prompt:url('private'),voicePrompt:url('secret'),
   imageCallback:url('webhook'),other:url('other')}}
 const read=fake([info],flow,(_path,{jobId,type,id})=>{
  signatures.push([jobId,type,id])
  return {downloadUrl:url(id||type)}
 })
 const request=async u=>{
  requests.push(u.pathname)
  if(['/referenceImage','/contextImage2','/host-photo'].includes(u.pathname))return response(png)
  if(['/video','/referenceVideo1'].includes(u.pathname))return response(video,'video/mp4')
  if(['/referenceAudio1','/mic'].includes(u.pathname))return response(audio,'audio/x-wav')
  throw Error('Unexpected download')
 }
 let archive=createArchive({dir,read,request})
 const first=await sync(archive)
 assert.equal(first.failed,0)
 assert.equal(first.referenceCount,3)
 assert.equal(first.items.length,1)
 assert.equal(signatures.length,4)
 assert.deepEqual(signatures.map(([project])=>project),Array(4).fill(projectId))
 assert.deepEqual(fs.readdirSync(dir+'/references').sort(),[sha(png),sha(video),sha(audio)].sort())
 assert.equal(fs.statSync(dir+'/references/'+sha(png)).ino,fs.statSync(dir+'/'+uid+'/asset0').ino)
 assert.equal(fs.statSync(dir+'/references/'+sha(video)).ino,fs.statSync(dir+'/gallery/'+first.items[0].file).ino)
 const images=archive.manifest(project(projectId)).items
 assert.equal(images.length,8)
 assert.deepEqual(images.filter(r=>r.renderId===renderId).map(r=>r.slot),
  ['referenceImage','contextImage2','referenceVideo1','referenceAudio1'])
 const files=archive.manifest(workflow('hosted')).items
 assert.deepEqual(files.map(f=>f.slot),['media:0','media:1','media:2','template:background','template:portraitImage'])
 assert.deepEqual(archive.manifest(sha('inputs/v1/other/project/'+projectId)),{items:[]})
 assert.deepEqual(archive.projects(sha(scope)),{projects:[{id:projectId,mediaType:'video',modelId,finishedAt:1730000000000,
  renderIds:[renderId,'two'],duration:7,fps:24,frames:168}]})
 assert.deepEqual(archive.projects(sha('inputs/v1/other')),{projects:[]})
 const prior=requests.length
 assert.doesNotMatch(requests.join(' '),/webhook|private|secret|other/)
 assert.doesNotMatch(fs.readFileSync(dir+'/archive.json','utf8'),/https:|ephemeral|demo-token|Private prompt|0xAb/)
 fs.unlinkSync(dir+'/'+uid+'/asset0')
 archive=createArchive({dir,read,request})
 assert.equal((await sync(archive)).failed,0)
 assert.equal(requests.length,prior)
 assert.equal(signatures.length,4)
 const source=images[0].source
 assert.deepEqual(fs.readFileSync(archive.input(source).path),png)
 const tmp=dir+'/worker.cjs'
 buildSync({absWorkingDir:path.resolve(__dirname,'..'),entryPoints:['server.cjs'],outfile:tmp,
  platform:'node',bundle:true,external:['bufferutil','utf-8-validate']})
 const worker=spawn(process.execPath,['-e',`
  const net=require('node:net'),listen=net.Server.prototype.listen
  net.Server.prototype.listen=function(port,host,...rest){
   if(port===8080)this.once('listening',()=>process.send(this.address().port))
   return listen.call(this,0,'127.0.0.1',...rest)
  }
  require('./worker.cjs')
 `],{cwd:dir,env:{...process.env,DATA_DIR:dir},stdio:['ignore','ignore','inherit','ipc']})
 t.after(async()=>{if(worker.exitCode===null){worker.kill();await once(worker,'exit')}})
 const [port]=await once(worker,'message',{signal:AbortSignal.timeout(10000)})
 const baseURL='http://127.0.0.1:'+port
 const get=(route,headers={'X-Takechain':'1'})=>fetch(baseURL+route,{headers})
 assert.deepEqual(await (await get('/archive-projects/'+sha(scope))).json(),archive.projects(sha(scope)))
 assert.deepEqual(await (await get('/archive-inputs/'+project(projectId))).json(),{items:images})
 const page='/archive-recipes/'+sha(scope)+'/0'
 assert.equal((await get(page,{})).status,400)
 const saved=await (await get(page)).json()
 assert.equal(saved.records.length,3)
 assert.equal(saved.records.find(x=>x.renderId==='selected').parameters.positivePrompt,'Private prompt')
 assert.doesNotMatch(JSON.stringify(saved),/ephemeral|cdn.example|demo-token/)
 const route='/archive-input/'+source
 assert.equal((await get(route,{})).status,400)
 assert.equal((await get(route,{'X-Takechain':'1',Origin:'https://untrusted.example'})).status,400)
 assert.equal((await get('/archive-input/'+sha('invalid'))).status,404)
 const response1=await get(route)
 assert.equal(response1.status,200)
 assert.equal(response1.headers.get('content-type'),'image/png')
 assert.equal(Number(response1.headers.get('content-length')),png.length)
 assert.deepEqual(Buffer.from(await response1.arrayBuffer()),png)
 const location=archive.input(source).path
 fs.renameSync(location,dir+'/outside')
 fs.symlinkSync(dir+'/outside',location)
 assert.equal((await get(route)).status,404)
})

test('legacy groups are revisited, withheld references skipped, stale links renewed and failed slots retried',async t=>{
 const dir=setup(t),calls=[],hits=[]
 const id='old',output=sha('render/old/selected'),group=sha('project/old/selected')
 fs.writeFileSync(dir+'/archive.json',JSON.stringify({ids:{[output]:null},files:{},groups:{[group]:[output]},saved:0}))
 const info=base(id,{contextImages:[url('stale'),url('missing'),{url:url('private'),mediaEncrypted:true}],
   completedWorkerJobs:[job('selected'),job('hidden',{sensitiveContentWithheld:true})]})
 const read=fake([info,base('hidden',{mediaEncrypted:true,contextImages:[url('secret')]})],null,(_path,p)=>{
  calls.push(p.type)
  return {downloadUrl:url(p.type)}
 })
 let round=0
 const request=async u=>{
  hits.push(u.pathname)
  if(u.pathname==='/contextImage1')return response(png)
  if(u.pathname==='/contextImage2'){
   if(round===0)return response(png,'image/png',200,png.length+1)
   return response(Buffer.concat([png,Buffer.from('another')]))
  }
  return response(png,'image/png',403)
 }
 const archive=createArchive({dir,read,request})
 const first=await sync(archive)
 assert.equal(first.referenceCount,1)
 assert.equal(first.failed,1)
 assert.deepEqual(calls,['contextImage1','contextImage2'])
 assert.deepEqual(hits,['/stale','/contextImage1','/missing','/contextImage2'])
 round++
 assert.equal((await sync(archive)).failed,0)
 assert.equal(archive.status().referenceCount,2)
 assert.deepEqual(calls,['contextImage1','contextImage2','contextImage2'])
 assert.equal(fs.readdirSync(dir+'/references').length,2)
 assert.deepEqual(archive.manifest(project(id)).items.map(r=>r.slot),['contextImage1','contextImage2'])
 assert.deepEqual(archive.manifest(project('hidden')),{items:[]})
})

test('optional model slots, keyframes, masks, signed owner IDs and media safety checks',async t=>{
 const dir=setup(t),queries=[]
 const info=base('outside',{hasReferenceMask:true,keyframes:[{frameIndex:10,image:{jobId:'source',type:'complete',id:'render'}}]})
 const flow={workflowId:'private',mediaReferences:[{kind:'image',url:'https://127.0.0.1/x'},
  {kind:'audio',url:url('wrong-kind')},{kind:'video',url:url('oversize')}]}
 const read=fake([info],flow,(_,p)=>{
  queries.push(p)
  if(p.type==='contextImage2')throw Object.assign(Error('End'),{status:404})
  return {downloadUrl:url(p.type)}
 })
 const request=async u=>{
  if(u.pathname==='/oversize')return response(video,'video/mp4',200,513*1024**2)
  return response(png)
 }
 const archive=createArchive({dir,read,request})
 const status=await sync(archive)
 assert.equal(status.failed,3)
 assert.equal(status.referenceCount,1)
 assert.equal(archive.manifest(workflow('private')).items.length,0)
 assert.deepEqual(archive.manifest(project('outside')).items.map(r=>r.slot),['contextImage1','referenceMask','keyframeImage1'])
 assert.ok(queries.some(q=>q.jobId==='source'&&q.imageId==='render'&&q.type==='complete'))
 assert.deepEqual(fs.readdirSync(dir+'/references'),[sha(png)])
})

test('a linked result survives its expiry within the same account, and another wallet cannot reuse it',async t=>{
 const dir=setup(t),calls=[]
 const initial=base('first',{model:{id:'unknown',mediaType:'image'},completedWorkerJobs:[job('original')]})
 const archive=createArchive({dir,read:fake([initial]),request:async()=>response(png)})
 assert.equal((await sync(archive)).referenceCount,0)
 const linked=base('later',{durationMs:8200,contextImages:[{jobId:'first',type:'complete',imageId:'original'}]})
 const read=fake([linked],null,(_,q)=>{calls.push(q);throw Object.assign(Error('expired'),{status:404})})
 const request=async()=>response(Buffer.concat([png,Buffer.from('later')]))
 const recovered=createArchive({dir,read,request})
 const stats=await sync(recovered)
 assert.equal(stats.failed,0)
 assert.equal(stats.referenceCount,1)
 assert.equal(calls.length,0)
 assert.equal(recovered.projects(sha(scope)).projects[0].duration,8.2)
 const other='0x'+'cd'.repeat(20)
 const different=createArchive({dir,read:async p=>p==='/v1/account/me'?{walletAddress:other}:read(p),request})
 assert.equal((await sync(different)).failed,1)
 assert.equal(calls.length,1)
 assert.deepEqual(different.manifest(sha('inputs/v1/'+other+'/project/later')),{items:[]})
})

test('vendor-only URLs retain original ordering, and an absent local copy triggers another sync',async t=>{
 const dir=setup(t),calls=[]
 const info=base('vendor',{model:{id:'wan3.0-prime',mediaType:'video'},completedWorkerJobs:[
   job('first',{resultUrl:url('movie')})],referenceImageUrls:[url('image1'),url('image2')],referenceAudioUrls:[url('voice')]})
 const request=async u=>{
  calls.push(u.pathname)
  if(u.pathname==='/movie')return response(video,'video/mp4')
  if(u.pathname==='/voice')return response(audio,'audio/wav')
  return response(Buffer.concat([png,Buffer.from(u.pathname)]))
 }
 const archive=createArchive({dir,read:fake([info]),request})
 assert.equal((await sync(archive)).failed,0)
 const manifest=archive.manifest(project('vendor')).items
 assert.deepEqual(manifest.map(r=>r.slot),['referenceImageUrls:0','referenceImageUrls:1','referenceAudioUrls:0'])
 const first=archive.input(manifest[0].source).path
 fs.unlinkSync(first)
 calls.length=0
 assert.equal((await sync(archive)).failed,0)
 assert.deepEqual(calls,['/image1'])
 assert.ok(fs.existsSync(first))
})

test('listing-only media can still be saved when project details expired, and details can fill gaps later',async t=>{
 const dir=setup(t)
 let round=0
 const parent={id:'listing',modelId:'qwen_image_edit_2511_fp8',contextImages:[url('one')]}
 const read=async path=>{
  if(path==='/v1/account/me')return {walletAddress:wallet}
  if(path.startsWith('/v1/jobs/list'))return {jobs:[job('selected',{parentRequest:parent})]}
  if(path==='/v2/projects/listing'){
   if(++round===1)throw Object.assign(Error('expired'),{status:404})
   return {project:{...parent,completedWorkerJobs:[job('selected',{contextImages:[url('one'),url('two')]})]}}
  }
  return {workflows:[]}
 }
 const request=async u=>response(Buffer.concat([png,Buffer.from(u.pathname)]))
 const archive=createArchive({dir,read,request})
 assert.equal((await sync(archive)).referenceCount,1)
 assert.equal((await sync(archive)).referenceCount,2)
 assert.deepEqual(archive.manifest(project('listing')).items.map(x=>x.slot),['contextImage1','contextImage2'])
})

test('text-only batches survive restart with the correct settings for each output and no private fields in status',async t=>{
 const dir=setup(t)
 const record=base('text',{width:1024,height:768,steps:23,negativePrompt:'grain',guidance:4.6,
  completedWorkerJobs:[job('one',{seedUsed:0,positivePrompt:'A blue bicycle'}),
   job('two',{seedUsed:92,positivePrompt:'A silver bicycle',apiKey:'not-a-key'}),
   job('three',{mediaEncrypted:true,positivePrompt:'hidden'})]})
 const read=fake([record]),request=async()=>response(png)
 const state=await sync(createArchive({dir,read,request}))
 assert.equal(state.recipeCount,2)
 assert.equal(state.referenceCount,0)
 assert.doesNotMatch(JSON.stringify(state),/bicycle|not-a-key|hidden/)
 const restart=createArchive({dir,read,request})
 const page=restart.recipes(sha(scope),0)
 assert.equal(page.records.length,2)
 assert.doesNotMatch(JSON.stringify(page),/ephemeral|not-a-key|hidden|https:/)
 assert.deepEqual(restart.recipes(sha('inputs/v1/somebody'),0).records,[])
 const saved=id=>page.records.find(x=>x.renderId===id).parameters
 assert.equal(saved('one').seedUsed,0)
 assert.equal(saved('two').seedUsed,92)
 assert.equal(saved('one').positivePrompt,'A blue bicycle')
 assert.equal(saved('two').positivePrompt,'A silver bicycle')
 assert.equal(saved('two').negativePrompt,'grain')
 assert.equal(saved('two').steps,23)
 assert.equal(saved('one').guidance,4.6)
 assert.equal((await sync(restart)).recipeCount,2)
})
