const http=require('node:http'),fs=require('node:fs'),path=require('node:path'),{promisify}=require('node:util'),exec=promisify(require('node:child_process').execFile)
const {SogniClient}=require('@sogni-ai/sogni-client')
const {render,extension,sequencePlan,sourceWindow}=require('./engine.mjs')
const {prepareShot,needsSilence,finishMovie}=require('./web/stitch.js')
const {createArchive,mimeTypes}=require('./archive.cjs')
const dir=path.resolve(process.env.DATA_DIR||'data'),db=dir+'/queue.json',ff=process.env.FFMPEG||'/ffmpeg'
fs.mkdirSync(dir+'/gallery',{recursive:true})
const archive=createArchive({dir})
const {createSyncHub}=require('./sync-server.cjs')
const syncHub=createSyncHub({dir})
let jobs=fs.existsSync(db)?JSON.parse(fs.readFileSync(db)):[],running=false,paused=false,message='Ready'
function write(file,data){fs.writeFileSync(file+'.tmp',data);fs.renameSync(file+'.tmp',file)}
function persist(){write(db,JSON.stringify(jobs))}
for(const j of jobs)if(!['Done','Waiting'].includes(j.state)){j.state='Interrupted';message='Check Sogni before resuming interrupted work.'}
function locationOf(j){return dir+'/'+j.uid}
function status(){return {running,message,jobs:jobs.map(j=>({...j,params:j.params}))}}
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

async function stitch(root,plan){
 const parts=[]
 try{
  let list=''
  for(const [i,duration] of plan.entries()){
   const input=root+'/'+i+'.mp4',name='part'+i+'.mov',output=root+'/'+name
   parts.push(output)
   try{await exec(ff,['-y',...prepareShot(input,duration,output)])}catch(e){
    if(!needsSilence(e.stderr))throw e
    await exec(ff,['-y',...prepareShot(input,duration,output,{silent:true})])
   }
   list+='file '+name+'\nduration '+duration+'\n'
  }
  const manifest=root+'/segments.txt'
  write(manifest,list)
  await exec(ff,['-y',...finishMovie(manifest,plan.reduce((a,b)=>a+b,0),root+'/out.mp4')])
 }finally{
  for(const file of parts)fs.rmSync(file,{force:true})
 }
}
async function processQueue(apiKey){
 running=true;paused=false;message='Connecting'
 let current,client
 try{
 client=await SogniClient.createInstance({apiKey,appId:'takechain-server-'+crypto.randomUUID(),appSource:'takechain'})
 for(const j of jobs){
 if(j.state==='Done')continue
 if(paused)break
 current=j
 const root=locationOf(j)
 const plan=j.mode==='sequence'?sequencePlan(j):null
 const refs=j.refs.map((a,k)=>({...a,file:a.timeline?root+'/asset'+k:fs.readFileSync(root+'/asset'+k)}))
 while(j.completed<j.shots.length&&!paused){
 const i=j.completed
 message='Job '+j.id+' · shot '+(i+1)+' of '+j.shots.length;j.state='Generating';persist()
 const work={...j,refs}
 const sync=()=>{j.approval=work.approval;j.remote=work.remote;j.projectId=work.projectId;persist()}
 const blob=await render(work,i,client,async()=>{
 fs.rmSync(root+'/guide.jpg',{force:true})
 await exec(ff,['-loglevel','error','-y','-ss',String(plan[i-1]-1/24),'-i',root+'/'+(i-1)+'.mp4','-frames:v','1',root+'/guide.jpg'])
 return fs.readFileSync(root+'/guide.jpg')
 },sync,apiKey,cutVideo)
 const ext=j.mode==='sequence'?'mp4':extension(blob.type,j.media)
 write(root+'/'+i+'.'+ext,Buffer.from(await blob.arrayBuffer()))
 j.ext=ext;j.completed++;if(j.projectId)(j.projectIds??=[]).push(j.projectId);j.projectId=null;persist()
 }
 if(j.completed<j.shots.length){j.state='Paused';break}
 j.state='Exporting';message='Saving job '+j.id;persist()
 if(j.mode==='sequence')await stitch(root,plan)
 let dest='Takechain-'+j.id+'-'+j.uid.slice(0,8)+'.'+j.ext
 const target=dir+'/gallery/'+dest
 if(!fs.existsSync(target)){
  const source=root+'/'+(j.mode==='sequence'?'out.mp4':'0.'+j.ext)
  const saved=await archive.exportLocal(source,dest).catch(()=>null)
  if(saved)dest=saved
  else if(!fs.existsSync(target))fs.renameSync(source,target)
 }
 j.output=dest;j.finished=Date.now();j.state='Done';persist()
 fs.rmSync(root,{recursive:true,force:true})
 }
 message=paused?'Paused after shot':'Batch complete · saved in gallery'
 }catch(e){
 if(current&&current.state!=='Done')current.state='Stopped'
 message='Stopped · '+String(e.message).replaceAll(apiKey,'[hidden]').slice(0,240)
 }finally{running=false;persist();client?.dispose?.()}
}
async function upload(req){
 const form=await new Request('http://localhost',{method:'POST',headers:{'content-type':req.headers['content-type']},body:req,duplex:'half'}).formData()
 const j=JSON.parse(form.get('job'))
 if(!/^[a-f0-9-]{36}$/.test(j.uid)||!['sequence','single','workflow'].includes(j.mode)||!Array.isArray(j.shots)||!j.shots.length||!Array.isArray(j.refs))throw Error('Invalid job')
 if(j.mode==='sequence')sourceWindow(j,0)
 if(j.refs.some(a=>a.timeline&&(a.kind!=='video'||j.mode!=='sequence')))throw Error('Invalid source timeline.')
 if(jobs.some(x=>x.uid===j.uid))return
 const root=locationOf(j)
 fs.mkdirSync(root)
 try{
  for(const [i,a] of j.refs.entries()){
   if(a.timeline)fs.renameSync(staging+'/'+j.uid,root+'/asset'+i)
   else write(root+'/asset'+i,Buffer.from(await form.get('asset'+i).arrayBuffer()))
  }
  if(running)throw Error('Queue is running')
 }catch(e){fs.rmSync(root,{recursive:true,force:true});throw e}
 jobs.push({...j,id:Math.max(0,...jobs.map(x=>x.id))+1,completed:0,state:'Waiting',output:null,remote:null,projectId:null})
 persist();message='Queue saved'
}
const types={...mimeTypes,css:'text/css',mjs:'application/javascript',html:'text/html',js:'application/javascript',wasm:'application/wasm',json:'application/json',mp3:'audio/mpeg',wav:'audio/wav'}
function file(req,res,p){
 const size=fs.statSync(p).size
 const range=req.headers.range?.match(/^bytes=(\d+)-(\d*)$/)
 const start=range?+range[1]:0,end=range?.[2]?Math.min(size-1,+range[2]):size-1
 if(start>end){res.writeHead(416);return res.end()}
 res.writeHead(range?206:200,{'Content-Type':types[p.split('.').pop()]||'application/octet-stream','Accept-Ranges':'bytes','Content-Length':end-start+1,...(range?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{})})
 fs.createReadStream(p,{start,end}).on('error',()=>res.destroy()).pipe(res)
}
http.createServer(async(req,res)=>{
 const p=req.url,k=req.headers['api-key']
 res.setHeader('Content-Security-Policy',"default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' https: blob: data:; media-src 'self' https: blob: data:; connect-src 'self' https: blob: data: wss://socket.sogni.ai")
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff')
 try{
 if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host)||req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host)throw Error('Local use only')
 if(req.method==='GET'&&(p==='/'||/^\/[\w.-]+\.(js|mjs|css|wasm|html|json)$/.test(p)))return file(req,res,p==='/'?'web/index.html':'web'+p)
 if(req.method==='GET'&&/^\/gallery\/Takechain-[\w-]+\.\w+$/.test(p))return file(req,res,dir+p)
 if(req.headers['x-takechain']!=='1')throw Error('Invalid client')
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
 const history=req.method==='GET'&&/^\/sogni\/(v1\/(account\/me|jobs\/list|image\/downloadUrl|media\/downloadUrl|creative-agent\/workflows(\/[a-zA-Z0-9_-]+)?)|v2\/projects\/[a-zA-Z0-9_-]+)(\?.*)?$/.test(p)
 const accountRead=req.method==='GET'&&['/sogni/v2/account/me','/sogni/v4/account/balance','/sogni/v1/subscriptions/status'].includes(p)
 if(accountRead||history||/^\/sogni\/v1\/(chat\/completions|models|model-catalog|creative-agent\/workflows\/(templates|[a-zA-Z0-9_-]+\/confirm-cost))(\?.*)?$/.test(p)){
 const r=await fetch('https://api.sogni.ai'+p.slice(6),{headers:{...(p==='/sogni/v1/chat/completions'?{'X-Sogni-Nonstream-Keepalive':'true'}:{}),...(k?(history&&!p.includes('/creative-agent/')?{'api-key':k}:{Authorization:'Bearer '+k}):{}),'Content-Type':'application/json','User-Agent':'Takechain/0.11'},method:req.method,body:req.method==='POST'?req:undefined,duplex:'half',redirect:'error'})
 res.writeHead(r.status,{'Content-Type':'application/json'});return res.end(await r.text())
 }
 if(p==='/status'&&req.method==='GET'){}
 else if(req.method!=='POST')throw Error('Invalid action')
 else if(p==='/pause')paused=true
 else if(running)throw Error('Batch is running')
 else if(/^\/source\/[a-f0-9-]{36}$/.test(p))return await stageVideo(req,res,p.slice(8))
 else if(p==='/add')await upload(req)
 else if(p==='/run'&&k){processQueue(k)}
 else if(p.startsWith('/remove/')){
 const j=jobs.find(x=>x.uid===p.slice(8));if(!j||j.state==='Done')throw Error('Job not found')
 jobs=jobs.filter(x=>x!==j);persist();fs.rmSync(locationOf(j),{recursive:true,force:true})
 }else throw Error('Invalid action')
 res.setHeader('Content-Type','application/json');res.end(JSON.stringify(status()))
 }catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.message.slice(0,200)}))}
}).listen(8080,'0.0.0.0')
