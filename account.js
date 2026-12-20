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

export function setupAccount(onChange){
 const field=$('key'),test=$('testKey'),badge=$('account'),panel=$('keyPanel')
 let flight=null
 function state(token,message){
  panel.dataset.state=token
  badge.classList.toggle('ready',token==='verified')
  badge.textContent=({verified:'Verified',invalid:'Check key',pending:'Testing…',error:'Retry',draft:'Untested'})[token]||'API key'
  $('keyStatus').textContent=message
  test.textContent=token==='pending'?'Testing…':token==='verified'?'Refresh account':'Test API key'
  test.disabled=!field.value.trim()||token==='pending'
  $('clearKey').disabled=!field.value
  panel.setAttribute('aria-busy',String(token==='pending'))
 }
 function blank(value='—'){
  for(const id of ['accountName','planName','sparkBalance','premiumSpark'])$(id).textContent=value
  $('planStatus').textContent=$('accountTime').textContent=''
 }
 function reset(){
  flight?.abort()
  flight=null
  blank()
  const entered=!!field.value.trim()
  state(entered?'draft':'empty',entered?'Key entered. Test it to load your account.':'Enter a key to check your Sogni account.')
 }
 field.oninput=()=>{reset();onChange()}
 $('clearKey').onclick=()=>{
  field.value=''
  field.oninput()
  field.focus()
 }
 field.onkeydown=event=>{
  if(event.key==='Enter'){event.preventDefault();test.click()}
 }
 test.onclick=async()=>{
  const key=field.value.trim()
  if(!key||flight)return
  if(/[^\x21-\x7e]/.test(key)){
   state('invalid','Check for spaces or invalid characters in the key.')
   return
  }
  flight=new AbortController()
  const current=flight,signal=current.signal
  const isCurrent=()=>current===flight&&field.value.trim()===key
  const timer=setTimeout(()=>current.abort(),22000)
  blank()
  state('pending','Checking your key with Sogni…')
  try{
   const account=await read('v2/account/me',key,signal)
   if(!isCurrent())return
   const name=typeof account.username==='string'?account.username.trim():''
   if(!name&&!account.walletAddress)throw Error('No account identity')
   $('accountName').textContent=name||missing
   $('keyStatus').textContent='Key verified. Loading plan and Spark…'
   const [plan,balance]=await Promise.allSettled([
    read('v1/subscriptions/status',key,signal),
    read('v4/account/balance',key,signal)
   ])
   if(!isCurrent())return
   const [title,detail]=describePlan(plan.value?.subscription)
   const spark=balance.value?.spark
   $('planName').textContent=title
   $('planStatus').textContent=detail
   $('sparkBalance').textContent=sparkAmount(spark?.net)
   $('premiumSpark').textContent=sparkAmount(spark?.premiumCredit)
   const partial=[name||missing,title,$('sparkBalance').textContent,$('premiumSpark').textContent].includes(missing)
   $('accountTime').textContent='Checked '+new Date().toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit'})
   state('verified',partial?'Key verified. Some details are unavailable. Try refreshing.':'API key verified.')
  }catch(error){
   if(!isCurrent())return
   blank()
   const message={
    401:'Sogni rejected this key. Check it or use a new one.',
    403:'Sogni denied access. Check your account and key permissions.',
    429:'Too many requests. Wait a moment before testing again.'
   }[error.status]
   state(error.status===401?'invalid':'error',message||(signal.aborted?'Request timed out. Try again.':'Could not verify your key. Check your connection and try again.'))
  }finally{
   clearTimeout(timer)
   if(flight===current)flight=null
  }
 }
 reset()
}
