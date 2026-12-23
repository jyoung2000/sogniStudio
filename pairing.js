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
 const invite=()=>code.value.trim().startsWith('TC1:')
 code.oninput=()=>{
  $('manualLink').hidden=invite()
  if(!invite()&&code.value.length>=80)$('manualLink').open=true
 }
 const hostname=()=>host.value.trim().replace(/^https:\/\//i,'').replace(/\/$/,'')
 const tunnel=()=>/[a-z]/i.test(hostname())
 const clearPair=()=>{code.value='';code.oninput();$('phoneSecret').value='';$('phoneId').value='';$('pairClient').value='';$('pairPassword').value=''}
 host.oninput=()=>{$('pairCloud').hidden=!tunnel()}
 let config={},active=false,timer,hideTimer,again=false,retries=0
 function clearSecret(){
  clearTimeout(hideTimer)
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
  $('issuePhone').disabled=active||!on
  for(const b of panel.querySelectorAll('button:not(#issuePhone),input'))b.disabled=active
 }
 function schedule(delay=1200){
  if(!config.enabled)return
  if(active){again=true;return}
  clearTimeout(timer);timer=setTimeout(run,delay)
 }
 function message(text){state.textContent=text}
 async function perform(fn){
  if(active)return
  active=true;again=false;controls()
  try{await fn();retries=0}
  catch(e){
   if(e.status===409&&retries++<3){again=true;message('Library changed. Checking again…')}
   else if(e.status===401&&mobile&&invite())message('This invitation is invalid, expired or already used. Create another Android code on Docker.')
   else if(e.status===401)message('Check that Docker sync is on. If the pairing code changed, unlink and pair again.')
   else message((e.message||'Unable to sync.')+(config.enabled?' Will retry automatically.':''))
  }finally{
   active=false;controls()
   if(again&&config.enabled)schedule(400)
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
   if(mobile)await vault.sync(config.hub,request)
   const time=new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})
   message((config.host?config.host+' · ':'')+time+' · '+sent+' sent · '+received+' received'+
    (failed?' · '+failed+' pending. '+stats.message:''))
   if(copies)$('libraryConflict').hidden=false
  })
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
  if(result.code&&($('phoneLink').hidden||action==='reveal'))reveal(result.code)
  if(enabled){message('Connected. Checking for changes…');again=true}
  else message('Sync is off. Existing copies stay on each device.')
 }
 $('pairInfo').textContent=mobile?'Paste a TC1 code from Docker to pair in one step. For a manual code, enter the LAN IP or tunnel credentials below.':'Pair Android using your Access-protected hostname or private LAN sync port 8787. Only share the code with your own devices.'
 toggle.onclick=()=>perform(async()=>{
  if(config.enabled){
   if(!confirm(mobile?'Unlink and remove cached Docker assets? Saved profiles, drafts and jobs remain.':'Stop sync for every paired device? The library will remain in the Docker volume.'))return
   await configure(mobile?'unlink':'disable')
  }else{
   if(mobile&&invite()&&!/^TC1:[A-Za-z0-9.-]{1,253}:[A-Za-z0-9+/]+=*$/.test(code.value.trim())){
    message('Paste the complete Android code from Docker.')
    return
   }
   const target=mobile&&invite()?'Link to '+code.value.trim().split(':')[1]+'? ':''
   if(!confirm(target+'Merge all saved prompts, styles and personas across accounts, including pictures and voices? Edits and deletions sync. Paired phones also download all library assets, including videos.'))return
   message('Connecting…')
   await configure(mobile?'pair':'enable')
  }
 })
 $('issuePhone').onclick=()=>perform(async()=>{
  clearSecret()
  const client=$('phoneId').value.trim(),password=$('phoneSecret').value.trim()
  if(!/^[A-Za-z0-9_.-]{8,160}$/.test(client)||!/^[A-Za-z0-9_+=/-]{16,256}$/.test(password))
   throw Error('Check the Cloudflare service token fields.')
  const res=await fetch('/access/invite',{method:'POST',headers:{'X-Takechain':'1','Content-Type':'application/json'},body:'{}',redirect:'error'})
  if(!res.ok)throw Error('Enable library sync and configure the tunnel from your LAN session first.')
  const {host,ticket}=await res.json()
  // Pack locally. The service token is never part of the Studio request.
  clearPair()
  reveal('TC1:'+host+':'+btoa([ticket,client,password].join(':')))
  message('Paste this private code into the Android pairing field within five minutes.')
 })
 $('libraryNow').onclick=()=>run()
 $('newPair').onclick=()=>perform(()=>configure('reveal'))
 $('rotatePair').onclick=()=>perform(async()=>{
  if(confirm('Replace this code and disconnect all paired phones? Pair trusted phones again with the new code.'))await configure('rotate')
 })
 $('copyPair').onclick=async()=>{
  try{await navigator.clipboard.writeText($('pairSecret').value);message('Pairing code copied. Keep it private.')}
  catch{$('pairSecret').select();message('Copy the selected code.')}
 }
 $('hidePair').onclick=clearSecret
 controls()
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
 setInterval(()=>{if(!document.hidden&&config.enabled)void run()},30000)
 return {hide(){clearSecret();clearPair();$('manualLink').open=false}}
}
