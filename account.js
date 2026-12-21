import {keyStore} from './local-data.js'
// Read-only Sogni account endpoints. See https://docs.sogni.ai/api-reference/account-and-usage/
// transport.js forwards the key through the local Android or Docker bridge.
const $=id=>document.getElementById(id)
const missing='Unavailable'
const readable=text=>typeof text==='string'?text.replace(/[_-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase()):''

// Decimal strings are already in human units. Don't round them through Number.
export function sparkAmount(raw){
 if(typeof raw!=='string'||! /^-?\d+(?:\.\d+)?$/.test(raw))return missing
 const [integer,decimal='']=raw.split('.')
 const fraction=decimal.replace(/0+$/,'')
 return integer.replace(/\B(?=(\d{3})+(?!\d))/g,',')+(fraction?'.'+fraction:'')
}

export function describePlan(sub){
 if(typeof sub?.active!=='boolean')return [missing,'']
 if(!sub.active&&sub.status==='none')return ['No subscription','']
 const title=readable(sub.tier)||(sub.active?'Active subscription':'No active subscription')
 const status=({trialing:'Trial',grace_period:'Payment retry',past_due:'Past due',cancel_at_period_end:'Ends this period'})[sub.status]||readable(sub.status)
 const parts=[sub.active?'Active':'Inactive']
 if(status&&!parts.includes(status))parts.push(status)
 if(sub.term)parts.push(readable(sub.term))
 const end=new Date(sub.currentPeriodEnd)
 if(sub.active&&sub.currentPeriodEnd&&Number.isFinite(end.getTime())){
  const label=sub.cancelAtPeriodEnd||sub.status==='cancel_at_period_end'?'Ends':'Period ends'
  parts.push(label+' '+end.toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}))
 }
 return [title,parts.join(' · ')]
}

async function read(path,key,signal){
 const response=await fetch('https://api.sogni.ai/'+path,{
  method:'GET',headers:{'api-key':key},signal,cache:'no-store',redirect:'error'
 })
 if(!response.ok)throw Object.assign(Error('Account lookup failed'),{status:response.status})
 const payload=await response.json()
 if(payload.status!=='success'||!payload.data||payload.error)throw Error('No account data')
 return payload.data
}

export function setupAccount(onChange,{stopBackup,onStored,onPlan=()=>{}}){
 const field=$('key'),test=$('testKey'),badge=$('account'),panel=$('keyPanel')
 const save=$('saveKey'),clear=$('clearKey'),notice=$('saveStatus')
 let storage
 try{storage=keyStore()}catch{}
 let flight=null,restored='',saved=false,writing=false,loading=true,dirty=false
 let refreshDue=false,verified=false
 const value=()=>restored||field.value.trim()
 $('keyPrivacy').textContent=storage?
  (window.Takechain?'Save with Android Keystore on this phone.':'Save encrypted in this browser profile.')+
  ' Anyone using this unlocked '+(window.Takechain?'app':'profile')+' can use the key.':
  'Secure storage unavailable. You can use a key for this session.'
 function controls(){
  const pending=!!flight
  field.readOnly=writing
  field.placeholder=restored?'Saved key •••••••• · Type to replace':'Enter your developer key'
  test.disabled=!value()||pending||writing
  clear.disabled=field.disabled||writing||loading||(!field.value&&!saved)
  clear.textContent=saved?'Forget key':'Clear key'
  save.hidden=!storage
  save.disabled=field.disabled||loading||writing||pending||!field.value.trim()
  save.textContent=writing?'Updating…':restored?'Key saved':saved?'Replace key':'Save key'
  panel.setAttribute('aria-busy',String(pending||writing))
 }
 function state(token,message){
  panel.dataset.state=token
  badge.classList.toggle('ready',token==='verified')
  badge.textContent=({verified:'Verified',invalid:'Check key',pending:'Testing…',error:'Retry',draft:'Untested'})[token]||'API key'
  $('keyStatus').textContent=message
  test.textContent=token==='pending'?'Testing…':token==='verified'?'Refresh account':'Test API key'
  controls()
 }
 function blank(){
  onPlan(null)
  for(const id of ['accountName','planName','sparkBalance','premiumSpark'])$(id).textContent='—'
  $('planStatus').textContent=$('accountTime').textContent=''
 }
 function reset(){
  flight?.abort()
  flight=null
  refreshDue=verified=false
  blank()
  const entered=!!value()
  state(entered?'draft':'empty',entered?'Test or save this key to check your account.':'Enter a key to check your Sogni account.')
 }
 field.oninput=()=>{
  dirty=true
  restored=''
  notice.textContent=saved?'Your previous key is still saved until you replace or forget it.':''
  reset()
  onChange()
 }
 async function forget(){
  if(loading||writing)return false
  field.value=''
  field.oninput()
  writing=true
  controls()
  try{
   if(saved)await stopBackup()
   if(saved&&!await storage.forget())throw Error()
   notice.textContent=saved?'Saved key removed.':''
   saved=false
   return true
  }catch{
   notice.textContent='Could not remove the saved key. Retry before leaving this device.'
   return false
  }finally{writing=false;controls();onStored()}
 }
 clear.onclick=async()=>{await forget();field.focus()}
 field.onkeydown=event=>{
  if(event.key==='Enter'){event.preventDefault();test.click()}
 }
 function showBalance(data){
  $('sparkBalance').textContent=sparkAmount(data?.spark?.net)
  $('premiumSpark').textContent=sparkAmount(data?.spark?.premiumCredit)
  $('accountTime').textContent='Checked '+new Date().toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})
 }
 // A render can finish while a previous account check is still pending.
 // Re-read after it settles, without ever blocking a generation or export.
 function generation(k){
  if(!k||k!==value())return
  if(flight){refreshDue=true;return}
  void check(verified)
 }
 async function check(balanceOnly=false){
  const key=value()
  if(!key||flight)return false
  if(/[^\x21-\x7e]/.test(key)||key.length>4096){
   state('invalid','Check for spaces or invalid characters in the key.')
   return false
  }
  flight=new AbortController()
  const current=flight,signal=current.signal
  const isCurrent=()=>current===flight&&value()===key
  const timer=setTimeout(()=>current.abort(),22000)
  if(balanceOnly){
   $('accountTime').textContent='Updating balance…'
   controls()
  }else{
   verified=false
   blank()
   state('pending','Checking your key with Sogni…')
  }
  try{
   if(balanceOnly){
    const data=await read('v4/account/balance',key,signal)
    if(!isCurrent())return false
    showBalance(data)
    if($('sparkBalance').textContent===missing)throw Error()
    state('verified','Spark balance updated.')
    return true
   }
   const account=await read('v2/account/me',key,signal)
   if(!isCurrent())return false
   const name=typeof account.username==='string'?account.username.trim():''
   if(!name&&!account.walletAddress)throw Error('No account identity')
   $('accountName').textContent=name||missing
   $('keyStatus').textContent='Key verified. Loading plan and Spark…'
   const [plan,balance]=await Promise.allSettled([
    read('v1/subscriptions/status',key,signal),
    read('v4/account/balance',key,signal)
   ])
   if(!isCurrent())return false
   const title=updatePlan(plan.value?.subscription)
   showBalance(balance.value)
   const partial=[name||missing,title,$('sparkBalance').textContent,$('premiumSpark').textContent].includes(missing)
   verified=true
   state('verified',partial?'Key verified. Some details are unavailable. Try refreshing.':'API key verified.')
   return true
  }catch(error){
   if(!isCurrent())return false
   if(balanceOnly&&error.status!==401){
    $('accountTime').textContent='Update failed'
    state('verified','Balance may be out of date. Refresh your account to retry.')
    return false
   }
   verified=false
   blank()
   const message={
    401:'Sogni rejected this key. Check it or use a new one.',
    403:'Sogni denied access. Check your account and key permissions.',
    429:'Too many requests. Wait a moment before testing again.'
   }[error.status]
   state(error.status===401?'invalid':'error',message||(signal.aborted?'Request timed out. Try again.':'Could not verify your key. Check your connection and try again.'))
   return false
  }finally{
   clearTimeout(timer)
   if(flight===current){
    flight=null
    controls()
    if(refreshDue){refreshDue=false;generation(key)}
   }
  }
 }
 test.onclick=()=>check()
 save.onclick=async()=>{
  const key=value()
  if(!storage||!key||writing||loading||restored||flight)return
  if(!verified&&!await check())return
  if(value()!==key||!verified)return
  writing=true
  controls()
  try{
   if(saved)await stopBackup()
   if(!await storage.save(key))throw Error()
   saved=true
   restored=key
   field.value=''
   notice.textContent='Saved. Your account will reconnect automatically.'
  }catch{
   notice.textContent='Could not save this key. It is available for this session only.'
  }finally{writing=false;controls();onStored()}
 }
 reset()
 async function restore(){
  try{
   if(!storage)return
   const key=await storage.load()
   if(key==='')return
   if(typeof key!=='string'||!/^[!-~]{1,4096}$/.test(key))throw Error()
   saved=true
   if(dirty){notice.textContent='A previous key is still saved.';return}
   restored=key
   notice.textContent='Using your saved key.'
   onChange()
   void check()
  }catch{
   saved=true
   notice.textContent='Could not unlock saved credentials. Forget the key or enter it again.'
  }finally{loading=false;controls()}
 }
 function updatePlan(subscription){
  onPlan(subscription)
  const [title,detail]=describePlan(subscription)
  $('planName').textContent=title
  $('planStatus').textContent=detail
  return title
 }
 return {value,ready:restore(),forget,generation,controls,updatePlan,savedKey:()=>writing?'':restored}
}
