const test=require('node:test'),assert=require('node:assert/strict')
const {generateKeyPair,SignJWT}=require('jose')
const {verifier,settings}=require('../secure-access.cjs')
const {remoteTests}=require('../remote-tests.cjs')
const models=require('../web/models.json')
test('Access tokens need a signed application JWT for exactly this issuer and audience',async()=>{
 const {publicKey,privateKey}=await generateKeyPair('RS256')
 const cfg=settings({team:'studio',audience:'f'.repeat(64),hostname:'studio.example.net'})
 const verify=verifier(cfg,publicKey)
 const issue=overrides=>new SignJWT({type:'app',iss:'https://studio.cloudflareaccess.com',aud:[cfg.audience],
   exp:Math.floor(Date.now()/1000)+60,...overrides}).setIssuedAt().setProtectedHeader({alg:'RS256'}).sign(privateKey)
 assert.equal((await verify(await issue({}))).type,'app')
 for(const claims of [{exp:1},{type:'org'},{aud:'other'},{iss:'https://other.cloudflareaccess.com'}])
  await assert.rejects(verify(await issue(claims)))
 await assert.rejects(verify(''))
})
function setup({live=true,covered=true,verify=async()=>{}}={}){
 let time=1
 const submissions=[],writes=[],quotes=[]
 const m=remoteTests({models,enabled:()=>true,status:()=>({}),verify,busy:()=>false,now:()=>time,
  submit:async(job,key,guard)=>{guard();submissions.push(job)},
  send:async(key,rpc,sid,version)=>{
   if(!rpc.id)return new Response(null,{status:202})
   if(rpc.params?.name==='quote')quotes.push(rpc.params.arguments.arguments)
   const result=rpc.method==='initialize'?{protocolVersion:version}:rpc.method==='tools/list'?
    {tools:['get_balance','quote','generate_video'].map(name=>({name}))}:{structuredContent:{data:rpc.params.name==='quote'?
    {available:true,covered_by_subscription:covered}:{subscription:{active:true}}}}
   return Response.json({id:rpc.id,jsonrpc:'2.0',result})
  },chat:async(url,options)=>{
   writes.push(JSON.parse(options.body))
   return Response.json({choices:[{message:{content:JSON.stringify({shots:['A red marble rolls down the ramp, strikes the bell and stops.']})}}]})
  }})
 const token=m.issue('browser',live,'dummy')
 async function call(name,args={},auth=token){
  let status,body
  await m.handle({method:'POST',headers:{authorization:'Bearer '+auth}},
   {writeHead:n=>status=n,setHeader(){},end:s=>body=JSON.parse(s)},async()=>({
    jsonrpc:'2.0',method:'tools/call',id:1,params:{name,arguments:args}}))
  return {status,...body}
 }
 async function wait(){while(m.working())await new Promise(ok=>setTimeout(ok,5))}
 return {m,call,submissions,writes,quotes,wait,advance:ms=>time+=ms}
}
const run='takechain_test_h3'
test('diagnostics work without a key and cannot generate, change prompts or read files',async()=>{
 const {call,m,advance}=setup({live:false})
 assert.equal((await call(run,{},'bad')).status,401)
 assert.ok((await call(run)).error)
 assert.ok((await call('takechain_status',{id:1})).error)
 assert.ok((await call('read_file')).error)
 const result=await call('takechain_continuity')
 assert.equal(result.result?.structuredContent?.clips,4,JSON.stringify(result))
 advance(3599999)
 assert.equal(m.info().active,true)
 advance(1)
 assert.equal((await call('takechain_status')).status,401)
 m.revoke()
})
test('one reservation, two protected writing passes, two quotes and one subscription job',async()=>{
 const {m,call,submissions,writes,quotes,wait}=setup()
 assert.ok((await call(run,{model:'premium'})).error)
 const results=await Promise.all([call(run),call(run)])
 assert.equal(results.filter(r=>r.result?.structuredContent?.accepted).length,1)
 await wait()
 assert.equal(submissions.length,1,JSON.stringify(m.info()))
 assert.equal(writes.length,2)
 assert.ok(writes.every(p=>p.billing_mode==='subscription'&&p.safe_content_filter))
 assert.equal(quotes.length,2)
 assert.ok(quotes.every(q=>q.billing_mode==='subscription'&&q.duration===8))
 assert.ok((await call(run)).error)
 m.revoke()
 assert.equal((await call('takechain_status')).status,401)
})
test('no generation after denied quote, revocation or lost membership',async()=>{
 for(const opts of [{covered:false},{verify:async()=>{throw Error()}},{}]){
  const {m,call,submissions,writes,wait}=setup(opts)
  await call(run)
  if(!Object.keys(opts).length)m.revoke()
  await wait()
  assert.equal(writes.length+submissions.length,0)
  m.revoke()
 }
})
test('Docker sign-in gates HTML, media and APIs, verifies origin and revokes the session',async t=>{
 const fs=require('node:fs'),http=require('node:http')
 const dir=fs.mkdtempSync(require('node:os').tmpdir()+'/studio-login-')
 const {createAccess}=require('../secure-access.cjs')
 const readJSON=async req=>{let text='';for await(const chunk of req)text+=chunk;return JSON.parse(text)}
 const gate=createAccess({local:true,dir,readJSON,app:(req,res)=>res.end('private')})
 const server=http.createServer(gate.lan)
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 t.after(()=>{server.close();fs.rmSync(dir,{recursive:true,force:true})})
 const origin='http://127.0.0.1:'+server.address().port
 const read=(path,cookie='')=>fetch(origin+path,{headers:{cookie}})
 for(const path of ['/status','/assets/list','/assets/export','/gallery/Takechain-1.mp4','/app.js','/library/config'])
  assert.equal((await read(path)).status,403)
 assert.match(await (await read('/')).text(),/name="username"/)
 const password=crypto.randomUUID()
 require('node:child_process').execFileSync(process.execPath,['credentials.cjs'],{
  input:'tester\n'+password+'\n',env:{...process.env,TAKECHAIN_HTTPS_DIR:dir}})
 assert.ok(!fs.readFileSync(dir+'/login.json','utf8').includes(password))
 const login=(secret,from=origin)=>fetch(origin+'/access/login',{method:'POST',redirect:'manual',
  body:new URLSearchParams({username:'tester',password:secret}),headers:{origin:from}})
 assert.equal((await login(password,'https://untrusted.example')).status,403)
 assert.equal((await login('wrong')).status,401)
 const response=await login(password)
 assert.equal(response.status,303)
 assert.match(response.headers.get('set-cookie'),/HttpOnly; SameSite=Strict/)
 const cookie=response.headers.get('set-cookie').split(';')[0]
 assert.equal(await (await read('/status',cookie)).text(),'private')
 const second=(await login(password)).headers.get('set-cookie').split(';')[0]
 const next=crypto.randomUUID()
 const update=(current,other=next,from=origin,session=cookie)=>fetch(origin+'/access/password',{
  method:'POST',headers:{origin:from,cookie:session,'X-Takechain':'1','Content-Type':'application/json'},
  body:JSON.stringify({current,next:other})})
 assert.equal((await update(password,next,'https://other.example')).status,403)
 assert.equal((await update(password,next,origin,'')).status,403)
 assert.equal((await update('wrong')).status,400)
 assert.equal((await update(password,'short')).status,400)
 assert.equal((await update(password)).status,200)
 for(const session of [cookie,second])assert.equal((await read('/status',session)).status,403)
 assert.ok(!fs.readFileSync(dir+'/login.json','utf8').includes(next))
 assert.equal((await login(password)).status,401)
 const fresh=await login(next)
 assert.equal(fresh.status,303)
 const renewed=fresh.headers.get('set-cookie').split(';')[0]
 const logout=await fetch(origin+'/access/logout',{method:'POST',headers:{origin,cookie:renewed,'X-Takechain':'1'}})
 assert.equal(logout.status,200)
 assert.equal((await read('/status',renewed)).status,403)
})
