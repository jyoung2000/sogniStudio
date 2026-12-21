// Local worker with a simulated subscription service and recording SDK.
// No outbound requests are allowed, including during the account check.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {spawn}=require('node:child_process')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const {buildSync}=require('esbuild')

test('Docker Unlimited only persists, checks pending jobs, guards previews and blocks token fallback',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tc-guard-'))
 let worker,url
 async function stop(){
  if(worker?.exitCode===null&&worker.signalCode===null){
   worker.kill()
   await once(worker,'exit')
  }
 }
 t.after(async()=>{await stop();fs.rmSync(dir,{recursive:true,force:true})})
 fs.mkdirSync(dir+'/web')
 fs.writeFileSync(dir+'/web/style-stock.webp','sample')
 fs.writeFileSync(dir+'/calls','')
 fs.writeFileSync(dir+'/sdk.cjs',`
  const fs=require('node:fs')
  const release=new Promise(resolve=>process.once('message',resolve))
  const now=Date.now
  let offset=0
  Date.now=()=>now()+offset
  const record=line=>fs.appendFileSync('calls',line+'\\n')
  globalThis.fetch=async(url,options)=>{
   if(options.headers.Authorization!=='Bearer fixture-secret')throw Error('Wrong key or authentication method')
   if(url==='https://api.sogni.ai/v1/subscriptions/status'){
    const mode=fs.readFileSync('membership','utf8')
    record('verify')
    if(mode==='error')throw Error('fixture-secret')
    const sub={tier:mode==='invalid'?'other':'unlimited_pro',active:mode!=='inactive'}
    return Response.json({status:'success',data:{subscription:sub}})
   }
   if(url==='https://api.sogni.ai/v1/chat/completions'){
    record('chat '+JSON.parse(options.body).billing_mode)
    return Response.json({choices:[]})
   }
   throw Error('Unexpected remote request')
  }
  exports.SogniClient={createInstance:async()=>({projects:{create:async p=>{
   record(p.modelId+' '+p.billingMode)
   if(p.positivePrompt==='hold')await release
   if(p.positivePrompt==='expire'){
    fs.writeFileSync('membership','inactive')
    offset+=61000
   }
   return {id:'id',waitForCompletion:async()=>{},jobs:[{
    getResultData:async()=>new Blob(['result'],{type:'image/png'})
   }]}
  }}})}
 `)
 buildSync({absWorkingDir:path.resolve(__dirname,'..'),entryPoints:['server.cjs'],platform:'node',bundle:true,
  outfile:dir+'/worker.cjs',alias:{'@sogni-ai/sogni-client':dir+'/sdk.cjs'}})
 async function start(){
  worker=spawn(process.execPath,['-e',`
   const http=require('node:http'),listen=http.Server.prototype.listen
   http.Server.prototype.listen=function(){
    this.once('listening',()=>process.send(this.address().port))
    return listen.call(this,0,'127.0.0.1')
   }
   require('./worker.cjs')
  `],{cwd:dir,env:{...process.env,DATA_DIR:dir},stdio:['ignore','ignore','inherit','ipc']})
  const [port]=await once(worker,'message',{signal:AbortSignal.timeout(10000)})
  url='http://127.0.0.1:'+port
 }
 const headers={'x-takechain':'1','api-key':'fixture-secret'}
 const calls=()=>fs.readFileSync(dir+'/calls','utf8').trim().split('\n').filter(Boolean)
 const membership=mode=>fs.writeFileSync(dir+'/membership',mode)
 const status=async()=>await (await fetch(url+'/status',{headers})).json()
 async function request(endpoint,payload,code=200,extra={}){
  const json=payload!==undefined&&!(payload instanceof FormData)
  const r=await fetch(url+endpoint,{method:'POST',headers:{...headers,...(json?{'content-type':'application/json'}:{}),...extra},
   body:json?JSON.stringify(payload):payload})
  const text=await r.text()
  assert.equal(r.status,code,endpoint+' '+text.slice(0,130))
  assert.ok(!text.includes(headers['api-key']))
  return text==='result'?text:JSON.parse(text)
 }
 async function done(){
  for(let i=0;i<250;i++){
   const state=await status()
   if(!state.running)return state.jobs
   await delay(20)
  }
  assert.fail('worker still busy')
 }
 const included='z_image_turbo_bf16'
 async function add(prompt,fields={},code=200){
  const uid=crypto.randomUUID(),data=new FormData()
  data.set('job',JSON.stringify({uid,mode:'single',media:'image',model:included,refs:[],shots:[prompt],params:{},...fields}))
  await request('/add',data,code)
  return uid
 }
 const toggle=(enabled,code)=>request('/unlimited-only',{enabled},code)
 const select=(uids,code)=>request('/run-selected',{uids},code)
 const chat={model:'qwen4-35b-a3b-gguf-iq4xs',billing_mode:'subscription',sogni_tools:false,messages:[]}
 const chatPath='/sogni/v1/chat/completions'
 await start()
 assert.equal((await status()).unlimitedOnly,false)
 const first=await add('hold'),paid=await add('old',{model:'happywan',paid:true})
 await toggle('true',400)
 assert.equal((await toggle(true)).unlimitedOnly,true)
 await stop();await start()
 assert.equal((await status()).unlimitedOnly,true)
 await add('fake',{model:'happywan',tags:['standard'],paid:false},400)
 await add('unknown',{model:'unknown'},400)
 await add('legacy',{paid:true},400)
 await add('hosted',{mode:'workflow'},400)
 await request('/run',undefined,400)
 await select([first,paid],400)
 await request('/sogni/v1/creative-agent/workflows/id/confirm-cost',{},400)
 assert.equal((await fetch(url+'/sogni/v1/creative-agent/workflows/id/confirm-cost',{headers})).status,400)
 for(const patch of [{billing_mode:'tokens'},{billing_mode:'auto'},{sogni_tools:true},{model:'unknown'},{model_id:'gpt-image-2'}])
  await request(chatPath,{...chat,...patch},400)
 assert.deepEqual(calls(),[])
 assert.equal((await status()).jobs.length,2)
 for(const mode of ['error','inactive','invalid']){
  membership(mode)
  await select([first],400)
  assert.equal((await status()).running,false)
 }
 const sheet=new FormData()
 sheet.set('profile','{}')
 sheet.set('photo',new Blob(['fixture'],{type:'image/jpeg'}),'photo.jpg')
 await request('/sheet',sheet,400)
 await request('/style-test',{notes:'Matte'},400)
 await request(chatPath,chat,400)
 assert.ok(calls().every(s=>s==='verify'))
 membership('active')
 assert.equal((await select([first])).running,true)
 await toggle(false,400)
 worker.send('release')
 assert.deepEqual((await done()).map(j=>j.state),['Done','Waiting'])
 await request('/sheet',sheet)
 await request('/style-test',{notes:'Matte'})
 await request(chatPath,chat)
 assert.deepEqual(calls().filter(x=>x!=='verify'),[included+' subscription',
  'qwen_image_edit_2511_fp8 subscription','qwen_image_edit_2511_fp8 subscription','chat subscription'])
 const expiring=await add('expire'),later=await add('later')
 await select([expiring,later])
 assert.deepEqual((await done()).map(j=>j.state),['Done','Waiting','Done','Stopped'])
 assert.deepEqual(calls().slice(-3),['verify',included+' subscription','verify'])
 assert.equal((await toggle(false)).unlimitedOnly,false)
 await request('/run-selected',{uids:[paid]},400,{'x-takechain-unlimited-only':'1'})
 await select([paid])
 await done()
 assert.equal(calls().at(-1),'happywan tokens')
 for(const name of ['queue.json','unlimited-only.json'])assert.ok(!fs.readFileSync(dir+'/'+name,'utf8').includes(headers['api-key']))
})
