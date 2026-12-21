// Exercise the production worker and persistent queue. The SDK cannot call
// Sogni here. It records every attempted render and blocks one for a race test.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {once}=require('node:events')
const {spawn}=require('node:child_process')
const {setTimeout:delay}=require('node:timers/promises')
const {buildSync}=require('esbuild')

test('Generate now runs only the requested waiting jobs, leaving older paid work for Run batch',async t=>{
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'takechain-selected-'))
 let worker
 t.after(async()=>{
  if(worker?.exitCode===null&&worker.signalCode===null){
   worker.kill()
   await once(worker,'exit')
  }
  fs.rmSync(tmp,{recursive:true,force:true})
 })
 fs.writeFileSync(tmp+'/sdk.cjs',`
   const fs=require('node:fs')
   let fail=true
   const release=new Promise(resolve=>process.once('message',resolve))
   exports.SogniClient={createInstance:async()=>({projects:{
    cancel:async id=>fs.writeFileSync('cancel',id),
    create:async p=>{
    const prompt=p.positivePrompt
    fs.appendFileSync('calls',prompt+' '+p.billingMode+'\\n')
    if(prompt==='first')await release
    if(prompt==='retry'&&fail){fail=false;throw Error('Stopped by fixture')}
    return {id:'project-'+prompt,waitForCompletion:async()=>{if(prompt==='busy')await new Promise(()=>{})},jobs:[{
      getResultData:async()=>new Blob([prompt],{type:'image/png'})
    }]}
   }}})}
 `)
 buildSync({absWorkingDir:path.resolve(__dirname,'..'),entryPoints:['server.cjs'],
  outfile:tmp+'/worker.cjs',platform:'node',bundle:true,alias:{'@sogni-ai/sogni-client':tmp+'/sdk.cjs'}})
 worker=spawn(process.execPath,['-e',`
  const http=require('node:http'),listen=http.Server.prototype.listen
  http.Server.prototype.listen=function(){
   this.once('listening',()=>process.send(this.address().port))
   return listen.call(this,0,'127.0.0.1')
  }
  require('./worker.cjs')
 `],{cwd:tmp,env:{...process.env,DATA_DIR:tmp},stdio:['ignore','ignore','inherit','ipc']})
 const [port]=await once(worker,'message',{signal:AbortSignal.timeout(10000)})
 const url='http://127.0.0.1:'+port
 const headers={'x-takechain':'1','api-key':'fixture-only-key'}
 async function post(route,body,type,expected=200){
  const r=await fetch(url+route,{method:'POST',body,headers:type?{...headers,'content-type':type}:headers})
  const data=await r.json()
  assert.equal(r.status,expected,data.error||route)
  return data
 }
 const select=(uids,expected)=>post('/run-selected',JSON.stringify({uids}),'application/json',expected)
 async function done(){
  for(let i=0;i<200;i++){
   const status=await (await fetch(url+'/status',{headers})).json()
   if(!status.running)return status.jobs
   await delay(25)
  }
  assert.fail('worker did not finish')
 }
 async function queue(text,paid=false){
  const uid=crypto.randomUUID(),f=new FormData()
  f.set('job',JSON.stringify({uid,mode:'single',model:'fixture',media:'image',params:{},shots:[text],refs:[],paid}))
  await post('/add',f)
  return uid
 }
 const older=await queue('older',true),first=await queue('first'),second=await queue('second'),retry=await queue('retry')
 const initial=await done()
 for(const uids of [[],null,'*',[{},first],[first,first],[first,crypto.randomUUID()],Array.from({length:101},()=>crypto.randomUUID())])
  await select(uids,400)
 for(const body of ['', '[]','{}','null','{',' '.repeat(8193),JSON.stringify({uids:[first],all:true})])
  await post('/run-selected',body,'application/json',400)
 await post('/run-selected',JSON.stringify({uids:[first]}),'text/plain',400)
 assert.equal(fs.existsSync(tmp+'/calls'),false)
 assert.equal((await select([first,second])).running,true)
 await select([older],400)
 await post('/run',undefined,undefined,400)
 worker.send('release')
 const selected=await done()
 assert.deepEqual(selected.map(j=>j.state),['Waiting','Done','Done','Waiting'])
 assert.deepEqual(selected[0],initial[0])
 assert.deepEqual(selected[3],initial[3])
 await select([older,first],400)
 await select([retry])
 assert.equal((await done())[3].state,'Stopped')
 await select([older,retry],400)
 const calls=()=>fs.readFileSync(tmp+'/calls','utf8').trim().split('\n')
 assert.deepEqual(calls(),['first subscription','second subscription','retry subscription'])
 // A deliberate Run batch still processes remaining work and can resume a stopped job.
 await post('/run')
 assert.ok((await done()).every(j=>j.state==='Done'))
 assert.deepEqual(calls().slice(3),['older tokens','retry subscription'])
 // Cancellation never expands to other IDs, even on a malformed request.
 const cancel=(uids,expected)=>post('/cancel',JSON.stringify({uids}),'application/json',expected)
 const busy=await queue('busy'),skip=await queue('skip'),last=await queue('last')
 for(const ids of [[],[last,last],['*'],[last,crypto.randomUUID()]])await cancel(ids,400)
 const run=await post('/run')
 assert.deepEqual(run.activeUids,[busy,skip,last])
 for(let i=0;i<200;i++){
  if(fs.readFileSync(tmp+'/queue.json','utf8').includes('project-busy'))break
  await delay(10)
 }
 await cancel([first,busy,skip])
 const finished=await done()
 assert.equal(finished[1].output,selected[1].output)
 assert.deepEqual(finished.slice(-3).map(j=>j.state),['Canceled','Canceled','Done'])
 assert.equal(fs.readFileSync(tmp+'/cancel','utf8'),'project-busy')
 assert.deepEqual(calls().slice(5),['busy subscription','last subscription'])
 await cancel([busy,skip])
 await select([skip],400)
 await post('/run',undefined,undefined,400)
 assert.ok(!fs.readFileSync(tmp+'/queue.json','utf8').includes(headers['api-key']))
})
