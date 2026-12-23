// Read-only MCP client. Rendering stays on the SDK queue so the same
// subscription locks, local history, progress tracking and download path apply.
export const writer='deepseek-v4-flash-vision-exp-dspark-1m'
export const h3='minimax-h3-fastvideo-int8_t2v_turbo'
export const protocol='2025-06-18'
export function allowedRead(rpc){
 if(rpc?.jsonrpc!=='2.0'||Array.isArray(rpc))return false
 return ['initialize','notifications/initialized','tools/list'].includes(rpc.method)||
  rpc.method==='tools/call'&&['get_balance','quote'].includes(rpc.params?.name)
}
function decode(body,id){
 const raw=body.trim()
 const messages=raw.startsWith('{')?[raw]:raw.split(/\r?\n\r?\n/).map(event=>
  event.split(/\r?\n/).filter(s=>s.startsWith('data:')).map(s=>s.slice(5).trim()).join('\n'))
 for(const s of messages){
  if(!s)continue
  let row
  try{row=JSON.parse(s)}catch{continue}
  if(row?.jsonrpc==='2.0'&&row.id===id&&!row.error&&row.result&&!row.result.isError)return row.result
 }
 throw Error('Hosted MCP rejected the request or returned an unreadable reply.')
}
export function requireCovered(data){
 const q=data?.quote??data
 if(q?.available!==true||q.covered_by_subscription!==true||
   data?.available===false||data?.covered_by_subscription===false||
   [data,q].some(v=>v?.requires_approval||v?.approval||[v?.billing_mode,v?.billingMode].some(mode=>mode!=null&&mode!=='subscription')||
    v?.premium===true||v?.model&&v.model!==h3||v?.model_id&&v.model_id!==h3))
  throw Error('No confirmed Unlimited quote for FastH3. No video submitted.')
}
export async function openHosted(send){
 let session='',version=protocol,serial=0
 async function call(method,params={},notify=false){
  const id=notify?undefined:++serial
  const rpc={jsonrpc:'2.0',id,method,params}
  if(!allowedRead(rpc))throw Error('Unsupported MCP operation.')
  const response=await send(rpc,session,version)
  if(!response.ok)throw Error(response.status===401||response.status===403?
   'Hosted MCP rejected the saved key. Check permissions and IP restrictions.':
   'Hosted MCP unavailable ('+response.status+').')
  const next=response.headers.get('mcp-session-id')
  if(next){
   if(!/^[!-~]{1,512}$/.test(next)||session&&next!==session)throw Error('Invalid MCP session.')
   session=next
  }
  if(!notify)return decode(await response.text(),id)
 }
 const init=await call('initialize',{protocolVersion:protocol,clientInfo:{name:'Takechain',version:'0.36'},capabilities:{}})
 if(!['2025-03-26','2025-06-18','2025-11-25'].includes(init.protocolVersion))throw Error('Unsupported hosted MCP protocol.')
 version=init.protocolVersion
 await call('notifications/initialized',{},true)
 const {tools}=await call('tools/list')
 const tool=name=>tools?.find(t=>t.name===name)
 if(!tool('get_balance')||!tool('quote')||!tool('generate_video'))throw Error('Hosted MCP is missing required tools.')
 const read=async(name,args)=>{
  const r=await call('tools/call',{name,arguments:args})
  const d=r.structuredContent?.data
  if(!d||typeof d!=='object'||d.error)throw Error('Hosted MCP did not confirm '+name+'.')
  return d
 }
 const balance=await read('get_balance',{})
 if(balance.subscription?.active===false)throw Error('Hosted MCP reports no active plan.')
 return async p=>{
  if(p.modelId!==h3||p.billingMode!=='subscription'||p.tokenType!=='spark'||p.network!=='fast'||
     p.width!==1344||p.height!==768||p.frames!==192||p.numberOfMedia!==1||!p.positivePrompt)
   throw Error('Unexpected test settings. No video submitted.')
  const spec=tool('quote').inputSchema?.properties||{}
  const field=Object.hasOwn(spec,'tool_name')?'tool_name':'tool'
  const args={request_id:crypto.randomUUID(),model:h3,mode:'t2v',prompt:p.positivePrompt,duration:8,
   billing_mode:'subscription',token_type:'spark',safe_content_filter:p.disableNSFWFilter!==true,parameters:{aspectRatio:'16:9'}}
  const quote=await read('quote',{[field]:'generate_video',arguments:args})
  requireCovered(quote)
 }
}
