// Only the Unraid profile turns on these listeners. Never infer a trusted
// host, scheme or identity from forwarding headers.
const fs=require('node:fs')
const http=require('node:http')
const https=require('node:https')
const net=require('node:net')
const {randomBytes,timingSafeEqual}=require('node:crypto')
const {jwtVerify,createRemoteJWKSet}=require('jose')
const derive=require('node:util').promisify(require('node:crypto').scrypt)
const secret=()=>randomBytes(32).toString('base64url')
const sessionLife=8*3600000
function settings(input){
 const hostname=String(input.hostname||'').trim().toLowerCase()
 const team=String(input.team||'').trim().toLowerCase()
 const audience=String(input.audience||'').trim()
 if(!hostname&&!team&&!audience)return null
 const label=/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
 if(!label.test(team)||hostname.length>253||!hostname.includes('.')||net.isIP(hostname)||
    !hostname.split('.').every(x=>label.test(x))||!/^([a-f0-9]{64})$/.test(audience))
  throw Error('Expected a public hostname, Access team slug and 64-character application AUD.')
 return {hostname,team,audience}
}
function verifier(config,keys){
 const issuer='https://'+config.team+'.cloudflareaccess.com'
 const jwks=keys||createRemoteJWKSet(new URL(issuer+'/cdn-cgi/access/certs'),{timeoutDuration:5000})
 return async token=>{
  if(!token||token.length>16384)throw Error('Access required')
  const {payload}=await jwtVerify(token,jwks,{issuer,audience:config.audience,algorithms:['RS256'],requiredClaims:['exp','iat']})
  if(payload.type!=='app')throw Error('Expected an Access application token')
  return payload
 }
}
const page=`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8"><title>Sign in · Takechain</title>
<style>body{font:16px system-ui;color:#142b4b;background:#f2f6fb;padding:6vw}form{max-width:360px;margin:12vh auto;background:white;padding:28px;border-radius:22px}input,button{display:block;width:100%;box-sizing:border-box;margin-top:12px;padding:14px;border-radius:12px;border:1px solid #b4c6d8;font:inherit}button{background:#164cc9;color:white}h1{font-size:24px}</style>
<form method="post" action="/access/login"><h1>Takechain Studio</h1><label>Username<input name="username" required autocomplete="username" autocapitalize="none" maxlength="48"></label><label>Password<input name="password" type="password" required autocomplete="current-password" maxlength="128"></label><button>Sign in</button></form>`
function createAccess({dir,lan,readJSON,app,mcp,keys,sync,local=false}){
 if(!local&&(net.isIP(lan)!==4||!(/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lan))))throw Error('Expected a private IPv4 address')
 const cookie=local?'takechain-local':'__Host-takechain'
 const attributes=(local?'':'; Secure')+'; HttpOnly; SameSite=Strict; Path=/; Max-Age='
 const login=dir+'/login.json'
 const attempts=[]
 if(!fs.existsSync(login))console.warn('Studio locked. Set credentials using /credentials.cjs before signing in.')
 const file=dir+'/cloudflare.json'
 let conf=fs.existsSync(file)?settings(JSON.parse(fs.readFileSync(file))):null
 let verify=conf&&verifier(conf,keys)
 const sessions=new Map()
 function logout(id){
  sessions.delete(id)
  mcp?.revoke(id)
 }
 function redirect(req,res){
  if(!['GET','HEAD'].includes(req.method)||req.headers.host!==lan+':18080'){res.writeHead(403);return res.end()}
  res.writeHead(302,{'Location':'https://'+lan+':18443/','Cache-Control':'no-store'})
  res.end()
 }
 function listener(cloud){return async(req,res)=>{
  const send=(code,data)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(data))}
  const deny=()=>send(403,{error:'Access denied'})
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Referrer-Policy','same-origin')
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
  try{
   if(local&&!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host))return deny()
   const host=local?req.headers.host:cloud?conf?.hostname:lan+':18443'
   if(!host||req.headers.host!==host)return deny()
   const origin=(local?'http://':'https://')+host
   if(req.headers.origin!==undefined&&req.headers.origin!==origin)return deny()
   const route=req.url
   let subject=''
   if(cloud){
    const current=verify
    const identity=await current(req.headers['cf-access-jwt-assertion'])
    if(current!==verify)return deny()
    // A machine client must separately authenticate to its limited API.
    if(sync&&route.startsWith('/library/')&&!req.headers.origin&&req.headers.authorization)
     return await sync(req,res)
    if(route!=='/mcp'&&(!identity.email||!identity.sub))return deny()
    subject=identity.sub||''
   }
   if(!local&&route==='/mcp')return await mcp.handle(req,res,readJSON)
   if(req.method!=='GET'&&req.headers.origin!==origin)return deny()
   if(route==='/access/login'&&req.method==='POST'){
    if(!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type']||''))return deny()
    while(attempts.length&&attempts[0]<Date.now()-60000)attempts.shift()
    if(attempts.length>=8){res.setHeader('Retry-After','60');return send(429,{error:'Too many sign-in attempts. Try again in a minute.'})}
    attempts.push(Date.now())
    let text=''
    for await(const chunk of req){text+=chunk;if(text.length>2048)return deny()}
    const form=new URLSearchParams(text),raw=fs.readFileSync(login,'utf8')
    const {username,salt,hash}=JSON.parse(raw)
    const value=await derive(form.get('password')||'',salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024})
    if(!timingSafeEqual(value,Buffer.from(hash,'hex'))||form.get('username')!==username||fs.readFileSync(login,'utf8')!==raw){
     res.writeHead(401,{'Content-Type':'text/html; charset=utf-8'})
     return res.end(page.replace('<label>Username','<p role="alert">Incorrect username or password.</p><label>Username'))
    }
    const id=secret()
    for(const [k,v] of sessions)if(v.until<=Date.now())logout(k)
    if(sessions.size>=32)logout(sessions.keys().next().value)
    sessions.set(id,{host,subject,raw,until:Date.now()+sessionLife})
    res.writeHead(303,{Location:'/','Set-Cookie':cookie+'='+id+attributes+'28800'})
    return res.end()
   }
   const id=(req.headers.cookie||'').split(/;\s*/).find(v=>v.startsWith(cookie+'='))?.slice(cookie.length+1)
   const s=sessions.get(id)
   if(s&&s.raw!==fs.readFileSync(login,'utf8')){logout(id);return deny()}
   if(!s||s.until<=Date.now()||s.host!==host||s.subject!==subject){
    if(s&&s.until<=Date.now())logout(id)
    if(route==='/'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(page)}
    return deny()
   }
   if(route.startsWith('/access/')){
    if(req.headers['x-takechain']!=='1')return deny()
    const info=()=>({local:!cloud&&!local,standalone:local,host:conf?.hostname,...(!cloud?{config:conf}:{}),...mcp?.info()})
    if(req.method==='GET'&&route==='/access/status')return send(200,info())
    if(req.method!=='POST')return deny()
    if(route==='/access/logout'){
     logout(id)
     res.setHeader('Set-Cookie',cookie+'='+attributes+'0')
     return send(200,{})
    }
    if(local)return deny()
    if(route==='/access/revoke'){mcp.revoke();return send(200,info())}
    if(cloud)return deny()
    const input=await readJSON(req,1024)
    if(route==='/access/cloudflare'){
     const next=settings(input)
     fs.writeFileSync(file+'.tmp',JSON.stringify(next||{}),{mode:0o600})
     fs.renameSync(file+'.tmp',file)
     conf=next;verify=next&&verifier(next,keys)
     for(const [k,v] of sessions)if(v.host!==host)logout(k)
     mcp.revoke()
     return send(200,info())
    }
    if(route==='/access/grant'&&typeof input.live==='boolean'){
     const token=mcp.issue(id,input.live,req.headers['api-key'])
     return send(200,{...info(),token})
    }
    return deny()
   }
   return await app(req,res,true)
  }catch{if(!res.headersSent)return deny();res.destroy()}
 }}
 return {redirect,lan:listener(false),cloud:listener(true)}
}
function start(opts){
 const handlers=createAccess(opts)
 const key=fs.readFileSync(opts.dir+'/lan.key'),cert=fs.readFileSync(opts.dir+'/lan.crt')
 https.createServer({key,cert,minVersion:'TLSv1.2'},handlers.lan).listen(8443,'0.0.0.0')
 http.createServer(handlers.redirect).listen(8082,'0.0.0.0')
 http.createServer(handlers.cloud).listen(8081,'0.0.0.0')
}
module.exports={createAccess,settings,verifier,start}
