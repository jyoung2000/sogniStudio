// The real HTTP worker and FFmpeg run against a temporary volume. Only SDK
// project creation is simulated. The mock returns the cut video as its result.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {once}=require('node:events')
const {execFileSync,spawn}=require('node:child_process')
const {setTimeout:delay}=require('node:timers/promises')
const {buildSync}=require('esbuild')

test('Docker reuses original media after rendering and restart, then removes it with the queue record',async t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'takechain-inputs-'))
 const uid=crypto.randomUUID(),root=tmp+'/'+uid,ff=process.env.FFMPEG||'ffmpeg'
 let worker,url
 async function stop(){
  if(worker?.exitCode===null&&worker.signalCode===null){
   worker.kill()
   await once(worker,'exit')
  }
 }
 t.after(async()=>{await stop();fs.rmSync(tmp,{recursive:true,force:true})})
 fs.writeFileSync(tmp+'/sdk.cjs',`
   let shot=0
   exports.SogniClient={createInstance:async()=>({projects:{create:async p=>{
    if(!p.referenceVideo||!p.referenceImage||!p.referenceAudio)throw Error('Missing media')
    return {id:'test-'+(++shot),waitForCompletion:async()=>{},jobs:[{
      seed:shot-1,getResultData:async()=>new Blob([p.referenceVideo],{type:'video/mp4'})
    }]}
   }}})}
 `)
 buildSync({absWorkingDir:path.resolve(__dirname,'..'),entryPoints:['server.cjs'],
   outfile:tmp+'/worker.cjs',bundle:true,platform:'node',alias:{'@sogni-ai/sogni-client':tmp+'/sdk.cjs'}})
 async function start(){
  worker=spawn(process.execPath,['-e',`
   const net=require('node:net'),listen=net.Server.prototype.listen
   net.Server.prototype.listen=function(port,host,...rest){
     if(port===8080)this.once('listening',()=>process.send(this.address().port))
     return listen.call(this,0,'127.0.0.1',...rest)
   }
   require('./worker.cjs')
  `],{cwd:tmp,env:{...process.env,DATA_DIR:tmp,FFMPEG:ff},stdio:['ignore','ignore','inherit','ipc']})
  const [port]=await once(worker,'message',{signal:AbortSignal.timeout(10000)})
  url='http://127.0.0.1:'+port
 }
 const headers={'x-takechain':'1'}
 const get=(p,extra={})=>fetch(url+p,{headers:{...headers,...extra}})
 async function post(p,body){
  const r=await fetch(url+p,{method:'POST',body,headers:{...headers,'api-key':'fixture-only'}})
  const data=await r.json()
  assert.equal(r.status,200,data.error)
  return data
 }
 execFileSync(ff,['-loglevel','error','-f','lavfi','-i','color=red:s=160x96:r=24','-t','18',
                  '-c:v','libx264','-threads','1',tmp+'/original.mp4'])
 const original=fs.readFileSync(tmp+'/original.mp4')
 const refs=[
   {kind:'video',tag:'@video1',name:'source.mp4',timeline:true,role:'Motion',start:1,seconds:18},
   {kind:'image',tag:'@image1',name:'pose.webp',persona:'@Nova',role:'Character A',sheet:true},
   {kind:'audio',tag:'@audio1',name:'voice',persona:'@Nova',role:'Voice'}
 ]
 await start()
 await post('/source/'+uid,original)
 const form=new FormData()
 form.set('job',JSON.stringify({uid,mode:'sequence',media:'video',model:'minimax-h3-ref2va-fp8_r2v',
   duration:16,shots:['@Nova stands','@Nova sits'],params:{},refs}))
 form.set('asset1',new Blob(['sheet'],{type:'image/webp'}),'pose.webp')
 form.set('asset2',new Blob(['voice'],{type:'audio/wav'}),'voice')
 await post('/add',form)
 const inode=fs.statSync(root+'/asset0').ino
 let status=await post('/run')
 for(let i=0;status.running&&i<300;i++){
  await delay(100)
  status=await (await get('/status')).json()
 }
 assert.equal(status.jobs[0].state,'Done',status.message)
 assert.equal(fs.statSync(root+'/asset0').ino,inode)
 assert.deepEqual(fs.readdirSync(root).sort(),['0.mp4','1.mp4','asset0','asset1','asset2'])
 const movie=tmp+'/gallery/'+status.jobs[0].output
 const meta=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',movie]))
 const video=meta.streams.find(s=>s.codec_type==='video')
 assert.equal(+video.nb_frames,16*24)
 for(const stream of meta.streams)assert.ok(Math.abs(+stream.duration-16)<.05)
 await stop()
 await start()
 const {jobs:[j]}=await (await get('/status')).json()
 assert.deepEqual(j.projectIds,['test-1','test-2'])
 assert.deepEqual(j.seeds,[0,1])
 assert.equal(j.refs[0].start,1)
 assert.equal(j.refs[1].sheet,true)
 const shots='/shot/'+uid+'/'
 assert.equal(j.shotFiles,true)
 for(const i of [0,1]){
  const clip=await fetch(url+shots+i,{headers:{range:'bytes=4-19'}})
  assert.equal(clip.status,206)
  assert.equal(clip.headers.get('content-type'),'video/mp4')
  assert.deepEqual(Buffer.from(await clip.arrayBuffer()),fs.readFileSync(root+'/'+i+'.mp4').subarray(4,20))
 }
 for(const tail of ['-1','01','2','0.mp4','asset1','0?file=queue.json'])assert.equal((await get(shots+tail)).status,404)
 fs.unlinkSync(root+'/0.mp4')
 fs.symlinkSync(tmp+'/queue.json',root+'/0.mp4')
 assert.equal((await get(shots+'0')).status,404)
 const prefix='/input/'+uid+'/'
 assert.equal((await fetch(url+prefix+'0')).status,400)
 assert.equal((await get(prefix+'0',{origin:'https://other.example'})).status,400)
 for(const path of ['-1','01','3','0.mp4','0?x','%2fqueue.json'])assert.equal((await get(prefix+path)).status,404)
 for(const [index,type,data] of [[0,'video/mp4',original],[1,'image/webp','sheet'],[2,'audio/wav','voice']]){
  const r=await get(prefix+index)
  assert.equal(r.status,200)
  assert.equal(r.headers.get('content-type'),type)
  assert.deepEqual(Buffer.from(await r.arrayBuffer()),Buffer.from(data))
 }
 const partial=await get(prefix+'0',{range:'bytes=10-24'})
 assert.equal(partial.status,206)
 assert.deepEqual(Buffer.from(await partial.arrayBuffer()),original.subarray(10,25))
 // Older Docker releases discarded input files after exporting.
 fs.unlinkSync(root+'/asset1')
 assert.equal((await get(prefix+'1')).status,404)
 fs.symlinkSync(tmp+'/queue.json',root+'/asset1')
 assert.equal((await get(prefix+'1')).status,404)
 assert.deepEqual((await post('/remove/'+uid)).jobs,[])
 assert.equal((await get(prefix+'0')).status,404)
 assert.equal((await get(shots+'1')).status,404)
 assert.equal(fs.existsSync(root),false)
 assert.equal(fs.existsSync(tmp+'/gallery/'+j.output),true)
})
