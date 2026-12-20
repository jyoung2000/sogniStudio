// Only Sogni REST calls use this adapter. Signed media URLs use normal browser fetch.
const network=window.fetch.bind(window)
const pending=new Map()
window.tcResponse=(id,code,data)=>{
 const job=pending.get(id)
 if(!job)return
 pending.delete(id)
 if(!code){job.reject(Error('Sogni API connection failed'));return}
 job.resolve(new Response(code===204?null:Uint8Array.from(atob(data),c=>c.charCodeAt(0)),{status:code,headers:{'content-type':'application/json'}}))
}
window.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:input,location.href)
 if(url.origin!=='https://api.sogni.ai')return network(input,init)
 const req=new Request(input,init)
 if(!window.Takechain)return network('/sogni'+url.pathname+url.search,{method:req.method,headers:{...Object.fromEntries(req.headers),'x-takechain':'1'},body:['GET','HEAD'].includes(req.method)?undefined:await req.arrayBuffer(),redirect:'error',signal:req.signal})
 const body=await req.text(),id=crypto.randomUUID()
 return new Promise((resolve,reject)=>{
  pending.set(id,{resolve,reject})
  Takechain.rest(id,url.href,req.method,req.headers.get('api-key')||'',req.headers.get('content-type')||'application/json',body)
 })
}
