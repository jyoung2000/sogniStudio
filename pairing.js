import {keyStore} from './local-data.js'
import {syncLibraries} from './library-sync.js'
const $=id=>document.getElementById(id)
const pending=new Map()
const mobile=!!window.Takechain
const pref='takechain.linkedHub'
window.tcLibraryResponse=(id,status,data)=>{
 const finish=pending.get(id)
 if(!finish)return
 pending.delete(id)
 try{finish(status,JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data),c=>c.charCodeAt(0)))))}
 catch{finish(0,{})}
}
function native(action,path='',body=''){
 return new Promise((resolve,reject)=>{
  const id=crypto.randomUUID()
  const timer=setTimeout(()=>{pending.delete(id);reject(Error('Connection timed out. Check the Docker host and Wi-Fi.'))},50000)
  pending.set(id,(status,result)=>{
   clearTimeout(timer)
   if(status>=200&&status<300)resolve(result)
   else reject(Object.assign(Error(result?.error||'Check the computer’s LAN address and pairing code.'),{status}))
  })
  try{Takechain.library(id,action,path,body)}
  catch{window.tcLibraryResponse(id,0,'')}
 })
}
async function request(method,data){
 const path='/library/'+method,body=JSON.stringify(data)
 if(mobile)return native('post',path,body)
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-Takechain':'1'},body,redirect:'error',signal:AbortSignal.timeout(45000)})
 const result=await r.json()
 if(!r.ok)throw Object.assign(Error(result.error||'Check the Docker connection.'),{status:r.status})
 return result
}

export function setupPairing(refresh,vault){
 const state=$('libraryStatus'),toggle=$('libraryToggle'),code=$('pairCode'),host=$('pairHost')
 const panel=$('libraryPanel')
 const invite=()=>/^TC[12]:/.test(code.value.trim())
 code.oninput=()=>{
  $('manualLink').hidden=invite()
  if(!invite()&&code.value.length>=80)$('manualLink').open=true
 }
 const hostname=()=>host.value.trim().replace(/^https:\/\//i,'').replace(/\/$/,'')
 const tunnel=()=>/[a-z]/i.test(hostname())
 const clearPair=()=>{
  code.value='';code.oninput()
  for(const id of ['phoneSecret','phoneId','pairClient','pairPassword'])$(id).value=''
  $('rememberPhone').checked=false
 }
 host.oninput=()=>{$('pairCloud').hidden=!tunnel()}
 let config={},active=false,syncing=false,queuedAction,timer,hideTimer,again=false,retries=0
 const routes=panel.dataset,route=$('phoneRoute'),notice=$('copyState')
 const canIssue=()=>!mobile&&!!(routes.lan||routes.tunnel)
 let savedFor='',store,routeKey,serial=0,issuing=false
 if(!mobile)try{store=keyStore('phone-access')}catch{}
 $('rememberPhoneLabel').hidden=!store
 function paintRoute(){
  const cloud=route.value==='tunnel'
  $('routeChoice').hidden=!(routes.lan&&routes.tunnel)
  $('serviceSetup').hidden=!cloud
  $('serviceFields').hidden=!!savedFor
  $('forgetPhone').hidden=!savedFor
  $('routeInfo').textContent=(cloud?'Tunnel · '+routes.tunnel:'Home Wi-Fi · '+routes.lan)+
   ' · One use within 5 minutes. A new code replaces the last unused code.'
 }
 async function routesChanged(){
  const key=JSON.stringify([routes.lan,routes.tunnel])
  if(key===routeKey||mobile)return
  routeKey=key
  const current=++serial
  savedFor=''
  clearPair();clearSecret()
  route.value=routes.tunnel?'tunnel':'lan'
  paintRoute();controls()
  if(!store||routes.tunnel===undefined)return
  try{
   const value=await store.load()
   if(current!==serial||!value)return
   if(routes.tunnel&&JSON.parse(value).host===routes.tunnel)savedFor=routes.tunnel
   else await store.forget()
   paintRoute()
  }catch{ /* Token entry stays available even if browser storage is blocked. */ }
 }
 panel.addEventListener('pairroutes',routesChanged)
 route.onchange=()=>{clearPair();clearSecret();paintRoute()}
 // A background sync must not swallow a click or steal focus while typing.
 async function phoneAction(fn){
  if(issuing||!config.enabled)return
  issuing=true;controls()
  try{await fn()}
  catch(e){notice.textContent=e.message||'Unable to create a pairing code.'}
  finally{issuing=false;controls()}
 }
 $('forgetPhone').onclick=()=>phoneAction(async()=>{
  serial++
  clearPair();clearSecret()
  await store.forget()
  savedFor=''
  paintRoute()
  notice.textContent='Removed from this browser. Revoke the token in Cloudflare to stop its use.'
 })
 function clearSecret(){
  clearTimeout(hideTimer)
  notice.textContent=''
  $('pairSecret').value=''
  $('pairReveal').hidden=true
 }
 function controls(){
  const on=config.enabled
  $('manualLink').open=!!($('manualLink').open&&!on)
  toggle.textContent=on?(mobile?'Unlink phone':'Turn off sync'):(mobile?'Pair with Docker':'Enable library sync')
  $('pairForm').hidden=!mobile||!!on
  $('libraryNow').hidden=!on
  $('pairTools').hidden=mobile||!on
  $('libraryBadge').textContent=on?'On':'Off'
  $('libraryBadge').classList.toggle('online',!!on)
  $('phoneLink').hidden=!canIssue()||!on
  $('newPair').hidden=canIssue()
  $('rotatePair').textContent=canIssue()?'Revoke phone links':'Replace code'
  for(const b of panel.querySelectorAll('button,input,select')){
   b.disabled=issuing||!!queuedAction||active&&!syncing
  }
  $('pairInfo').textContent=mobile?(on?'This phone syncs with Docker.':'Paste the private code from Docker. No other details are needed.'):
   (on?'Share a code only with your own phone.':'Enable sync to link Android.')
 }
 function schedule(delay=1200){
  if(!config.enabled){
   if(!mobile)void vault.refreshIfOpen()
   return
  }
  if(active){again=true;return}
  clearTimeout(timer);timer=setTimeout(run,delay)
 }
 function message(text){state.textContent=text}
 async function perform(fn,background=false){
  if(active){
   if(syncing&&!background&&!queuedAction){
    queuedAction=fn;controls()
    message('Finishing the current sync…')
   }
   return
  }
  active=true;syncing=background;again=false;controls()
  try{await fn();retries=0}
  catch(e){
   if(e.status===409&&retries++<3){again=true;message('Library changed. Checking again…')}
   else if(e.status===401&&mobile&&invite())message('This invitation is invalid, expired or already used. Create another Android code on Docker.')
   else if(e.status===401)message('Check that Docker sync is on. If the pairing code changed, unlink and pair again.')
   else message((e.message||'Unable to sync.')+(config.enabled?' Will retry automatically.':''))
  }finally{
   active=false;syncing=false
   const next=queuedAction
   queuedAction=undefined
   controls()
   if(again&&config.enabled)schedule(400)
   if(next)void perform(next)
  }
 }
 async function run(){
  if(active||!config.enabled)return
  if(!mobile&&localStorage.getItem(pref)!==config.hub){config={};clearSecret();controls();return}
  await perform(async()=>{
   message('Syncing prompts, styles and personas…')
   const sync=()=>syncLibraries(config.hub,request)
   const stats=navigator.locks?await navigator.locks.request('takechain-library',sync):await sync()
   const {sent,received,copies,failed}=stats
   if(received||copies)await refresh()
   if(copies)again=true
   if(mobile){
    message('Syncing library files…')
    await vault.sync(config.hub,request)
   }
   else await vault.refreshIfOpen()
   const time=new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})
   message((config.host?config.host+' · ':'')+time+' · '+sent+' sent · '+received+' received'+
    (failed?' · '+failed+' pending. '+stats.message:''))
   if(copies)$('libraryConflict').hidden=false
  },true)
 }
 function reveal(value){
  clearSecret()
  $('pairSecret').value=value
  $('pairReveal').hidden=false
  hideTimer=setTimeout(clearSecret,120000)
 }
 async function configure(action){
  clearSecret()
  const input=mobile&&action==='pair'&&!invite()&&tunnel()?JSON.stringify({code:code.value.trim(),
   clientId:$('pairClient').value.trim(),secret:$('pairPassword').value.trim()}):code.value.trim()
  const result=mobile?await native(action,action==='pair'&&!invite()?hostname():'',action==='pair'?input:''):await request('config',{action})
  if(!mobile&&action==='status'&&localStorage.getItem(pref)!==result.hub)return
  const {enabled,hub,host:address}=result
  config={enabled,hub,host:address}
  if(!mobile){
   if(enabled)localStorage.setItem(pref,hub)
   else localStorage.removeItem(pref)
  }
  clearPair()
  if(mobile){
   if(enabled)await vault.restore(hub)
   else await vault.unlink()
  }
  if(result.code&&!canIssue())reveal(result.code)
  if(enabled){
   if(action==='rotate'&&canIssue())notice.textContent='All phone links revoked. Create a new code to reconnect.'
   message('Connected. Checking for changes…');again=true
  }
  else message('Sync is off. Existing copies stay on each device.')
 }
 toggle.onclick=()=>perform(async()=>{
  if(config.enabled){
   if(!confirm(mobile?'Unlink and remove cached Docker assets and any unsent uploads? Saved profiles, drafts and jobs remain.':'Stop sync for every paired device? The library will remain in the Docker volume.'))return
   await configure(mobile?'unlink':'disable')
  }else{
   if(mobile&&invite()&&!/^TC[12]:[A-Za-z0-9.-]{1,253}:[A-Za-z0-9+/]+=*$/.test(code.value.trim())){
    message('Paste the complete Android code from Docker.')
    return
   }
   if(mobile&&!invite()&&(!hostname()||!code.value.trim())){
    message('Paste the complete pairing code from Docker. Use Pair manually for older codes.')
    return
   }
   const target=mobile&&invite()?'Link to '+code.value.trim().split(':')[1]+'? ':''
   if(!confirm(target+'Sync prompts, styles, personas and library files across accounts? New references, including videos and voices, upload from paired phones and download to them. Edits and deletions apply on all linked devices.'))return
   message('Connecting…')
   await configure(mobile?'pair':'enable')
  }
 })
 async function copy(value,quick=false){
  const text=quick?notice:state
  try{await navigator.clipboard.writeText(value)}
  catch{
   if(quick)reveal(value)
   $('pairSecret').select()
   let copied=false
   try{copied=document.execCommand('copy')}catch{}
   if(!copied){text.textContent='Copy the selected private code.';return}
   if(quick)clearSecret()
  }
  text.textContent=quick?'Copied. Paste into Library sync on Android within 5 minutes.':'Pairing code copied. Keep it private.'
  if(quick)hideTimer=setTimeout(clearSecret,120000)
 }
 async function issue(quick){
  clearSecret()
  const kind=route.value,target=routes[kind],cloud=kind==='tunnel',current=serial
  if(!config.enabled||!target||panel.closest('[hidden]'))return
  let client=$('phoneId').value.trim(),password=$('phoneSecret').value.trim()
  if(cloud&&savedFor===target){
   const token=JSON.parse(await store.load()||'{}')
   if(token.host!==target){savedFor='';paintRoute();throw Error('Enter the service token for this hostname.')}
   client=token.client;password=token.password
  }
  if(cloud&&(!/^[A-Za-z0-9_.-]{8,160}$/.test(client)||!/^[A-Za-z0-9_+=/-]{16,256}$/.test(password))){
   notice.textContent='Enter the Cloudflare service token here or choose Home Wi-Fi.'
   return
  }
  const res=await fetch('/access/invite',{method:'POST',headers:{'X-Takechain':'1','Content-Type':'application/json'},
   body:JSON.stringify({kind,host:target}),redirect:'error',signal:AbortSignal.timeout(15000)})
  if(!res.ok)throw Error('Check library sync and reload the LAN session before creating a phone code.')
  const {host,ticket}=await res.json()
  if(!config.enabled||panel.closest('[hidden]'))return
  if(current!==serial||host!==target||!/^[-\w]{43}\.[-\w]{43}$/.test(ticket))
   throw Error('Connection changed. Check the destination and try again.')
  // The Access service token never goes to the Studio invitation endpoint.
  const value=cloud?'TC1:'+host+':'+btoa([ticket,client,password].join(':')):'TC2:'+host+':'+btoa(ticket)
  const save=cloud&&!savedFor&&store&&$('rememberPhone').checked
  clearPair()
  if(quick)await copy(value,true)
  else reveal(value)
  if(save){
   try{
    await store.save(JSON.stringify({host,client,password}))
    if(current===serial){savedFor=host;paintRoute()}
   }catch{notice.textContent+=' Could not remember this token in this browser.'}
  }
 }
 $('quickPair').onclick=()=>phoneAction(()=>issue(true))
 $('issuePhone').onclick=()=>phoneAction(()=>issue(false))
 $('libraryNow').onclick=()=>run()
 $('newPair').onclick=()=>perform(()=>configure('reveal'))
 $('rotatePair').onclick=()=>perform(async()=>{
  if(confirm('Disconnect all paired phones? Each phone will need to pair again.'))await configure('rotate')
 })
 $('copyPair').onclick=()=>copy($('pairSecret').value)
 $('hidePair').onclick=clearSecret
 controls()
 void routesChanged()
 if(mobile&&window.Takechain.library||!mobile&&localStorage.getItem(pref))void perform(()=>configure('status'))
 window.addEventListener('librarychange',()=>schedule())
 window.addEventListener('online',()=>schedule(200))
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(400)})
 window.addEventListener('storage',e=>{
  if(!mobile&&e.key===pref){
   if(e.newValue)void perform(()=>configure('status'))
   else{config={};clearSecret();controls();message('Sync is off.')}
  }
 })
 setInterval(()=>{
  if(document.hidden)return
  if(config.enabled)void run()
  else if(!mobile)void vault.refreshIfOpen()
 },30000)
 return {hide(){clearSecret();clearPair();$('manualLink').open=false}}
}
