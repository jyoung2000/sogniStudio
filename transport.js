// Only Sogni REST calls use this adapter. Signed media URLs use normal browser fetch.
const network=window.fetch.bind(window)
const pending=new Map()
let report
export function observeRequests(fn){report=fn}
let postGuard
export function setPostGuard(fn){postGuard=fn}
window.tcResponse=(id,code,data,session)=>{
 const job=pending.get(id)
 if(!job)return
 job.cleanup()
 if(!code){job.reject(Error(job.ltx?'LTX connection failed':'Sogni API connection failed'));return}
 job.resolve(new Response(code===204?null:Uint8Array.from(atob(data),c=>c.charCodeAt(0)),{status:code,headers:{'content-type':'application/json',...(session?{'MCP-Session-Id':session}:{})}}))
}
window.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:input,location.href)
 // SDK model tiers and recovery use HTTPS on the socket host. Android
 // needs the same native transport as the account API for these GETs.
 const modelRead=window.Takechain&&url.origin==='https://socket.sogni.ai'&&
  /^\/api\/v[12]\/(?:models\/(?:list|tiers)|artist\/projects\/sync|size-presets\/network\/[\w-]+\/model\/[\w.-]+|status\/network\/[\w-]+\/models)$/.test(url.pathname)
 if(url.origin!=='https://api.sogni.ai'&&!modelRead)return network(input,init)
 const event=url.pathname.endsWith('/chat/completions')?'chat':url.pathname.includes('/workflows')?'workflow':
  url.pathname.includes('/account/')||url.pathname.includes('/subscriptions/')?'account':url.pathname.includes('model')?'models':'history'
 const start=Date.now()
 try{
  const response=await forward(input,init,url,modelRead)
  report?.(event,response.status,Date.now()-start)
  return response
 }catch(e){report?.('network_error',0,Date.now()-start);throw e}
}
async function forward(input,init,url,modelRead){
 const req=new Request(input,init)
 if(modelRead&&req.method!=='GET')throw Error('Expected read-only model lookup')
 if(req.method==='POST'&&postGuard)await postGuard(req,url.pathname)
 if(!window.Takechain)return network('/sogni'+url.pathname+url.search,{method:req.method,headers:{...Object.fromEntries(req.headers),'x-takechain':'1'},body:['GET','HEAD'].includes(req.method)?undefined:await req.arrayBuffer(),redirect:'error',signal:req.signal})
 const body=await req.text(),id=crypto.randomUUID()
 return new Promise((resolve,reject)=>{
  // Android may complete an older lookup after the user has changed keys.
  function cleanup(){
   pending.delete(id)
   req.signal.removeEventListener('abort',abort)
  }
  function abort(){
   cleanup()
   reject(new DOMException('Request canceled','AbortError'))
  }
  if(req.signal.aborted)return abort()
  pending.set(id,{resolve,reject,cleanup})
  req.signal.addEventListener('abort',abort,{once:true})
  try{
   const args=[id,url.href,req.method,req.headers.get('api-key')||'',req.headers.get('content-type')||'application/json',body]
   // Keep the queue's stable start key across the WebView boundary. If this
   // call times out a retry must find the first run, not create another one.
   const token=req.headers.get('idempotency-key')
   if(token&&req.method==='POST'&&url.pathname.startsWith('/v1/creative-agent/workflows')){
    if(!Takechain.restWithIdempotency)throw Error('Update Takechain to run cloud workflows safely.')
    Takechain.restWithIdempotency(...args,token)
   }else Takechain.rest(...args)
  }
  catch(e){cleanup();reject(e)}
 })
}

// Never persist or forward a session ID to any other host.
export async function hostedRead(key,rpc,session,version){
 const body=JSON.stringify(rpc)
 const signal=AbortSignal.timeout(35000)
 if(!window.Takechain){
  const headers={'x-takechain':'1','api-key':key,'Content-Type':'application/json','MCP-Protocol-Version':version}
  if(session)headers['MCP-Session-Id']=session
  return network('/mcp-read',{method:'POST',headers,body,cache:'no-store',redirect:'error',signal})
 }
 if(!Takechain.hostedRead)throw Error('Update the Android app to use hosted MCP.')
 return new Promise((resolve,reject)=>{
  const id=crypto.randomUUID()
  const cleanup=()=>{pending.delete(id);signal.removeEventListener('abort',timeout)}
  const timeout=()=>{cleanup();reject(Error('Hosted MCP timed out.'))}
  pending.set(id,{resolve,reject,cleanup})
  signal.addEventListener('abort',timeout,{once:true})
  try{Takechain.hostedRead(id,key,body,session,version)}catch(e){cleanup();reject(e)}
 })
}

// Kept separate from Sogni transport, request metrics and saved credentials.
export async function shotRequest({key,id='',body='',token='',signal}){
 signal.throwIfAborted()
 if(!window.Takechain){
  const headers={'x-takechain':'1','x-ltx-key':key,'Content-Type':'application/json'}
  if(id)headers['x-ltx-job']=id
  else headers['Idempotency-Key']=token
  return network('/ltx-shot',{method:'POST',headers,body:body||'{}',cache:'no-store',redirect:'error',signal})
 }
 if(!Takechain.shotEdit)throw Error('Shot Edit needs Takechain 0.40 or later.')
 return new Promise((resolve,reject)=>{
  const ref=crypto.randomUUID()
  const timer=setTimeout(abort,130000)
  function cleanup(){pending.delete(ref);signal.removeEventListener('abort',abort);clearTimeout(timer)}
  function abort(){cleanup();reject(Error('LTX request interrupted.'))}
  pending.set(ref,{resolve,reject,cleanup,ltx:true})
  signal.addEventListener('abort',abort,{once:true})
  try{Takechain.shotEdit(ref,id,key,token,body)}catch(e){cleanup();reject(e)}
 })
}
