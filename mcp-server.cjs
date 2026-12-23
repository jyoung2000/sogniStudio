const {allowedRead}=require('./hosted-mcp.mjs')
exports.sendRead=async function(key,rpc,session,version,signal){
 if(!key||!allowedRead(rpc)||session&&!/^[!-~]{1,512}$/.test(session)||
   !['2025-03-26','2025-06-18','2025-11-25'].includes(version))throw Error('Invalid MCP read.')
 try{
  const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream',
   Authorization:'Bearer '+key,'User-Agent':'Takechain/0.37','MCP-Protocol-Version':version}
  if(session)headers['MCP-Session-Id']=session
  const response=await fetch('https://mcp.sogni.ai/mcp',{method:'POST',headers,body:JSON.stringify(rpc),
   cache:'no-store',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)})
  return response
 }catch{throw Error('Could not reach hosted MCP.')}
}
exports.hostedRead=async function(req,res,key,rpc){
 const response=await exports.sendRead(key,rpc,req.headers['mcp-session-id'],req.headers['mcp-protocol-version'])
 try{
  if(!response.ok){res.writeHead(response.status);return res.end()}
  const next=response.headers.get('mcp-session-id')
  if(next&&/^[!-~]{1,512}$/.test(next))res.setHeader('MCP-Session-Id',next)
  const data=await response.text()
  if(data.length>2*1024*1024)throw Error()
  res.writeHead(response.status,{'Content-Type':'text/plain'})
  res.end(data)
 }catch{throw Error('Could not reach hosted MCP.')}
}
