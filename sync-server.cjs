// Sync administration requires a Studio session. One-use phone invitations
// are bound to the verified Cloudflare Access or private LAN listener.
const fs=require('node:fs')
const path=require('node:path')
const https=require('node:https')
const crypto=require('node:crypto')
const {promisify}=require('node:util')
const pki=require('node-forge/lib/pki')
const sha256=require('node-forge/lib/sha256')

const limit=600*1024
const chunkSize=384*1024
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v)
const kinds=new Set(['prompt','style','persona'])
const assetMethods=new Set(['/library/assets','/library/asset','/library/asset-upload','/library/asset-edit'])
const {routes:workspaceMethods}=require('./workspace-server.cjs')
const methods=new Set([...workspaceMethods,'/library/index','/library/commit','/library/read','/library/chunk',...assetMethods])
const secret=()=>crypto.randomBytes(32).toString('base64url')
const privateNet=new (require('node:net').BlockList)()
for(const [host,bits] of [['127.0.0.0',8],['10.0.0.0',8],['172.16.0.0',12],['192.168.0.0',16],['100.64.0.0',10]])privateNet.addSubnet(host,bits)

async function identity(){
 // Generate the private key with Node's native provider. Forge is used only
 // with our own keys and fixed certificate attributes, never network input.
 const pair=await promisify(crypto.generateKeyPair)('rsa',{
  modulusLength:3072,publicKeyEncoding:{type:'spki',format:'pem'},
  privateKeyEncoding:{type:'pkcs8',format:'pem'}
 })
 const cert=pki.createCertificate()
 cert.publicKey=pki.publicKeyFromPem(pair.publicKey)
 cert.serialNumber='01'+crypto.randomBytes(15).toString('hex')
 cert.validity.notBefore=new Date(Date.now()-86400000)
 cert.validity.notAfter.setUTCFullYear(new Date().getUTCFullYear()+10)
 const name=[{name:'commonName',value:'takechain.local'}]
 cert.setSubject(name)
 cert.setIssuer(name)
 cert.setExtensions([
  {name:'basicConstraints',critical:true,cA:false},
  {name:'keyUsage',critical:true,digitalSignature:true,keyEncipherment:true},
  {name:'extKeyUsage',serverAuth:true},
  {name:'subjectAltName',altNames:[{type:2,value:'takechain.local'}]}
 ])
 cert.sign(pki.privateKeyFromPem(pair.privateKey),sha256.create())
 return {cert:pki.certificateToPem(cert),key:pair.privateKey,token:secret()}
}

class Failure extends Error{
 constructor(status,msg){super(msg);this.status=status}
}
function requireValue(condition){
 if(!condition)throw new Failure(400,'Invalid library request.')
}
function conflict(){
 throw new Failure(409,'The library item changed. Sync again.')
}
function atomic(file,bytes){
 const tmp=file+'.tmp'
 fs.writeFileSync(tmp,bytes,{mode:0o600,flush:true})
 fs.renameSync(tmp,file)
}
function load(file,fallback){
 try{return JSON.parse(fs.readFileSync(file,'utf8'))}
 catch(e){if(e.code==='ENOENT')return fallback;throw e}
}
async function payload(req){
 if(Number(req.headers['content-length'])>limit)throw new Failure(413,'Library request is too large.')
 const parts=[]
 let size=0
 for await(const part of req.iterator({destroyOnReturn:false})){
  if((size+=part.length)>limit)throw new Failure(413,'Library request is too large.')
  parts.push(part)
 }
 let value
 try{value=JSON.parse(Buffer.concat(parts).toString('utf8'))}catch{}
 requireValue(value&&typeof value==='object'&&!Array.isArray(value))
 return value
}

// Stage independently addressed chunks. The single atomic manifest rename
// publishes an entire revision or its tombstone, even across process restarts.
// Never serve partial uploads and never let a retired version become live again.
function library(root){
 const file=path.join(root,'manifest.json')
 let {entries,retired}=load(file,{entries:{},retired:{}})
 const location=(id,version)=>path.join(root,id+'.'+version)
 const staging=new Map()
 let nextSweep=0
 function sweep(){
  const now=Date.now()
  if(now<nextSweep)return
  nextSweep=now+3600000
  staging.clear()
  for(const d of fs.readdirSync(root,{withFileTypes:true})){
   if(!d.isDirectory())continue
   const [id,version]=d.name.split('.')
   if(!uuid(id)||!uuid(version)||d.name!==id+'.'+version)continue
   const current=entries[id]
   if(current?.version===version&&!current.deleted)continue
   const target=location(id,version)
   const updated=fs.statSync(target).mtimeMs
   if(retired[d.name]||current?.version===version||updated<now-86400000)
    fs.rmSync(target,{recursive:true,force:true})
   else staging.set(target,updated)
  }
 }
 // Keep interrupted transfers for retry. If many clients reconnect, trim the
 // oldest partial uploads, never records referenced by the live manifest.
 function stage(dir){
  if(!staging.has(dir)&&staging.size>=64){
   const oldest=[...staging].sort((a,b)=>a[1]-b[1])[0][0]
   fs.rmSync(oldest,{recursive:true,force:true})
   staging.delete(oldest)
  }
  staging.set(dir,Date.now())
 }
 return (hub,route,input)=>{
  sweep()
  if(route==='/library/index')return {hub,entries:Object.values(entries)}
  const {id,kind,version,index,data,base,chunks,deleted}=input
  requireValue(uuid(id)&&uuid(version))
  const current=entries[id],dir=location(id,version)
  if(route==='/library/commit'){
   requireValue(kinds.has(kind)&&(base===null||uuid(base))&&typeof deleted==='boolean'&&
    Number.isInteger(chunks)&&(deleted?chunks===0:chunks>0&&chunks<=1024))
   if(current?.version===version){
    if(kind!==current.kind||deleted!==current.deleted||chunks!==current.chunks)conflict()
    return {ok:true}
   }
   if((current?.version??null)!==base||current&&current.kind!==kind||retired[id+'.'+version])conflict()
   if(deleted&&fs.existsSync(dir))conflict()
   if(!deleted){
    if(!fs.existsSync(dir))conflict()
    const names=new Set(fs.readdirSync(dir).filter(n=>/^\d+$/.test(n)))
    if(names.size!==chunks)conflict()
    for(let n=0;n<chunks;n++)if(!names.has(String(n)))conflict()
   }
   const next={...entries,[id]:{id,kind,version,chunks,deleted}}
   if(Buffer.byteLength(JSON.stringify({hub,entries:Object.values(next)}))>limit)
    throw new Failure(507,'Library index is full.')
   const old=current?{...retired,[id+'.'+current.version]:true}:retired
   atomic(file,JSON.stringify({entries:next,retired:old}))
   entries=next;retired=old
   staging.delete(dir)
   if(current&&!current.deleted){
    try{fs.rmSync(location(id,current.version),{recursive:true,force:true})}catch{} // reap on next sweep
   }
   return {ok:true}
  }
  requireValue(Number.isInteger(index)&&index>=0&&index<1024)
  const part=path.join(dir,String(index))
  if(route==='/library/read'){
   if(!current||current.deleted||current.version!==version||index>=current.chunks)conflict()
   return {data:fs.readFileSync(part,'base64')}
  }
  requireValue(typeof data==='string'&&data.length>0&&data.length<=chunkSize*4/3)
  const bytes=Buffer.from(data,'base64')
  requireValue(bytes.toString('base64')===data)
  if(retired[id+'.'+version]||current?.version===version)conflict()
  stage(dir)
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  if(fs.existsSync(part)){
   if(!fs.readFileSync(part).equals(bytes))conflict()
  }else atomic(part,bytes)
  return {ok:true}
 }
}

function createSyncHub({dir,port=8787,assetStore,workspace,now=Date.now}){
 const tunnel=Symbol('Access-verified sync'),lan=Symbol('LAN phone sync')
 const privateClient=req=>privateNet.check((req.socket.remoteAddress||'').replace(/^::ffff:/i,''))
 const root=path.join(dir,'library'),file=path.join(root,'hub.json')
 let state,access,listener,closed=false,invitation
 const digest=value=>crypto.createHash('sha256').update(value).digest('hex')
 function invite(scope='tunnel'){
  requireValue(scope==='tunnel'||scope==='lan')
  if(!listener||closed||!state?.enabled)throw Error('Enable library sync first.')
  const ticket=secret()
  invitation={hash:digest(ticket),until:now()+300000,lane:scope==='lan'?lan:tunnel}
  const pin=crypto.createHash('sha256').update(new crypto.X509Certificate(state.cert).raw).digest('base64url')
  return pin+'.'+ticket
 }
 function redeem(req,remote){
  const token=/^Bearer ([\w-]{43})$/.exec(req.headers.authorization||'')?.[1]
  if(!listener||closed||!state?.enabled||!invitation||invitation.lane!==remote||invitation.until<=now()||!token||
     invitation.hash!==digest(token))throw new Failure(401,'Invalid or expired invitation.')
  invitation=null
  const device=secret(),list=remote===lan?'lanPhones':'phones'
  persist({...state,[list]:[...(state[list]||[]),digest(device)].slice(-32)})
  return {hub:state.hub,device}
 }
 function persist(next){
  atomic(file,JSON.stringify(next))
  state=next
 }
 function stop(){
  const server=listener
  listener=undefined
  if(!server)return
  const done=new Promise(resolve=>server.close(resolve))
  server.closeAllConnections()
  return done
 }
 async function start(){
  if(listener)return
  const server=https.createServer({
   cert:state.cert,key:state.key,minVersion:'TLSv1.2',handshakeTimeout:10000,
   headersTimeout:10000,requestTimeout:45000,maxHeaderSize:8192
  },(req,res)=>serve(req,res,server))
  server.maxConnections=32
  server.setTimeout(45000)
  await new Promise((resolve,reject)=>{
   server.once('error',reject)
   server.listen(port,'0.0.0.0',()=>{
    server.off('error',reject)
    server.on('error',()=>{if(server===listener)stop()})
    listener=server
    resolve()
   })
  })
 }
 async function init(){
  fs.mkdirSync(root,{recursive:true,mode:0o700})
  state=load(file,null)
  if(!state)persist({hub:crypto.randomUUID(),enabled:false})
  if(!uuid(state.hub))throw Error()
  access=library(root)
  if(state.enabled)await start()
 }
 // Serialize local controls only. A damaged sync volume or occupied port
 // must not prevent normal generation and export from starting.
 let control=init().catch(()=>{})
 async function configure(action){
  requireValue(['enable','status','reveal','rotate','disable'].includes(action))
  if(closed||!state||!access)throw Error()
  if(action==='enable'){
   if(!state.cert||Date.parse(new crypto.X509Certificate(state.cert).validTo)<=Date.now())
    persist({...state,...await identity()})
   await start()
   if(!state.enabled){
    try{persist({...state,enabled:true})}catch(e){await stop();throw e}
   }
  }else if(action==='disable'){
   invitation=null
   persist({...state,enabled:false})
   await stop()
  }else if(action==='rotate'){
   if(!listener)throw new Failure(401,'Library sync is off.')
   invitation=null
   persist({...state,phones:[],lanPhones:[],token:secret()})
  }
  const enabled=!!listener&&state.enabled
  const result={enabled,hub:state.hub,port:listener?.address()?.port??port}
  if(enabled&&['enable','rotate','reveal'].includes(action)){
   const pin=crypto.createHash('sha256').update(new crypto.X509Certificate(state.cert).raw).digest('base64url')
   result.code=pin+'.'+state.token
  }
  return result
 }
 function authorize(req,remote){
  if(!listener||closed||!state?.enabled)throw new Failure(401,'Library sync is off.')
  if(!remote)return
  const phone=/^Bearer ([\w-]{43})$/.exec(req.headers.authorization||'')?.[1]
  if(remote===lan){
   if(privateClient(req)&&phone&&state.lanPhones?.includes(digest(phone)))return
   throw new Failure(401,'Check the LAN pairing code.')
  }
  if(remote===tunnel&&phone&&state.phones?.includes(digest(phone)))return
  const received=Buffer.from(req.headers.authorization||'')
  const wanted=Buffer.from('Bearer '+state.token)
  if((remote!==tunnel&&(remote!==listener||!privateClient(req)))||
     received.length!==wanted.length||!crypto.timingSafeEqual(received,wanted))
   throw new Failure(401,'Check the pairing code.')
 }
 const receiving=new Map()
 const workspaceMessages={
  400:'Invalid device sync request.',
  403:'Confirm the phone link, Sogni key and active Unlimited plan.',
  409:'This generation changed or is still transferring. Sync and check its status.',
  410:'This synced file is no longer available.',
  413:'The device sync request is too large.',
  422:'This generation is not eligible for Docker rendering with Unlimited only.',
  423:'Docker is busy. Wait for its current batch to finish.'
 }
 async function serve(req,res,remote){
  res.setHeader('Content-Type','application/json')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  try{
   const route=req.url,admin=!remote&&route==='/library/config'
   if(remote===lan&&!privateClient(req))throw new Failure(403,'LAN pairing requires a private address.')
   const pair=(remote===tunnel||remote===lan)&&route==='/library/pair'
   if(!pair&&!admin&&!methods.has(route))throw new Failure(404,'Unknown library route.')
   if(req.method!=='POST'||(remote&&req.headers.origin!==undefined))throw new Failure(403,'Invalid library client.')
   if(!admin&&!pair)authorize(req,remote)
   requireValue(/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||''))
   const run=route==='/library/workspace-run',inspect=route==='/library/workspace-check'
   let body,client
   if(run||inspect){
    // A shared legacy key is good for sync, never for a render handoff.
    // Only redeemed device credentials reach the privileged queue callback.
    client=digest((req.headers.authorization||'').slice(7))
    if(!(remote===lan&&state.lanPhones?.includes(client)||remote===tunnel&&state.phones?.includes(client)))
     throw new Failure(403,'Create a new one-code link to use Docker rendering.')
   }
   if(run)receiving.set(client,(receiving.get(client)||0)+1)
   try{body=await payload(req)}
   finally{
    if(run){
     const left=receiving.get(client)-1
     if(left)receiving.set(client,left)
     else receiving.delete(client)
    }
   }
   let result
   if(pair)result=redeem(req,remote)
   else if(admin){
    const task=control.then(()=>configure(body.action))
    control=task.catch(()=>{})
    result=await task
   }else{
    // Rotation or disabling during an upload also invalidates that request.
    authorize(req,remote)
    if(workspaceMethods.has(route)){
     if(!workspace)throw new Failure(404,'Workspace sync unavailable.')
     if(body.hub!==undefined&&body.hub!==state.hub)throw new Failure(409,'Device link changed. Sync again.')
     // A handoff may need to recheck its subscription. Re-authorize before
     // durable adoption if the original connection changed in the meantime.
     try{
      result=await workspace.sync(route,body,()=>authorize(req,remote),inspect&&receiving.has(client))
      result.hub=state.hub
     }catch(e){
      if(workspaceMessages[e.workspaceStatus])throw new Failure(e.workspaceStatus,workspaceMessages[e.workspaceStatus])
      throw e
     }
    }else if(assetMethods.has(route)){
     if(!assetStore)throw new Failure(404,'Assets unavailable.')
     try{
      result=await assetStore.sync(route,body,()=>authorize(req,remote))
      if(route==='/library/assets')result.hub=state.hub
     }
     catch(e){
      if(e.assetStatus===409)conflict()
      if(e.assetStatus===400)throw new Failure(400,'Invalid asset request.')
      if(e.assetStatus===410)throw new Failure(410,'Asset removed or expired.')
      throw e
     }
    }else result=access(state.hub,route,body)
   }
   res.end(JSON.stringify(result))
  }catch(error){
   if(!req.complete)req.resume()
   if(res.destroyed)return
   res.statusCode=error instanceof Failure?error.status:503
   res.end(JSON.stringify({error:error instanceof Failure?error.message:
    error.code==='EADDRINUSE'?'The library port is in use.':'Library unavailable. Check the Docker volume and port.'}))
  }
 }
 return {
  handle:(req,res)=>serve(req,res,null),
  tunnel:(req,res)=>serve(req,res,tunnel),
  localPhone:(req,res)=>serve(req,res,lan),
  invite,cancelInvite:()=>{invitation=null},
  async close(){closed=true;await control;await stop()}
 }
}
module.exports={createSyncHub}
