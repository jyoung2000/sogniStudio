const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const http=require('node:http')
const https=require('node:https')
const crypto=require('node:crypto')
const {createSyncHub}=require(process.env.TEST_HUB_MODULE||'../sync-server.cjs')

test('opt-in LAN library, pinned TLS, revision checks, restart and revocation',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'takechain-sync-'))
 let api=createSyncHub({dir,port:0})
 const local=http.createServer((req,res)=>api.handle(req,res))
 await new Promise(resolve=>local.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{
  await api.close()
  local.close()
  fs.rmSync(dir,{force:true,recursive:true})
 })
 const configFile=path.join(dir,'library','hub.json')
 let port,ca,pin,token
 async function call(route,body={},status=200,remote=false,options={}){
  return new Promise((resolve,reject)=>{
   const client=remote?https:http
   const r=client.request({
    method:'POST',host:'127.0.0.1',port:remote?port:local.address().port,path:'/library/'+route,
    agent:false,...(remote?{ca,servername:'takechain.local'}:{}),
    headers:{'content-type':'application/json',...(remote?{authorization:'Bearer '+token}:{}),...options}
   },res=>{
    try{
     assert.equal(res.statusCode,status,route)
     assert.equal(res.headers['access-control-allow-origin'],undefined)
     assert.equal(res.headers['cache-control'],'no-store')
     if(remote)assert.equal(crypto.createHash('sha256').update(res.socket.getPeerCertificate().raw).digest('base64url'),pin)
    }catch(e){res.resume();return reject(e)}
    let text=''
    res.setEncoding('utf8')
    res.on('data',chunk=>text+=chunk)
    res.on('end',()=>{
     try{
      const data=JSON.parse(text)
      if(status!==200){
       assert.deepEqual(Object.keys(data),['error'])
       assert.ok(!text.includes(dir)&&!text.includes(token))
      }
      resolve(data)
     }catch(e){reject(e)}
    })
   })
   r.on('error',reject)
   r.end(JSON.stringify(body))
  })
 }
 const config=action=>call('config',{action})
 const prior=await config('status')
 assert.equal(prior.enabled,false)
 assert.equal(prior.code,undefined)
 await call('index',{},401)
 const enabled=await config('enable')
 assert.equal(enabled.enabled,true)
 assert.equal(enabled.hub,prior.hub)
 assert.match(enabled.code,/^[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/)
 ;[pin,token]=enabled.code.split('.')
 port=enabled.port
 ca=JSON.parse(fs.readFileSync(configFile)).cert
 assert.equal(fs.statSync(configFile).mode&0o777,0o600)
 assert.equal((await config('status')).code,undefined)
 assert.deepEqual(await config('reveal'),enabled)
 assert.deepEqual(await call('index',{},200,true),{hub:prior.hub,entries:[]})
 await call('index',{},401,true,{authorization:''})
 await call('index',{},401,true,{authorization:'Bearer '+'A'.repeat(43)})
 await call('config',{action:'reveal'},404,true)
 await call('index',{},403,true,{origin:'https://takechain.local'})
 await call('index',{},400,true,{'content-type':'text/plain'})
 await call('../status',{},404,true)
 await call('index',{bad:'x'.repeat(600*1024)},413,true)
 const id=crypto.randomUUID(),version=crypto.randomUUID(),kind='persona'
 const revision={id,version,kind,chunks:2,deleted:false}
 const draft={...revision,base:null}
 const one={id,version,index:0,data:crypto.randomBytes(384*1024).toString('base64')}
 const two={id,version,index:1,data:'YQ=='}
 await call('chunk',{...two,id:'../etc/passwd'},400,true)
 await call('chunk',{...two,version:'../test'},400,true)
 await call('chunk',{...two,index:1024},400,true)
 await call('chunk',{...two,data:'a!'},400,true)
 await call('chunk',{...two,data:one.data+'YQ=='},400,true)
 await call('chunk',one,200,true)
 await call('chunk',one)
 await call('chunk',{...one,data:'YQ=='},409,true)
 await call('commit',draft,409)
 await call('read',{id,version,index:0},409,true)
 assert.deepEqual((await call('index')).entries,[])
 await call('chunk',two,200,true)
 await call('commit',draft,200,true)
 await call('commit',draft)
 await call('chunk',one,409,true)
 assert.deepEqual((await call('index')).entries,[revision])
 assert.equal((await call('read',{id,version,index:0})).data,one.data)
 assert.equal((await call('read',{id,version,index:1},200,true)).data,two.data)
 await call('read',{id,version,index:2},409,true)
 const attempts=await Promise.all(['YQ==','Yg=='].map(async data=>{
  const v=crypto.randomUUID()
  await call('chunk',{id,version:v,index:0,data})
  return {commit:{...draft,version:v,base:version,chunks:1},data}
 }))
 await call('commit',attempts[0].commit)
 await call('commit',attempts[1].commit,409,true)
 await call('commit',draft,409,true)
 await call('read',{id,version,index:0},409)
 await call('chunk',two,409)
 const current=attempts[0].commit.version
 const del={id,kind,version:crypto.randomUUID(),deleted:true,chunks:0}
 await call('commit',{...del,base:version},409,true)
 await call('commit',{...del,base:current})
 await call('read',{id,version:current,index:0},409,true)
 const plain=async type=>{
  const id=crypto.randomUUID(),version=crypto.randomUUID()
  await call('chunk',{id,version,index:0,data:'YWJj'})
  const entry={id,version,kind:type,chunks:1,deleted:false}
  await call('commit',{...entry,base:null})
  return entry
 }
 const prompt=await plain('prompt'),style=await plain('style')
 // Age an abandoned upload and a committed item equally. A restart may
 // reclaim the partial upload only, preserving old live library data.
 const abandoned=path.join(dir,'library',id+'.'+attempts[1].commit.version)
 const live=path.join(dir,'library',prompt.id+'.'+prompt.version)
 fs.utimesSync(abandoned,1,1)
 fs.utimesSync(live,1,1)
 await api.close()
 api=createSyncHub({dir,port:0})
 const resumed=await config('reveal')
 assert.equal(resumed.hub,prior.hub)
 assert.equal(resumed.code,enabled.code)
 port=resumed.port
 assert.deepEqual((await call('index',{},200,true)).entries,[del,prompt,style])
 assert.equal(fs.existsSync(abandoned),false)
 assert.equal((await call('read',{id:prompt.id,version:prompt.version,index:0},200,true)).data,'YWJj')
 const replacement=await config('rotate')
 assert.equal(replacement.code.split('.')[0],pin)
 assert.notEqual(replacement.code,enabled.code)
 await call('index',{},401,true)
 token=replacement.code.split('.')[1]
 await call('index',{},200,true)
 assert.equal((await config('disable')).enabled,false)
 await call('index',{},401)
 await assert.rejects(()=>call('index',{},200,true),{code:'ECONNREFUSED'})
 await api.close()
 api=createSyncHub({dir,port:0})
 assert.equal((await config('status')).enabled,false)
 const back=await config('enable')
 port=back.port
 assert.equal(back.code,replacement.code)
 assert.deepEqual((await call('index',{},200,true)).entries,[del,prompt,style])
})
