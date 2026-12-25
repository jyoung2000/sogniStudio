const {timeline}=require('./continuity.mjs')
const {editableFilter}=require('./content-filter.mjs')
const {validateBoard}=require('./storyboard.mjs')
const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{promisify}=require('node:util'),exec=promisify(require('node:child_process').execFile)
const {connected}=require('./engine.mjs')
const {SogniClient}=require('@sogni-ai/sogni-client')
const {assertIncluded,assertActive}=require('./plan-guard.mjs')
const models=require('./web/models.json')
const {render,extension,sequencePlan,sourceWindow}=require('./engine.mjs')
const {prepareShot,needsSilence,finishMovie,closingFrame,checkPart}=require('./web/stitch.js')
const {createArchive,mimeTypes,storage}=require('./archive.cjs')
const dir=path.resolve(process.env.DATA_DIR||'data'),db=dir+'/queue.json',ff=process.env.FFMPEG||'/ffmpeg'
fs.mkdirSync(dir+'/gallery',{recursive:true})
const archive=createArchive({dir})
const {createSyncHub}=require('./sync-server.cjs')
const assetStore=require('./asset-store.cjs').createAssetStore({dir,jobs:()=>jobs})
const {dockerArchive}=require('./workspace-archive.cjs')
const {pendingJob,canCancel,markCanceled,batchResult,QueueRun}=require('./queue-recovery.mjs')
let activeRun
let jobs=fs.existsSync(db)?JSON.parse(fs.readFileSync(db)):[],running=false,paused=false,message='Ready'
const workspace=require('./workspace-server.cjs').createWorkspace({dir,locationOf,adopt,jobs:()=>[...jobs,...dockerArchive(archive)]})
const syncHub=createSyncHub({dir,assetStore,workspace})
function write(file,data){fs.writeFileSync(file+'.tmp',data);fs.renameSync(file+'.tmp',file)}
function persist(){write(db,JSON.stringify(jobs))}
for(const j of jobs)if(!['Done','Waiting','Canceled'].includes(j.state)){
 if(j.mode==='workflow'&&j.remote&&j.state==='Stopped')continue
 j.state='Interrupted';j.phase=null;j.percent=null;message='Check Sogni before resuming interrupted work.'
}
function locationOf(j){return dir+'/'+j.uid}
// One policy protects every tab and queued job sharing the Docker volume.
// A malformed preference must never silently permit spending.
const policyFile=dir+'/unlimited-only.json'
const accessDir=process.env.TAKECHAIN_HTTPS_DIR
const loginRequired=!!accessDir||process.env.TAKECHAIN_REQUIRE_LOGIN==='1'
let unlimitedOnly=!!accessDir||fs.existsSync(policyFile)&&fs.readFileSync(policyFile,'utf8').trim()!=='false'
let interactive=0
const writers=require('./writer-server.cjs').writerJobs()
async function readJSON(req,limit){
 if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))throw Error('Expected JSON.')
 const chunks=[]
 let length=0
 for await(const chunk of req){
  length+=chunk.length
  if(length>limit)throw Error('Request is too large.')
  chunks.push(chunk)
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'))}catch{throw Error('Invalid JSON.')}
}
async function setPolicy(req){
 const data=await readJSON(req,256)
 if(accessDir&&data?.enabled!==true)throw Error('Remote access requires Unlimited only.')
 if(typeof data?.enabled!=='boolean'||Object.keys(data).length!==1)throw Error('Choose whether to use Unlimited only.')
 if(running||interactive||writers.active())throw Error('Wait for the current requests to finish before changing Unlimited only.')
 write(policyFile,JSON.stringify(data.enabled))
 unlimitedOnly=data.enabled
}
async function verifySubscription(apiKey){
 if(!apiKey)throw Error('Enter your Sogni key to verify Unlimited access.')
 let sub
 try{
  const r=await fetch('https://api.sogni.ai/v1/subscriptions/status',{
   headers:{Authorization:'Bearer '+apiKey},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)
  })
  if(!r.ok)throw Error()
  const data=await r.json()
  if(data.status!=='success'||data.error||!data.data?.subscription)throw Error()
  sub=data.data.subscription
 }catch{throw Error('Could not verify Unlimited access. Check your key and connection.')}
 assertActive(sub)
}
async function preview(req,res,p,k){
 interactive++
 try{
  if(unlimitedOnly){
   // Both preview handlers use the same fixed Qwen edit and subscription-only billing.
   assertIncluded({mode:'single',model:'qwen_image_edit_2511_fp8',media:'image',params:{}},models)
   await verifySubscription(k)
  }
  if(p==='/sheet')return await require('./sheet-server.cjs').serveSheet(req,res,k,SogniClient)
  return await require('./style-test-server.cjs').serveStyleTest(req,res,k,SogniClient)
 }finally{interactive--}
}
async function protectedChat(req,k){
 const body=await readJSON(req,64*1024**2)
 if(body?.billing_mode!=='subscription'||body.sogni_tools!==false||body.sogni_tool_execution||body.tools||body.billingMode)
  throw Error('Unlimited only requires subscription billing without external tools.')
 assertIncluded({mode:'single',model:body.model,media:'text',params:body},models)
 await verifySubscription(k)
 return JSON.stringify(body)
}
function status(){return {unlimitedOnly,...(loginRequired?{loginRequired:true}:{}),...(accessDir?{unlimitedLocked:true}:{}),running,message,activeUids:activeRun?.jobs.map(j=>j.uid)||[],jobs:jobs.map(j=>({...j,params:j.params}))}}
// Keep the original input files in place for History. The gallery contains
// exported results only. Never copy a large source timeline on completion.
function finishFiles(j){
 const root=locationOf(j)
 const keep=new Set(j.refs.concat(j.board||[]).map((_,i)=>'asset'+i))
 if(j.shotFiles)for(let i=0;i<j.completed;i++)keep.add(i+'.mp4')
 if(!keep.size)return fs.rmSync(root,{recursive:true,force:true})
 for(const name of fs.readdirSync(root))if(!keep.has(name))fs.rmSync(path.join(root,name),{force:true})
}
// A long video streams directly to disk, separate from the small FormData
// fields. It is only moved into a job after the job passes validation.
const {pipeline}=require('node:stream/promises')
const {sliceArgs,verifySlice}=require('./web/slice.js')
const staging=dir+'/sources'
fs.mkdirSync(staging,{recursive:true})
for(const f of fs.readdirSync(staging))if(/^[a-f0-9-]{36}(\.tmp)?$/.test(f))fs.rmSync(staging+'/'+f,{force:true})
async function stageVideo(req,res,id){
 const size=Number(req.headers['content-length'])
 if(!Number.isSafeInteger(size)||size<=0||size>4*1024**3)throw Error('Use an MP4 up to 4 GiB.')
 const path=staging+'/'+id
 if(fs.existsSync(path)||fs.existsSync(path+'.tmp'))throw Error('Source upload already exists.')
 try{
  await pipeline(req,fs.createWriteStream(path+'.tmp',{flags:'wx',mode:0o600}))
  if(fs.statSync(path+'.tmp').size!==size)throw Error('Incomplete source upload.')
  fs.renameSync(path+'.tmp',path)
  setTimeout(()=>fs.rm(path,{force:true},()=>{}),3600000).unref()
  res.setHeader('Content-Type','application/json')
  res.end('{"ok":true}')
 }finally{fs.rmSync(path+'.tmp',{force:true})}
}
async function cutVideo(input,start,seconds){
 const output=input+'.clip.mp4'
 try{
  await exec(ff,sliceArgs(input,start,seconds,output),{timeout:300000})
  return verifySlice(fs.readFileSync(output),seconds)
 }catch{throw Error('Cannot prepare this source section. Check the MP4, selected time and free disk space.')}
 finally{fs.rmSync(output,{force:true})}
}

async function stitch(root,plan,signal,j){
 const offsets=timeline(j,plan),smooth=j.smooth!==false
 const parts=[]
 try{
  let list='',canvas
  for(const [i,duration] of plan.entries()){
   const input=root+'/'+i+'.mp4',name='part'+i+'.mov',output=root+'/'+name
   const options={canvas,offset:offsets[i],continuous:smooth&&j.continuous===true,previous:smooth?parts[i-1]:null,previousSeconds:plan[i-1]}
   parts.push(output)
   try{await exec(ff,['-y',...prepareShot(input,duration,output,options)],{signal})}catch(e){
    if(signal.aborted||!needsSilence(e.stderr))throw e
    await exec(ff,['-y',...prepareShot(input,duration,output,{...options,silent:true})],{signal})
   }
   canvas=await checkPart(await fs.openAsBlob(output),duration,i,canvas)
   list+='file '+name+'\nduration '+duration+'\n'
  }
  const manifest=root+'/segments.txt'
  write(manifest,list)
  await exec(ff,['-y',...finishMovie(manifest,plan.reduce((a,b)=>a+b,0),root+'/out.mp4')],{signal})
 }finally{
  for(const file of parts)fs.rmSync(file,{force:true})
 }
}
// Generate now is a separate action so an older worker rejects it instead
// of interpreting a selection as authorization to render the entire queue.
async function runSelected(req,apiKey){
 const data=await readJSON(req,8192)
 const uids=data?.uids
 if(!Array.isArray(uids)||Object.keys(data).length!==1||!uids.length||uids.length>100||
    uids.some(id=>typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))||new Set(uids).size!==uids.length)
  throw Error('Select 1–100 unique jobs.')
 // A different tab can start or change the queue while the body is being
 // read. Validate the entire selection and claim the worker without yielding.
 if(running)throw Error('Batch is running')
 const byId=new Map(jobs.map(j=>[j.uid,j]))
 const selected=uids.map(uid=>byId.get(uid))
 const canCollect=j=>j?.mode==='workflow'&&j.remote&&['Stopped','Interrupted'].includes(j.state)
 if(selected.some(j=>(j?.state!=='Waiting'&&!canCollect(j))||j.completed!==0))
  throw Error('Selected jobs are no longer waiting. Review the queue before running.')
 await startQueue(apiKey,selected)
}
async function cancelJobs(req){
 // Require explicit IDs, even for a batch. Never expand a stale request to
 // include a later submission from another tab.
 const data=await readJSON(req,1024*1024)
 const ids=data?.uids
 if(!Array.isArray(ids)||!ids.length||Object.keys(data).length!==1||new Set(ids).size!==ids.length)
  throw Error('Select unique queue jobs.')
 const byId=new Map(jobs.map(j=>[j.uid,j]))
 const selected=ids.map(id=>byId.get(id))
 if(selected.some(j=>!j))throw Error('Queue changed. Refresh and select again.')
 const targets=selected.filter(canCancel)
 if(!targets.length)return
 for(const j of targets)markCanceled(j)
 persist()
 activeRun?.stopCanceled()
 message=targets.length===1?'Job '+targets[0].id+' canceled':targets.length+' jobs canceled'
}
// One explicit handoff for the selected jobs. Keep all credentials out of
// queue.json and publish the entire batch before starting the worker.
async function adopt(entries,apiKey,authorize){
 const reject=code=>{throw Object.assign(Error('Handoff declined.'),{workspaceStatus:code})}
 if(running||interactive||writers.active())reject(423)
 const selected=entries.map(({job,uid,owner})=>{
  const j={...job,uid,handoffOwner:owner,params:job.params||{},completed:0,state:'Waiting',
   output:null,phase:null,percent:null,remote:null,projectId:null,projectIds:[]}
  try{
   assertIncluded(j,models)
   if(j.mode==='sequence'){
    validateBoard(j,sequencePlan(j),false)
    sourceWindow({...j,board:[]},0)
   }else if(j.board?.length||j.shots.length!==1)reject(422)
   if(j.refs.some(a=>a.timeline&&(a.kind!=='video'||j.mode!=='sequence')))reject(422)
   if(j.shots.some(p=>p.includes('[link removed]')||p.includes('[private]')))reject(422)
  }catch{reject(422)}
  return j
 })
 interactive++
 try{
  try{await verifySubscription(apiKey)}catch{reject(422)}
  authorize()
  if(running||writers.active())reject(423)
  if(selected.some(j=>jobs.some(a=>a.uid===j.uid)))reject(409)
  const prior=jobs.length,created=[]
  try{
   let id=jobs.reduce((max,j)=>Math.max(max,j.id),0)
   for(const [i,j] of selected.entries()){
    j.id=++id
    const root=locationOf(j)
    fs.mkdirSync(root,{mode:0o700})
    created.push(root)
    for(const [n,ref] of j.refs.concat(j.board||[]).entries()){
     const board=n>=j.refs.length
     const source=entries[i].path(board?'board'+(n-j.refs.length):'ref'+n)
     const info=fs.lstatSync(source)
     if(!info.isFile()||!info.size||board&&(ref.timeline||info.size>8*1024**2))reject(422)
     // Both directories are on the data volume. There is no second upload,
     // and removing a sync copy cannot remove the queue's input file.
     fs.linkSync(source,root+'/asset'+n)
    }
   }
   jobs.push(...selected)
   persist()
  }catch(e){
   jobs.length=prior
   for(const root of created)fs.rmSync(root,{recursive:true,force:true})
   throw e
  }
  activeRun=new QueueRun(selected)
  running=true;paused=false;message='Connecting'
  void processQueue(apiKey,selected)
  return {accepted:true,uids:selected.map(j=>j.uid)}
 }finally{interactive--}
}
async function startQueue(apiKey,queue=jobs,beforeSubmit){
 if(running)throw Error("Batch is running")
 queue=queue.filter(pendingJob)
 if(!queue.length)throw Error('No pending jobs.')
 // Preflight the complete requested set before a single item reaches Sogni.
 // Claim the worker before awaiting the membership check.
 for(const j of queue)if(unlimitedOnly||j.handoffOwner)assertIncluded(j,models)
 activeRun=new QueueRun(queue)
 running=true;paused=false;message='Connecting'
 if(unlimitedOnly||queue.some(j=>j.handoffOwner)){
  try{await verifySubscription(apiKey)}
  catch(e){activeRun=null;running=false;message=e.message;throw e}
 }
 void processQueue(apiKey,queue,beforeSubmit)
}
// Use the archive's public-address validation on every signed download and
// redirect. A workflow artifact URL must never receive the account key.
async function downloadWorkflow(url){
 const stream=await storage(url,AbortSignal.timeout(10*60*1000))
 return new Response(stream,{headers:{'content-type':stream.headers['content-type']||'application/octet-stream'}})
}
async function processQueue(apiKey,queue,beforeSubmit){
 let verifiedAt=Date.now()
 let current,client
 try{
 current=queue.find(pendingJob)
 if(current){current.phase='Connecting to Sogni';current.percent=null;current.error=null}
 if(queue.some(j=>pendingJob(j)&&j.mode!=='workflow'))
  client=await connected(SogniClient.createInstance({apiKey,appId:'takechain-server-'+crypto.randomUUID(),appSource:'takechain'}),activeRun.connection.signal)
 for(const j of queue){
 if(!pendingJob(j))continue
 if(paused)break
 current=j
 const signal=activeRun.begin(j)
 try{
 const root=locationOf(j)
 const plan=j.mode==='sequence'?sequencePlan(j):null
 const refs=j.refs.map((a,k)=>({...a,file:a.timeline?root+'/asset'+k:fs.readFileSync(root+'/asset'+k)}))
 while(j.completed<j.shots.length&&!paused){
 if(unlimitedOnly||j.handoffOwner){
  assertIncluded(j,models)
  // Subscription-only SDK billing still applies on every shot. Recheck the
  // entitlement during long batches without polling on each short render.
  if(Date.now()-verifiedAt>=60000){
   await verifySubscription(apiKey)
   verifiedAt=Date.now()
   if(paused)break
  }
 }
 signal.throwIfAborted()
 const i=j.completed
 message='Job '+j.id+' · shot '+(i+1)+' of '+j.shots.length;j.state='Generating';j.error=null;j.percent=null;persist()
 const work={...j,refs,board:j.board?.map((b,k)=>({...b,file:b.clip===i?fs.readFileSync(root+'/asset'+(j.refs.length+k)):undefined}))}
 const sync=()=>{if(!signal.aborted){j.approval=work.approval;j.waitingReason=work.waitingReason}j.remote=work.remote;j.projectId=work.projectId;j.projectShot=work.projectShot;persist()}
 const blob=await render(work,i,client,async()=>{
 const guide=root+'/guide.png'
 const end=plan[i-1]+timeline(j,plan)[i-1]/24
 try{
  fs.rmSync(guide,{force:true})
  await exec(ff,['-y',...closingFrame(root+'/'+(i-1)+'.mp4',end,guide)],{signal})
  if(!fs.existsSync(guide))throw Error('Shot '+i+' ends before its closing frame.')
  return fs.readFileSync(guide)
 }finally{fs.rmSync(guide,{force:true})}
 },sync,apiKey,cutVideo,downloadWorkflow,(phase,percent)=>{
  if(signal.aborted)return
  j.phase=phase;j.percent=percent;message='Job '+j.id+' · '+phase
 },signal,beforeSubmit)
 signal.throwIfAborted()
 const ext=j.mode==='sequence'?'mp4':extension(blob.type,j.media)
 const bytes=Buffer.from(await blob.arrayBuffer())
 signal.throwIfAborted()
 write(root+'/'+i+'.'+ext,bytes)
 if(work.projectId)(j.projectIds??=[]).push(work.projectId)
 if(work.seeds)j.seeds=work.seeds
 j.ext=ext;j.phase=null;j.percent=null;j.completed++;j.projectId=null;persist()
 }
 if(j.completed<j.shots.length){j.state='Paused';break}
 j.state='Exporting';message='Saving job '+j.id;persist()
 if(j.mode==='sequence')await stitch(root,plan,signal,j)
 signal.throwIfAborted()
 j.state='Saving'
 let dest='Takechain-'+j.id+'-'+j.uid.slice(0,8)+'.'+j.ext
 const target=dir+'/gallery/'+dest
 if(!fs.existsSync(target)){
  const source=root+'/'+(j.mode==='sequence'?'out.mp4':'0.'+j.ext)
  const saved=await archive.exportLocal(source,dest).catch(()=>null)
  if(saved)dest=saved
  else if(!fs.existsSync(target))fs.renameSync(source,target)
 }
 j.shotFiles=j.mode==='sequence'&&plan.length>1
 j.output=dest;j.finished=Date.now();j.state='Done';persist()
 finishFiles(j)
 }catch(e){if(!signal.aborted)throw e}
 }
 message=paused&&queue.some(pendingJob)?'Paused after shot':batchResult(queue)
 }catch(e){
 if(!queue.some(pendingJob)){message=batchResult(queue);return}
 if(!current||!pendingJob(current))current=queue.find(pendingJob)
 if(current)current.state='Stopped'
 message='Stopped · '+String(e.message||e).replaceAll(apiKey,'[hidden]').replace(/https?:\/\/\S+/g,'[link]').slice(0,240)
 if(current){current.error=message;current.phase=null;current.percent=null}
 }finally{activeRun=null;running=false;persist();client?.dispose?.()}
}
async function upload(req){
 const form=await new Request('http://localhost',{method:'POST',headers:{'content-type':req.headers['content-type']},body:req,duplex:'half'}).formData()
 const j=JSON.parse(form.get('job'))
 if(typeof j.uid!=='string'||!/^[a-f0-9-]{36}$/.test(j.uid)||!['sequence','single','workflow'].includes(j.mode)||!Array.isArray(j.shots)||!j.shots.length||!Array.isArray(j.refs))throw Error('Invalid job')
 if(unlimitedOnly)assertIncluded(j,models)
 if(j.mode==='workflow'&&j.shots.length!==1)throw Error('A cloud workflow must be one queued run.')
 if(j.board!=null)validateBoard(j,sequencePlan(j),false)
 if(j.mode==='sequence')sourceWindow({...j,board:[]},0)
 if(j.refs.some(a=>a.timeline&&(a.kind!=='video'||j.mode!=='sequence')))throw Error('Invalid source timeline.')
 if(jobs.some(x=>x.uid===j.uid))return
 const root=locationOf(j)
 fs.mkdirSync(root)
 try{
  for(const [i,a] of j.refs.concat(j.board||[]).entries()){
   const keyframe=i>=j.refs.length
   if(keyframe&&(a.timeline||a.file))throw Error('Invalid storyboard input.')
   if(a.timeline){
    fs.renameSync(staging+'/'+j.uid,root+'/asset'+i)
    a.mimeType='video/mp4'
   }else{
    const input=form.get('asset'+i)
    if(!(input instanceof Blob)||!input.size)throw Error('Missing input '+(i+1))
    if(keyframe&&(!['image/jpeg','image/webp','image/png'].includes(input.type)||input.size>8*1024**2))throw Error('Invalid storyboard image.')
    const bytes=Buffer.from(await input.arrayBuffer())
    const hash=require('node:crypto').createHash('sha256').update(bytes).digest('hex')
    if(!archive.link(hash,root+'/asset'+i))write(root+'/asset'+i,bytes)
    a.mimeType=input.type
   }
  }
  if(running)throw Error('Queue is running')
  if(unlimitedOnly)assertIncluded(j,models)
 }catch(e){fs.rmSync(root,{recursive:true,force:true});throw e}
 jobs.push({...j,id:Math.max(0,...jobs.map(x=>x.id))+1,completed:0,state:'Waiting',output:null,remote:null,projectId:null,projectIds:[]})
 persist();message='Queue saved'
}
const types={...mimeTypes,css:'text/css',mjs:'application/javascript',html:'text/html',js:'application/javascript',wasm:'application/wasm',json:'application/json',mp3:'audio/mpeg',wav:'audio/wav'}
// Only completed shots belonging to this local job can be played. Keep
// them out of the public exports directory, including after cancellation.
function shotFile(req,res,p){
 const match=p.match(/^\/shot\/([a-f0-9-]{36})\/(0|[1-9]\d?)$/)
 const j=match&&jobs.find(row=>row.uid===match[1])
 const i=Number(match?.[2])
 if(j?.mode==='sequence'&&i<j.completed&&i<j.shots.length&&i<40){
  const root=locationOf(j),clip=root+'/'+i+'.mp4'
  if(fs.lstatSync(root,{throwIfNoEntry:false})?.isDirectory()&&fs.lstatSync(clip,{throwIfNoEntry:false})?.isFile()){
   res.setHeader('Cross-Origin-Resource-Policy','same-origin')
   return file(req,res,clip,'video/mp4')
  }
 }
 res.writeHead(404);res.end()
}
function inputFile(req,res,p){
 const match=p.match(/^\/input\/([a-f0-9-]{36})\/(0|[1-9]\d{0,8})$/)
 const job=match&&jobs.find(j=>j.uid===match[1])
 const ref=job?.refs?.concat(job.board||[])[match[2]]
 if(ref){
  const root=locationOf(job),input=root+'/asset'+match[2]
  // No caller-supplied path or filename is used. Reject symlinks in the volume.
  if(fs.lstatSync(root,{throwIfNoEntry:false})?.isDirectory()&&fs.lstatSync(input,{throwIfNoEntry:false})?.isFile()){
   const allowed=/^(image\/(png|jpeg|webp|gif|avif)|video\/(mp4|webm|quicktime)|audio\/[a-z0-9.+-]+)$/
   const inferred=types[path.extname(String(ref.name||'')).slice(1).toLowerCase()]
   const type=[ref.mimeType,inferred].find(t=>typeof t==='string'&&allowed.test(t))||'application/octet-stream'
   res.setHeader('Content-Disposition','attachment')
   return file(req,res,input,type)
  }
 }
 res.writeHead(404,{'Content-Type':'application/json'})
 res.end('{"error":"Reference unavailable."}')
}
function file(req,res,p,type=types[p.split('.').pop()]||'application/octet-stream'){
 const size=fs.statSync(p).size
 const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
 const start=range?+range[1]:0,end=range?.[2]?Math.min(size-1,+range[2]):size-1
 if(start>end){res.writeHead(416);return res.end()}
 res.writeHead(range?206:200,{'Content-Type':type,'Accept-Ranges':'bytes','Content-Length':end-start+1,...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{})})
 fs.createReadStream(p,{start,end}).on('error',()=>res.destroy()).pipe(res)
}
async function app(req,res,authorized=false){
 const p=req.url,k=req.headers['api-key']
 res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https: blob: data:; media-src 'self' https: blob: data:; connect-src 'self' https: blob: data: wss://socket.sogni.ai")
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
 try{
 if(!authorized&&(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host)||req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host))throw Error('Local use only')
 if(req.method==='GET'&&(p==='/'||/^\/[\w.-]+\.(js|mjs|css|wasm|html|json)$/.test(p)))return file(req,res,p==='/'?'web/index.html':'web'+p)
 if(req.method==='GET'&&['/style-stock.webp','/style-bikes.webp'].includes(p))return file(req,res,'web'+p)
 if(req.method==='GET'&&/^\/gallery\/Takechain-[\w-]+\.\w+$/.test(p))return file(req,res,dir+p)
 if(req.method==='GET'&&p.startsWith('/shot/'))return shotFile(req,res,p)
 if(p.startsWith('/assets/')&&(req.method==='GET'||req.headers['x-takechain']==='1'))return await assetStore.handle(req,res,readJSON,file)
 if(req.headers['x-takechain']!=='1')throw Error('Invalid client')
 if(p==='/ltx-shot'&&req.method==='POST')return await require('./ltx-server.cjs').shotEdit(req,res,readJSON,()=>unlimitedOnly)
 if(p==='/writer-result'&&req.method==='GET')return writers.result(req,res,k)
 if(req.method==='POST'&&p==='/mcp-read')return await require('./mcp-server.cjs').hostedRead(req,res,k,await readJSON(req,65536))
 if(p.startsWith('/input/')&&req.method==='GET')return inputFile(req,res,p)
 if(req.method==='POST'&&req.headers['x-takechain-unlimited-only']==='1'&&!unlimitedOnly&&p!=='/unlimited-only')
  throw Error('Unlimited-only settings changed. Refresh and try again.')
 if((p==='/style-test'||p==='/sheet')&&req.method==='POST')return await preview(req,res,p,k)
 const recipes=req.method==='GET'&&p.match(/^\/archive-recipes\/([0-9a-f]{64})\/(\d{1,9})$/)
 if(recipes){
  res.setHeader('Content-Type','application/json')
  return res.end(JSON.stringify(archive.recipes(recipes[1],Number(recipes[2]))))
 }
 const reference=req.method==='GET'&&p.match(/^\/archive-(input|inputs|projects)\/([0-9a-f]{64})$/)
 if(reference){
  const [,action,id]=reference
  if(action==='input'){
   const ref=archive.input(id)
   if(!ref){res.writeHead(404);return res.end()}
   res.setHeader('Content-Disposition','attachment')
   return file(req,res,ref.path,ref.type)
  }
  res.setHeader('Content-Type','application/json')
  return res.end(JSON.stringify(action==='projects'?archive.projects(id):archive.manifest(id)))
 }
 const playback=req.method==='GET'&&p.match(/^\/archive-playback\/([0-9a-f]{64})$/)
 if(playback){
  const name=archive.result(playback[1],true)
  if(!name||!(/\.(mp4|webm|mov)$/i.test(name))){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type','application/json')
  return res.end(JSON.stringify({path:'/gallery/'+name}))
 }
 const output=req.method==='GET'&&p.match(/^\/archive-result\/([0-9a-f]{64})$/)
 if(output){
  const name=archive.result(output[1])
  if(!name){res.writeHead(404);return res.end()}
  return file(req,res,dir+'/gallery/'+name)
 }
 if(p.startsWith('/library/'))return syncHub.handle(req,res)
 const backup=p.match(/^\/archive\/(enable|resume|disable|sync|status)$/)
 if(backup){
  const action=backup[1]
  if(req.method!==(action==='status'?'GET':'POST'))throw Error('Invalid action')
  res.setHeader('Content-Type','application/json')
  try{
   const state=archive.action(action,k)
   res.statusCode=['status','disable'].includes(action)?200:202
   return res.end(JSON.stringify(state))
  }catch(e){
   res.statusCode=e.status===409?409:400
   return res.end(JSON.stringify({error:e.status===409?e.message:!k&&action!=='disable'?'Enter a Sogni API key.':'Backup unavailable. Check the Docker volume.'}))
  }
 }
 const history=req.method==='GET'&&/^\/sogni\/(v1\/(account\/me|jobs\/list|(?:image|media)\/(?:down|up)loadUrl|creative-agent\/workflows(?:\/(?:templates\/)?[a-zA-Z0-9_-]+)?)|v2\/projects\/[a-zA-Z0-9_-]+)(\?.*)?$/.test(p)
 const accountRead=req.method==='GET'&&['/sogni/v2/account/me','/sogni/v4/account/balance','/sogni/v1/subscriptions/status'].includes(p)
 const workflowAction=req.method==='POST'&&/^\/sogni\/v1\/creative-agent\/workflows\/[a-zA-Z0-9_-]+\/(confirm-cost|resume)$/.test(p)
 if(accountRead||history||workflowAction||/^\/sogni\/v1\/(chat\/completions|models|model-catalog)(\?.*)?$/.test(p)){
 const post=req.method==='POST'
 if(post)interactive++
 try{
 let body=post?req:undefined
 if(unlimitedOnly&&(req.method!=='GET'||/\/(?:confirm-cost|completions)(?:\?|$)/.test(p))){
  if(!post||p!=='/sogni/v1/chat/completions')throw Error('Unlimited only blocks hosted cost approvals and other paid tools.')
  body=await protectedChat(req,k)
 }
 if(post&&p==='/sogni/v1/chat/completions'&&req.headers['x-writer-id']){
  const chat=unlimitedOnly?JSON.parse(body):await readJSON(req,64*1024**2)
  return writers.start(req,res,k,chat,unlimitedOnly?verifySubscription:null)
 }
 const extra={}
 if(workflowAction){
  const token=req.headers['idempotency-key']
  if(token){
   if(!/^[A-Za-z0-9._:-]{1,128}$/.test(token))throw Error('Invalid workflow request key.')
   extra['Idempotency-Key']=token
  }
  if(p.endsWith('/resume')){
   const options=await readJSON(req,1024)
   if(options?.billing_mode!=='subscription'||options.token_type!=='spark'||
      Object.keys(options).some(key=>!['billing_mode','token_type','safe_content_filter'].includes(key))||
      ('safe_content_filter' in options&&typeof options.safe_content_filter!=='boolean'))
    throw Error('Resume requires subscription billing.')
   body=JSON.stringify(options)
  }
 }
 const r=await fetch('https://api.sogni.ai'+p.slice(6),{headers:{...extra,...(p==='/sogni/v1/chat/completions'?{'X-Sogni-Nonstream-Keepalive':'true'}:{}),...(k?(history&&!p.includes('/creative-agent/')?{'api-key':k}:{Authorization:'Bearer '+k}):{}),'Content-Type':'application/json','User-Agent':'Takechain/0.40'},method:req.method,body,duplex:'half',redirect:'error'})
 res.writeHead(r.status,{'Content-Type':'application/json'});return res.end(await r.text())
 }finally{if(post)interactive--}
 }
 if(p==='/status'&&req.method==='GET'){}
 else if(req.method!=='POST')throw Error('Invalid action')
 else if(p==='/unlimited-only')await setPolicy(req)
 else if(p==='/cancel')await cancelJobs(req)
 else if(p==='/pause')paused=true
 else if(running)throw Error('Batch is running')
 else if(/^\/source\/[a-f0-9-]{36}$/.test(p))return await stageVideo(req,res,p.slice(8))
 else if(p==='/job-filter'){
  const data=await readJSON(req,256)
  const job=jobs.find(j=>j.uid===data?.uid)
  if(running||interactive||!editableFilter(job)||typeof data?.disableNSFWFilter!=='boolean'||Object.keys(data).length!==2)
   throw Error('Review the waiting job before changing its filter.')
  const before=job.disableNSFWFilter
  job.disableNSFWFilter=data.disableNSFWFilter
  try{persist()}catch(e){job.disableNSFWFilter=before;throw e}
  message='Job filter updated'
 }
 else if(p==='/add')await upload(req)
 else if(p==='/run-selected'&&k){
  interactive++
  try{await runSelected(req,k)}finally{interactive--}
 }
 else if(p==='/run'&&k)await startQueue(k)
 else if(p.startsWith('/remove/')){
 const j=jobs.find(x=>x.uid===p.slice(8));if(!j)throw Error('Job not found')
 jobs=jobs.filter(x=>x!==j);persist();fs.rmSync(locationOf(j),{recursive:true,force:true})
 }else throw Error('Invalid action')
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(status()))
 }catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.message.slice(0,200)}))}
}
if(accessDir){
 const busy=()=>running||interactive>0||writers.active()
 const mcp=require('./remote-tests.cjs').remoteTests({
  models,busy,enabled:()=>unlimitedOnly,verify:verifySubscription,
  status:()=>({unlimitedOnly,running,jobs:jobs.length,completed:jobs.filter(j=>j.state==='Done').length,
    interrupted:jobs.filter(j=>['Stopped','Interrupted','Paused'].includes(j.state)).length}),
  submit:async(job,key,guard)=>{
   guard()
   if(busy())throw Error('Busy')
   assertIncluded(job,models)
   job.id=1+Math.max(0,...jobs.map(j=>j.id))
   fs.mkdirSync(locationOf(job))
   jobs.push(job)
   persist()
   await startQueue(key,[job],guard)
  }
 })
 require('./secure-access.cjs').start({app,sync:syncHub.tunnel,invites:syncHub,dir:accessDir,lan:process.env.TAKECHAIN_LAN_IP,mcp,readJSON})
 // Only a liveness and idle check inside the container. No admin API here.
 http.createServer((req,res)=>{
  if(req.method!=='GET'||req.url!=='/health'){res.writeHead(404);return res.end()}
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify({version:'0.40',busy:busy()||mcp.working()||assetStore.busy()||workspace.busy(),unlimitedOnly}))
 }).listen(8080,'127.0.0.1')
}else if(loginRequired){
 const gate=require('./secure-access.cjs').createAccess({app,readJSON,local:true,dir:dir+'/.access'})
 http.createServer(gate.lan).listen(8080,'0.0.0.0')
}else http.createServer((req,res)=>app(req,res)).listen(8080,'0.0.0.0')
