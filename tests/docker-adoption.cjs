// Exercise the real HTTPS gateway, subscription guard, disk queue and SDK
// adapter. All listeners are loopback-only. The fixture has no network API.
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const https=require('node:https'),crypto=require('node:crypto')
const {spawn,execFileSync}=require('node:child_process')
const {once}=require('node:events')
const {setTimeout:delay}=require('node:timers/promises')
const {buildSync}=require('esbuild')

const fixture=`
 const fs=require('node:fs'),crypto=require('node:crypto')
 const release=new Promise(ok=>process.once('message',ok))
 const digest=x=>crypto.createHash('sha256').update(x).digest('hex')
 global.fetch=async(url,options)=>{
  if(url!=='https://api.sogni.ai/v1/subscriptions/status')throw Error('Network access is blocked.')
  const active=digest(options.headers.Authorization)===process.env.EXPECTED
  return Response.json({status:'success',data:{subscription:{active,tier:'unlimited_pro'}}})
 }
 exports.SogniClient={createInstance:async({apiKey})=>{
  if(digest('Bearer '+apiKey)!==process.env.EXPECTED)throw Error('Invalid fixture key.')
  return {projects:{create:async params=>{
   const {positivePrompt:prompt,billingMode,modelId}=params
   fs.appendFileSync('calls',JSON.stringify({prompt,billingMode,modelId})+'\\n')
   if(prompt==='Frame 1')await release
   return {id:'id-'+prompt.slice(-1),waitForCompletion:async()=>{},jobs:[{
    getResultData:async()=>new Blob([prompt],{type:'image/png'})
   }]}
  }}}
 }}
`
const launch=`
 const net=require('node:net'),listen=net.Server.prototype.listen
 net.Server.prototype.listen=function(port,host,...rest){
  if(port===8443)this.once('listening',()=>process.send(this.address().port))
  return listen.call(this,0,'127.0.0.1',...rest)
 }
 require('./worker.cjs')
`
test('a paired Android phone can disconnect after Docker accepts four Unlimited jobs',async t=>{
 const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tc-adopt-'))
 const dir=tmp+'/data',access=tmp+'/access',host='192.168.8.119:18443'
 const random=()=>crypto.randomBytes(32).toString('base64url')
 const password=random(),apiKey=random(),ownerKey=random(),owner=crypto.randomUUID()
 const env={...process.env,DATA_DIR:dir,TAKECHAIN_HTTPS_DIR:access,TAKECHAIN_LAN_IP:'192.168.8.119',
  EXPECTED:crypto.createHash('sha256').update('Bearer '+apiKey).digest('hex')}
 let worker,port
 async function stop(){
  if(worker?.exitCode===null&&worker.signalCode===null){
   worker.kill()
   await once(worker,'exit')
  }
 }
 t.after(async()=>{await stop();fs.rmSync(tmp,{recursive:true,force:true})})
 execFileSync(process.execPath,['credentials.cjs'],{cwd:root,env,input:'owner\n'+password+'\n'})
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',access+'/lan.key',
  '-out',access+'/lan.crt','-days','1','-subj','/CN=Takechain','-addext','subjectAltName=IP:127.0.0.1,IP:192.168.8.119'],
  {stdio:'ignore'})
 const ca=fs.readFileSync(access+'/lan.crt')
 fs.writeFileSync(tmp+'/sdk.cjs',fixture)
 buildSync({absWorkingDir:root,entryPoints:['server.cjs'],platform:'node',bundle:true,
  outfile:tmp+'/worker.cjs',alias:{'@sogni-ai/sogni-client':tmp+'/sdk.cjs'}})
 async function start(){
  worker=spawn(process.execPath,['-e',launch],{cwd:tmp,env,stdio:['ignore','ignore','inherit','ipc']})
  ;[port]=await once(worker,'message',{signal:AbortSignal.timeout(20000)})
 }
 const call=(url,body,headers,expected=200)=>new Promise((resolve,reject)=>{
  const login=url==='/access/login'
  const req=https.request({hostname:'127.0.0.1',port,path:url,method:'POST',agent:false,ca,
   headers:{host,'Content-Type':login?'application/x-www-form-urlencoded':'application/json',...headers},
   signal:AbortSignal.timeout(20000)},res=>{
   let text=''
   res.on('data',b=>text+=b)
   res.on('end',()=>{
    try{
     assert.equal(res.statusCode,expected,url+' returned HTTP '+res.statusCode)
     assert.ok(!text.includes(apiKey)&&!text.includes(ownerKey)&&!text.includes(password))
     resolve(login?res.headers['set-cookie'][0].split(';')[0]:JSON.parse(text))
    }catch(error){reject(error)}
   })
  })
  req.on('error',reject)
  req.end(login?body:JSON.stringify(body))
 })
 await start()
 const admin={origin:'https://'+host,'x-takechain':'1'}
 admin.cookie=await call('/access/login',new URLSearchParams({username:'owner',password}).toString(),admin,303)
 const {hub}=await call('/library/config',{action:'enable'},admin)
 const {ticket}=await call('/access/invite',{kind:'lan'},admin)
 const [pin,invite]=ticket.split('.')
 assert.equal(pin,crypto.createHash('sha256').update(new crypto.X509Certificate(ca).raw).digest('base64url'))
 const {device}=await call('/library/pair',{},{authorization:'Bearer '+invite})
 const phone=(method,body,status)=>call('/library/workspace-'+method,body,{authorization:'Bearer '+device},status)
 const uids=[]
 const submit=async(i,model='z_image_turbo_bf16')=>{
  const uid=crypto.randomUUID()
  const job={uid,mode:'single',media:'image',state:'Waiting',shots:['Frame '+i],params:{},model,refs:[],completed:0}
  const item={owner,uid,job,files:[],updated:Date.now()}
  if(i===1){
   job.refs=[{kind:'image',name:'sample.png',tag:'@image1'}]
   job.params.referenceImage='@image1'
   item.files=[{slot:'ref0',type:'image/png',size:3}]
  }
  await phone('put',{item,ownerKey})
  if(item.files.length)await phone('upload',{owner,ownerKey,uid,slot:'ref0',size:3,offset:0,data:'YWJj'})
  return uid
 }
 for(let i=1;i<=4;i++)uids.push(await submit(i))
 const blocked=await submit(5,'unknown-model')
 const intent={hub,owner,ownerKey,uids,requestId:crypto.randomUUID()}
 await phone('run',{...intent,apiKey,uids:[uids[0],blocked],requestId:crypto.randomUUID()},422)
 await phone('run',{...intent,apiKey:'inactive',requestId:crypto.randomUUID()},422)
 assert.ok(!fs.existsSync(tmp+'/calls'))
 assert.ok(!fs.existsSync(dir+'/queue.json'))
 const accepted=await phone('run',{...intent,apiKey})
 assert.equal(accepted.accepted,true)
 assert.deepEqual(accepted.uids,uids)
 // No further phone or browser connection while the SDK runs. Wait on disk.
 const queue=()=>JSON.parse(fs.readFileSync(dir+'/queue.json'))
 const calls=()=>fs.readFileSync(tmp+'/calls','utf8').trim().split('\n').map(JSON.parse)
 assert.deepEqual(queue().map(j=>j.uid),uids)
 assert.equal(fs.readFileSync(dir+'/'+uids[0]+'/asset0','utf8'),'abc')
 worker.send('release')
 for(let i=0;i<250&&!queue().every(j=>j.state==='Done');i++)await delay(20)
 assert.deepEqual(queue().map(j=>j.state),Array(4).fill('Done'))
 assert.deepEqual(calls(),uids.map((_,i)=>({prompt:'Frame '+(i+1),billingMode:'subscription',modelId:'z_image_turbo_bf16'})))
 const index=await phone('index',{})
 const results=index.items.filter(item=>item.owner==='docker')
 assert.deepEqual(results.map(item=>item.uid),uids)
 assert.equal(index.items.length,5) // four Docker jobs and one rejected phone copy
 for(const [i,uid] of uids.entries()){
  const {data}=await phone('read',{owner:'docker',uid,slot:'output',offset:0})
  assert.equal(Buffer.from(data,'base64').toString(),'Frame '+(i+1))
 }
 await stop()
 await start()
 const receipt=await phone('check',intent)
 assert.equal(receipt.accepted,true)
 assert.deepEqual(receipt.uids,uids)
 assert.equal((await phone('run',{...intent,apiKey})).accepted,true)
 assert.equal(calls().length,4)
 assert.deepEqual(queue().map(j=>j.uid),uids)
 for(const folder of [dir,access]){
  for(const name of fs.readdirSync(folder,{recursive:true})){
   const file=path.join(folder,name)
   if(!fs.lstatSync(file).isFile())continue
   const raw=fs.readFileSync(file)
   for(const value of [apiKey,password,device,ownerKey,invite])assert.ok(!raw.includes(value),name)
  }
 }
})
