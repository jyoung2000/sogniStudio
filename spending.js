import {assertActive,assertIncluded} from './plan-guard.mjs'
import {setPostGuard} from './transport.js'

const $=id=>document.getElementById(id)
const storageKey='takechain.unlimitedOnly'
export function spendingProtection({mobile,catalogUI,redraw,account,flash,locked}){
 let serverLock=false,enabled=false,writing=false,models=[],available=mobile
 const field=$('unlimitedOnly'),message=$('protectionStatus')
 const headers=()=>enabled?{'x-takechain-unlimited-only':'1'}:{}
 function controls(){
  field.checked=enabled
  field.disabled=serverLock||!available||writing||locked()
  if(enabled){
   $('includedOnly').checked=true
   $('includedOnly').disabled=true
  }
 }
 function apply(value){
  enabled=value
  catalogUI.setProtection(value)
  $('protectedMode').hidden=!value
  message.textContent=(value?'On. Only verified, covered models can run. Paid models, unknown models and hosted workflows are blocked.':'Off. Premium Spark models can run after confirmation.')+
   (mobile?' Applies to this phone.':' Applies to every browser using this Docker server.')
  controls()
 }
 function status(data){
  if(mobile)return
  serverLock=data.unlimitedLocked===true
  available=typeof data.unlimitedOnly==='boolean'
  if(!available){field.disabled=true;message.textContent='Update the Docker server to enable Unlimited only.';return}
  // A previously protected tab stays fail-closed after another tab disables
  // the worker setting. Protected requests then require a matching worker.
  if(data.unlimitedOnly&&!enabled)apply(true)
  else if(enabled&&!data.unlimitedOnly)message.textContent='Protection changed on Docker. Reload before running.'
  else controls()
 }
 field.onchange=async()=>{
  const target=field.checked
  if(serverLock||!available||writing||locked()){controls();return}
  if(!target&&!confirm('Turn off Unlimited only? Premium Spark models and separately billed workflows will be available'+(mobile?' on this phone.':' to all browsers on this Docker server.'))){controls();return}
  writing=true;field.disabled=true
  try{
   if(mobile)localStorage.setItem(storageKey,JSON.stringify(target))
   else{
    const r=await fetch('/unlimited-only',{method:'POST',headers:{'x-takechain':'1','Content-Type':'application/json'},body:JSON.stringify({enabled:target}),redirect:'error'})
    const d=await r.json()
    if(!r.ok||d.unlimitedOnly!==target)throw Error()
   }
   apply(target)
  }catch{
   // If a write was interrupted, never assume spending was authorized.
   apply(true)
   message.textContent='Could not save this change. Protection stays on for this session. Check storage or reconnect and reload.'
   flash(message.textContent)
  }finally{writing=false;controls();redraw()}
 }
 function check(job){
  if(writing)throw Error('Wait for the spending setting to finish saving.')
  if(enabled)assertIncluded(job,models)
 }
 async function verify(key){
  if(!enabled)return
  let subscription,status
  try{
   const r=await fetch('https://api.sogni.ai/v1/subscriptions/status',{headers:{'api-key':key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
   status=r.status
   if(!r.ok)throw Error()
   const d=await r.json()
   if(d.status!=='success'||d.error)throw Error()
   subscription=d.data?.subscription
  }catch{throw Object.assign(Error('Could not verify Unlimited access. Check your connection and API key.'),{retryable:!status||status===429||status>=500})}
  if(key!==account().value())throw Error('Account changed. Check your key before running.')
  account().updatePlan(subscription)
  assertActive(subscription)
 }
 async function preview(key){
  check({mode:'single',media:'image',model:'qwen_image_edit_2511_fp8'})
  if(mobile)await verify(key)
 }
 setPostGuard(async(req,path)=>{
  if(writing)throw Error('Wait for the spending setting to finish saving.')
  if(!enabled)return
  if(path!=='/v1/chat/completions')throw Error('Unlimited only blocks unverified charges.')
  const data=await req.clone().json()
  if(data.billing_mode!=='subscription'||data.sogni_tools!==false||data.sogni_tool_execution===true||data.tools?.length)throw Error('Unlimited only requires subscription billing without paid tools.')
  check({mode:'single',model:data.model,media:'text'})
  if(mobile)await verify(req.headers.get('api-key'))
  else req.headers.set('x-takechain-unlimited-only','1')
 })
 if(mobile){
  let value=true
  try{const saved=localStorage.getItem(storageKey);value=saved!==null&&saved!=='false'}catch{}
  apply(value)
 }else apply(false)
 return {enabled:()=>enabled,writing:()=>writing,headers,controls,status,check,verify,preview,
  load(list){models=list}}
}
