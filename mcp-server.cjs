const {allowedRead}=require('./hosted-mcp.mjs')
exports.hostedRead=async function(req,res,key,rpc){
 const session=req.headers['mcp-session-id'],version=req.headers['mcp-protocol-version']
 if(!key||!allowedRead(rpc)||session&&!/^[!-~]{1,512}$/.test(session)||
   !['2025-03-26','2025-06-18','2025-11-25'].includes(version))throw Error('Invalid MCP read.')
 try{
  const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream',
   Authorization:'Bearer '+key,'User-Agent':'Takechain/0.34','MCP-Protocol-Version':version}
  if(session)headers['MCP-Session-Id']=session
  const response=await fetch('https://mcp.sogni.ai/mcp',{method:'POST',headers,body:JSON.stringify(rpc),
   cache:'no-store',redirect:'error',signal:AbortSignal.timeout(30000)})
  if(!response.ok){res.writeHead(response.status);return res.end()}
  const next=response.headers.get('mcp-session-id')
  if(next&&/^[!-~]{1,512}$/.test(next))res.setHeader('MCP-Session-Id',next)
  const data=await response.text()
  if(data.length>2*1024*1024)throw Error()
  res.writeHead(response.status,{'Content-Type':'text/plain'})
  res.end(data)
 }catch{throw Error('Could not reach hosted MCP.')}
}
