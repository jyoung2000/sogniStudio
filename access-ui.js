// Only the authenticated LAN owner can change the tunnel or mint a grant.
export async function accessControls(account){
 if(window.Takechain)return
 const $=id=>document.getElementById(id)
 let until=0,inflight=false
 async function request(op,body,key){
  const r=await fetch('/access/'+op,{method:body?'POST':'GET',headers:{'x-takechain':'1','Content-Type':'application/json',...(key?{'api-key':key}:{})},
    redirect:'error',body:body?JSON.stringify(body):undefined})
  if(!r.ok)throw Error()
  return r.json()
 }
 function hideToken(){
  $('grantCode').value=''
  $('grantBox').hidden=true
 }
 function paint(s){
  $('accessPanel').hidden=false
  $('accessLocal').hidden=!s.local
  $('remoteAddress').hidden=!!s.standalone
  $('remoteAddress').textContent=(s.host?'https://'+s.host:location.origin)+'/mcp'
  $('remoteState').textContent=s.standalone?'Signed in on localhost':s.active?('Access until '+new Date(s.until).toLocaleTimeString()+' · '+(s.live?s.phase:'Diagnostics only')):'Remote testing off'
  $('stopRemote').hidden=!s.active
  if(!s.active||until!==s.until)hideToken()
  until=s.until||0
  if(s.token){
   $('grantCode').value=s.token
   $('grantBox').hidden=false
  }
 }
 const notice=$('accessNote')
 async function action(op,body,key){
  if(inflight)return
  inflight=true;notice.textContent=''
  try{
   const s=await request(op,body,key)
   if(op==='logout'){location.replace('/');return}
   paint(s)
   if(op==='cloudflare')notice.textContent=s.host?'Access verification enabled. Configure the matching tunnel route.':'Tunnel access disabled.'
  }catch{
   notice.textContent=op==='cloudflare'?'Check the hostname, team slug and application AUD.':'Action unavailable. Check the worker and reload to sign in again.'
  }finally{inflight=false}
 }
 try{
  const s=await request('status')
  paint(s)
  for(const field of ['hostname','team','audience'])$('cf_'+field).value=s.config?.[field]||''
 }catch{return}
 $('cfSave').onclick=()=>action('cloudflare',Object.fromEntries(['hostname','team','audience'].map(k=>[k,$('cf_'+k).value.trim()])))
 $('cfOff').onclick=async()=>{
  if(!confirm('Disable tunnel access and revoke all test grants?'))return
  await action('cloudflare',{})
  for(const k of ['hostname','team','audience'])$('cf_'+k).value=''
 }
 $('newGrant').onclick=()=>{
  const live=$('permitH3').checked
  const key=live?account.savedKey():null
  if(live&&(!key||key!==account.value())){notice.textContent='Save and verify a Sogni key on this browser first.';return}
  if(live&&!confirm('Allow one remote test in the next 15 minutes? Two DeepSeek Vision writing passes and one 8-second FastH3 clip use Unlimited capacity. Your key will be held in worker memory.'))return
  $('permitH3').checked=false
  action('grant',{live},key)
 }
 $('stopRemote').onclick=()=>action('revoke',{})
 $('logOutStudio').onclick=()=>action('logout',{})
 $('copyGrant').onclick=async()=>{
  try{await navigator.clipboard.writeText($('grantCode').value);notice.textContent='Copied. Store this token privately.'}
  catch{$('grantCode').select();notice.textContent='Copy the selected token.'}
 }
 $('closeKey').addEventListener('click',hideToken)
 $('clearKey').addEventListener('click',()=>{if(until)void action('revoke',{})})
 setInterval(()=>{
  if(until&&until<=Date.now())hideToken()
  if(!$('accessPanel').closest('[hidden]')&&!document.hidden&&!inflight)void request('status').then(s=>{if(!inflight)paint(s)}).catch(hideToken)
 },10000)
}
