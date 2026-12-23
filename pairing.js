import {keyStore} from './local-data.js'
import {syncLibraries} from './library-sync.js'
const $=id=>document.getElementById(id)
const pending=new Map()
const mobile=!!window.Takechain
const pref='takechain.linkedHub'
const shared='takechain.sharedWorkspace'
const renderPref=hub=>'takechain.dockerRender.'+hub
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

export function setupPairing(refresh,vault,workspace){
 const state=$('libraryStatus'),toggle=$('libraryToggle'),code=$('pairCode'),host=$('pairHost')
 const panel=$('libraryPanel')
 const invite=()=>/^TC[12]:/.test(code.value.trim())
 code.oninput=()=>{
  $('manualLink').hidden=!mobile||!!config.enabled||invite()
  if(!invite()&&code.value.length>=80)$('manualLink').open=true
 }
 const hostname=()=>host.value.trim().replace(/^https:\/\//i,'').replace(/\/$/,'')
 const tunnel=()=>/[a-z]/i.test(hostname())
 const clearPair=()=>{
  code.value='';code.oninput();host.value='';host.oninput()
  for(const id of ['phoneSecret','phoneId','pairClient','pairPassword'])$(id).value=''
  $('rememberPhone').checked=false
 }
 host.oninput=()=>{$('pairCloud').hidden=!tunnel()}
 let config={},active=false,syncing=false,queuedAction,timer,hideTimer,again=false,retries=0
 let transfer,transferAgain=false
 const fileState=$('deviceFileStatus')
 const routes=panel.dataset,route=$('phoneRoute'),notice=$('copyState')
 const remoteBrowser=()=>routes.remote==='true'
 const scope='Share generations, Gallery backups, history, queue progress, shots, references, settings and library items across accounts on these devices? Library edits and deletions sync too. Admin access and private Sogni archive inputs stay local. Docker renders require separate approval to send your Sogni key for that run only.'
 const needsUpgrade=()=>mobile&&config.enabled&&!!workspace&&localStorage.getItem(shared)!==config.hub
 const render=$('dockerRender')
 const fullLink=()=>mobile&&!!config.enabled&&!needsUpgrade()
 const renderOnDocker=()=>fullLink()&&render.checked
 render.onchange=()=>{
  if(fullLink())localStorage.setItem(renderPref(config.hub),render.checked?'on':'off')
  controls()
 }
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
  $('serviceDetails').open=cloud&&!savedFor
  $('serviceTitle').textContent=savedFor?'Saved Cloudflare token':'Cloudflare service token'
  $('routeInfo').textContent=(cloud?routes.tunnel:'Home Wi-Fi')+' · One use within 5 minutes'
 }
 async function routesChanged(){
  const key=JSON.stringify([routes.lan,routes.tunnel,routes.remote])
  if(key===routeKey||mobile)return
  routeKey=key
  const current=++serial
  savedFor=''
  clearPair();clearSecret()
  route.value=routes.lan?'lan':'tunnel'
  paintRoute();controls()
  if(!store||routes.tunnel===undefined)return
  try{
   const value=await store.load()
   if(current!==serial||!value)return
   if(routes.tunnel&&JSON.parse(value).host===routes.tunnel){
    savedFor=routes.tunnel
    route.value='tunnel'
   }
   else await store.forget()
   paintRoute()
  }catch{ /* Token entry stays available even if browser storage is blocked. */ }
 }
 panel.addEventListener('pairroutes',routesChanged)
 route.onchange=()=>{clearPair();clearSecret();paintRoute()}
 // A background sync must not swallow a click or steal focus while typing.
 async function phoneAction(fn){
  if(issuing||!canIssue())return
  issuing=true;controls()
  try{await fn()}
  catch(e){notice.classList.add('problem');notice.textContent=e.message||'Unable to create a pairing code.'}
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
  notice.classList.remove('problem')
  notice.textContent=''
  $('pairSecret').value=''
  $('pairReveal').hidden=true
 }
 function controls(){
  const on=!!config.enabled,owner=canIssue(),remote=remoteBrowser()
  const actions=owner?$('pairTools'):$('pairActions')
  if(toggle.parentElement!==actions)actions.append(toggle)
  $('manualLink').hidden=!mobile||on||invite()
  $('manualLink').open=$('manualLink').open&&!on
  toggle.textContent=on?(mobile?'Unlink phone':'Turn off sync'):(mobile?'Pair with Docker':'Enable sync')
  toggle.classList.toggle('primary',!on)
  toggle.hidden=owner&&!on
  $('pairForm').hidden=!mobile||on
  $('syncUpgrade').hidden=!needsUpgrade()
  $('syncScope').hidden=!!needsUpgrade()
  $('renderOptions').hidden=!fullLink()
  $('libraryNow').hidden=!on
  $('libraryNow').classList.toggle('primary',!owner)
  $('pairTools').hidden=mobile||remote||!on
  $('libraryBadge').textContent=on?'On':'Off'
  $('libraryBadge').classList.toggle('online',on)
  $('phoneLink').hidden=!owner
  $('pairHint').hidden=!owner
  $('newPair').hidden=mobile||remote||owner||!on
  $('rotatePair').textContent=owner?'Revoke phone links':'Replace code'
  $('syncDetails').querySelector('summary').textContent=fullLink()||!$('pairTools').hidden?'Manage sync':'How sync works'
  for(const b of panel.querySelectorAll('button,input,select')){
   b.disabled=issuing||!!queuedAction||active&&!syncing
  }
  let help
  if(mobile){
   help=on?'Linked to '+(config.host||'Docker'):'On desktop, open Settings → Device sync and choose Quick copy code. Paste it here.'
   if(fullLink())help+=render.checked?' · Renders on Docker':' · Renders on this phone'
  }else if(owner)help='Copy a code here. On Android, paste it in Settings → Device sync.'
  else if(remote)help='To link a phone, open Settings → Device sync on your home network.'
  else help='Copy the desktop code. On Android, open Settings → Device sync → Pair manually and enter the LAN IP and code.'
  $('pairInfo').textContent=help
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
 // Uploads and downloads may take minutes. Keep one transfer per phone so
 // queue progress can refresh independently. Coalesce changes during a pass.
 function syncFiles(hub){
  if(!mobile)return vault.refreshIfOpen()
  if(transfer){transferAgain=true;return}
  const current=transfer=Promise.resolve().then(()=>vault.sync(hub,request))
  const linked=()=>transfer===current&&config.enabled&&config.hub===hub
  const progress=setTimeout(()=>{if(linked())fileState.textContent='Transferring library files…'},1500)
  current.then(()=>{
   if(linked())fileState.textContent=''
  },()=>{
   if(linked())fileState.textContent='Library files pending. Sync will retry automatically.'
  }).finally(()=>{
   clearTimeout(progress)
   if(transfer!==current)return
   transfer=null
   if(transferAgain&&config.enabled)syncFiles(config.hub)
   transferAgain=false
  })
 }
 // A failed file transfer must not hold up jobs, history or saved prompts.
 async function run(){
  if(active||!config.enabled)return
  const hub=config.hub
  if(!mobile&&localStorage.getItem(pref)!==hub)return perform(disconnect)
  await perform(async()=>{
   message('Syncing devices…')
   const sync=()=>syncLibraries(hub,request)
   const library=async()=>{
    const stats=navigator.locks?await navigator.locks.request('takechain-library',sync):await sync()
    if(stats.received||stats.copies)await refresh()
    if(stats.copies){again=true;$('libraryConflict').hidden=false}
    return stats
   }
   const results=await Promise.allSettled([
    library(),
    syncFiles(hub),
    needsUpgrade()?undefined:workspace?.sync(hub,request)
   ])
   if(!config.enabled||config.hub!==hub)return
   const error=results.find(item=>item.status==='rejected')
   if(error)throw error.reason
   const stats=results[0].value,work=results[2].value
   const sent=stats.sent+(work?.sent||0),received=stats.received+(work?.received||0)
   const time=new Date().toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'})
   message((needsUpgrade()||work?.unsupported?'Library only · ':'Synced ')+time+' · '+sent+' sent · '+received+' received'+
    (work?.unsupported?' · Update Docker for full sync.':'')+
    (work?.pending?' · '+work.pending+' transferring':'')+
    (work?.failed?' · '+work.failed+' to retry':'')+
    (stats.failed?' · '+stats.failed+' pending. '+stats.message:''))
  },true)
 }
 async function disconnect(){
  config={}
  clearSecret();clearPair();controls();message('')
  await workspace?.unlink()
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
  if(mobile&&enabled)render.checked=localStorage.getItem(renderPref(hub))!=='off'
  if(!enabled){
   // vault.unlink invalidates its in-flight chunks and drains the serial queue.
   transfer=null;transferAgain=false;fileState.textContent=''
  }
  if(!mobile){
   if(enabled)localStorage.setItem(pref,hub)
   else localStorage.removeItem(pref)
  }else if(!enabled)localStorage.removeItem(shared)
  else if(action==='pair')localStorage.setItem(shared,hub)
  if(action!=='enable'||!canIssue())clearPair()
  if(result.code&&!canIssue()&&!remoteBrowser())reveal(result.code)
  if(enabled){
   if(action==='rotate'&&canIssue())notice.textContent='All phone links revoked. Create a new code to reconnect.'
   message('Connected. Checking for changes…');again=true
  }
  else message('')
  const targets=mobile?[vault,needsUpgrade()?null:workspace]:[workspace]
  const updates=await Promise.allSettled(targets.filter(Boolean).map(item=>enabled?item.restore(hub):item.unlink()))
  const error=updates.find(item=>item.status==='rejected')
  if(error)throw error.reason
 }
 $('shareWorkspace').onclick=()=>perform(async()=>{
  if(!needsUpgrade()||!confirm(scope))return
  await workspace.restore(config.hub)
  localStorage.setItem(shared,config.hub)
  again=true
 })
 toggle.onclick=()=>perform(async()=>{
  if(config.enabled){
   if(!confirm(mobile?'Unlink this phone and remove synced copies and unsent uploads? Local jobs and saved profiles stay on this phone.':'Stop sync for every paired device? Saved data remains on Docker.'))return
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
   if(!confirm(target+scope))return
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
   if(!copied){text.classList.add('problem');text.textContent='Copy the selected private code.';return}
   if(quick)clearSecret()
  }
  text.textContent=quick?'Copied. Paste in Android Settings → Device sync.':'Pairing code copied. Keep it private.'
  if(quick)hideTimer=setTimeout(clearSecret,120000)
 }
 async function issue(quick){
  clearSecret()
  const kind=route.value,target=routes[kind],cloud=kind==='tunnel',current=serial
  if(!target||panel.closest('[hidden]'))return
  let client=$('phoneId').value.trim(),password=$('phoneSecret').value.trim()
  if(cloud&&savedFor===target){
   const token=JSON.parse(await store.load()||'{}')
   if(token.host!==target){savedFor='';paintRoute();throw Error('Enter the service token for this hostname.')}
   client=token.client;password=token.password
  }
  if(cloud&&(!/^[A-Za-z0-9_.-]{8,160}$/.test(client)||!/^[A-Za-z0-9_+=/-]{16,256}$/.test(password))){
   $('serviceDetails').open=true
   throw Error('Enter the Cloudflare service token or choose Home Wi-Fi.')
  }
  if(!config.enabled){
   if(!confirm(scope))return
   message('Connecting…')
   try{await configure('enable')}catch(e){message('');throw e}
   controls()
   schedule(400)
  }
  if(current!==serial||!config.enabled||panel.closest('[hidden]'))return
  const res=await fetch('/access/invite',{method:'POST',headers:{'X-Takechain':'1','Content-Type':'application/json'},
   body:JSON.stringify({kind,host:target}),redirect:'error',signal:AbortSignal.timeout(15000)})
  if(!res.ok)throw Error('Check Device sync and reload the home network session before creating a phone code.')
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
 const restoreLink=mobile?window.Takechain.library:localStorage.getItem(pref)
 const ready=restoreLink?perform(()=>configure('status')):Promise.resolve()
 window.addEventListener('librarychange',()=>schedule())
 window.addEventListener('workspacechange',()=>schedule())
 window.addEventListener('online',()=>schedule(200))
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)schedule(400)})
 window.addEventListener('storage',e=>{
  if(!mobile&&e.key===pref){
   void perform(()=>e.newValue?configure('status'):disconnect())
  }
 })
 setInterval(()=>{
  if(document.hidden)return
  if(config.enabled)void run()
  else if(!mobile)void vault.refreshIfOpen()
 },30000)
 return {renderOnDocker,ready,hide(){clearSecret();clearPair();$('manualLink').open=$('syncDetails').open=false}}
}
