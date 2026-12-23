// The browser only controls the scheduler. Transfers and deduplication run
// in Android's JobService or the Docker worker, even after the UI closes.
const $=id=>document.getElementById(id)
const element=(tag,text,cls='')=>{
 const el=document.createElement(tag)
 el.textContent=text
 el.className=cls
 return el
}
const time=ms=>new Date(ms).toLocaleString(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})
const total=value=>Number.isSafeInteger(value)&&value>=0?value:0

export function setupBackup({account,tab,flash,onSaved}){
 const native=window.Takechain,available=!native||typeof native.archive==='function'
 const panel=$('backupPanel'),toggle=$('backupToggle'),now=$('backupNow')
 const filters=document.querySelector('.backupFilters'),files=$('backupFiles')
 let state={},currentTab='create',timer,actionPending=false,revision=0,issue='',lastList=''
 let entries=[],kind='all',limit=12,next=null,attemptedResume=false
 $('backupLocation').textContent=native?
  'Save available images and videos to Pictures/Takechain and Movies/Takechain in your phone gallery. Checks about every 15 minutes, including on mobile data. Android can delay checks.':
  'Save available images and videos to /data/gallery every 15 minutes, even with this tab closed. Keep Docker running. Reopen this browser after a container restart to reconnect.'
 async function request(action,key){
  if(native){
   if(!available)throw Error()
   const data=JSON.parse(native.archive(action))
   if(data.error||data.ok===false)throw Error()
   return data
  }
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),15000)
  try{
   const headers={'x-takechain':'1'}
   if(key)headers['api-key']=key
   const r=await fetch('/archive/'+action,{method:action==='status'?'GET':'POST',
    headers,cache:'no-store',redirect:'error',signal:controller.signal})
   if(!r.ok)throw Object.assign(Error(),{status:r.status})
   return await r.json()
  }finally{clearTimeout(timeout)}
 }
 // Keep changes in order even when Forget key follows Enable immediately.
 let commands=Promise.resolve()
 function command(action,key){
  const queued=commands.then(()=>request(action,key))
  commands=queued.catch(()=>{})
  return queued
 }
 function updateControls(){
  const active=!!state.enabled,running=!!state.running,stored=!!account.savedKey()
  toggle.setAttribute('aria-checked',String(active))
  toggle.textContent=active?'On':'Off'
  toggle.disabled=!available||actionPending||(!active&&(!stored||running))
  now.disabled=!available||actionPending||running||!stored
  now.textContent=running?'Saving…':state.needsResume?'Reconnect':'Back up now'
  $('historyBackup').textContent='Backup settings'
  const action=$('historySaveNow')
  action.disabled=!available||actionPending||running
  action.textContent=running?'Saving…':!stored?'Save key':state.needsResume?'Reconnect':active?'Back up now':'Save automatically'
  const target=native?'your phone gallery':'the Docker gallery'
  $('historySaveState').textContent=issue||(
   running?(state.queued?'Waiting for Android to start backup…':'Saving account media · '+total(state.added)+' new'):
   !stored?'Save your key in Settings to back up Sogni videos and images.':
   state.needsResume?'Reconnect with the original key to continue backup.':
   state.failed?total(state.failed)+' backup errors. '+(state.message||'Check Settings and try again.'):
   active?'Auto-save on · '+total(state.saved)+' files in '+target+(state.lastSync?' · '+time(state.lastSync):''):
   'Auto-save is off. Save videos and images to '+target+'.')
  panel.dataset.state=issue?'error':running?'running':state.failed?'warning':'idle'
  const hint=active?'Automatic backup is on.':'Switch on to start now and keep checking.'
  const note=state.queued?'Waiting for Android to start backup…':running?'Checking for new files…':!stored?
   (active?'Backup uses the previously saved key. Turn it off before changing accounts.':'Save your API key above to back up media.'):
   state.needsResume?'Reconnect with the key that enabled backup.':hint
  $('backupState').textContent=issue||note
  $('backupRecipes').textContent=total(state.recipeCount).toLocaleString()
  $('backupReferences').textContent=total(state.referenceCount).toLocaleString()
  $('backupTotal').textContent=total(state.saved).toLocaleString()
  $('backupNew').textContent=total(state.added).toLocaleString()
  $('backupSkipped').textContent=total(state.skipped).toLocaleString()
  $('backupFailed').textContent=total(state.failed).toLocaleString()
  const last=state.lastSync?'Last check · '+time(state.lastSync):'No completed checks yet'
  const message=typeof state.message==='string'?state.message.slice(0,210):''
  $('backupTime').textContent=last+(message?' · '+message:'')
  $('backupGalleryStatus').textContent=running?'Saving media in the background…':
   state.saved?total(state.saved).toLocaleString()+' saved · '+last:
   active?'Waiting for downloadable media.':'Back up recent account images and videos before they expire.'
 }
 function showSettings(){
  tab('settings')
  if(account.savedKey()||state.enabled)panel.scrollIntoView({block:'start'})
  else $('key').focus()
 }
 $('historyBackup').onclick=$('manageBackup').onclick=showSettings
 $('viewBackups').onclick=()=>{tab('gallery');$('backupGallery').scrollIntoView({block:'start'})}

 // Keep loaded players attached across backup polls and page additions.
 // Images use native lazy loading. Videos request metadata near the viewport.
 const observer=window.IntersectionObserver&&new IntersectionObserver(changes=>{
  for(const {target,isIntersecting} of changes){
   if(!isIntersecting||!files.contains(target))continue
   observer.unobserve(target)
   target.src=target.dataset.src
  }
 },{rootMargin:'350px'})
 function removeRow(row){
  const video=row.querySelector('video')
  if(video){
   observer?.unobserve(video)
   video.onerror=null
   video.removeAttribute('src')
   video.load()
  }
  row.remove()
 }
 function previewRow(item){
  const row=element('div','','backupFile'),info=element('div','')
  row.dataset.file=item.token||item.name
  const format=item.name.split('.').pop().slice(0,5).toUpperCase()
  const bytes=item.size?' · '+(item.size/1048576).toFixed(1)+' MB':''
  const title=element('strong',(item.media==='video'?'Video':'Image')+' · '+format)
  title.title=item.name
  info.append(title,element('small',(item.time?time(item.time):'Saved')+bytes))
  const box=element('div','','savedPreview')
  const url=native?'/archive-gallery/'+item.token:'/gallery/'+encodeURIComponent(item.name)
  const video=item.media==='video'
  const media=document.createElement(video?'video':'img')
  media.onerror=()=>media.replaceWith(element('p','This saved file could not be displayed.'))
  if(video){
   media.muted=true
   media.controls=true
   media.playsInline=true
   media.preload='metadata'
   media.setAttribute('aria-label','Saved video · '+item.name)
   media.dataset.src=url
   if(observer)observer.observe(media)
   else media.src=url
  }else{
   media.alt='Saved image · '+item.name
   media.loading='lazy'
   media.decoding='async'
   media.src=url
  }
  box.append(media)
  row.append(box,info)
  if(native){
   const open=element('button','Open in…')
   open.onclick=async()=>{
    try{
     const result=await request('open:'+item.token)
     if(!result.opened)throw Error()
    }catch{flash('Could not open this file. Check your phone gallery.')}
   }
   row.append(open)
  }else{
   const download=element('a','Download '+format)
   download.href=url;download.download=item.name
   row.append(download)
  }
  return row
 }
 function renderFiles(){
  const results=entries.filter(x=>kind==='all'||kind===x.media)
  filters.hidden=!entries.length
  const page=results.slice(0,limit)
  const wanted=new Set(page.map(item=>item.token||item.name))
  const existing=new Map()
  for(const row of [...files.children]){
   if(wanted.has(row.dataset.file))existing.set(row.dataset.file,row)
   else removeRow(row)
  }
  if(entries.length&&!results.length)files.append(element('p','No matching files on this page.'))
  for(const [index,item] of page.entries()){
   const row=existing.get(item.token||item.name)||previewRow(item)
   if(files.children[index]!==row)files.insertBefore(row,files.children[index]||null)
  }
  $('moreFiles').hidden=results.length<=limit&&next===null
 }
 function append(items){
  const seen=new Set(entries.map(x=>x.token||x.name))
  for(const item of items||[]){
   const name=native?item.name:item.file,token=native?(item.token||item.id):''
   if(typeof name!=='string'||seen.has(token||name))continue
   if(native?!/^[a-f0-9]{32}$/.test(token||''):!/^Takechain-[\w-]+\.[\w]+$/.test(name))continue
   const media=item.media||(item.mimeType||item.mime||'').split('/')[0]
   if(!['image','video'].includes(media))continue
   entries.push({name,token,media,size:total(item.size),time:total(item.time||item.created)})
   seen.add(token||name)
  }
 }
 async function updateList(id){
  if(currentTab!=='gallery')return
  const stamp=[state.saved,state.lastSync,state.added,state.items?.[0]?.file].join('/')
  if(stamp===lastList)return
  const page=native?await request('list'):state
  if(id!==revision||currentTab!=='gallery')return
  lastList=stamp
  entries=[]
  append(page.items)
  next=native&&Number.isSafeInteger(page.next)&&page.next>0?page.next:null
  renderFiles()
 }
 $('moreFiles').onclick=async()=>{
  const id=revision,button=$('moreFiles')
  button.disabled=true
  try{
   limit+=12
   if(next!==null&&entries.filter(x=>kind==='all'||x.media===kind).length<limit){
    const page=await request('list:'+next)
    if(id!==revision||currentTab!=='gallery')return
    append(page.items)
    next=Number.isSafeInteger(page.next)&&page.next>next?page.next:null
   }
   renderFiles()
  }catch{flash('Could not load more files. Try again.')}
  finally{button.disabled=false}
 }
 for(const b of filters.children)b.onclick=()=>{
  kind=b.dataset.saved;limit=12
  for(const item of filters.children)item.setAttribute('aria-pressed',String(item===b))
  renderFiles()
 }

 function schedule(){
  clearTimeout(timer)
  if(!document.hidden&&['settings','gallery','history'].includes(currentTab)){
   timer=setTimeout(refresh,state.running?2400:25000)
  }
 }
 async function refresh(action='status'){
  if(actionPending)return
  if(!available){issue='Update the Android app to enable backup.';updateControls();return}
  const id=++revision
  const key=account.savedKey()
  if(action!=='status'){
   actionPending=true
   updateControls()
  }
  try{
   let result=action==='status'?await request('status'):await command(action,action==='disable'?null:key)
   if(id!==revision)return
   if(!native&&result.needsResume&&key&&!attemptedResume&&action==='status'){
    attemptedResume=true
    actionPending=true
    state=result
    updateControls()
    result=await command('resume',key)
   }
   if(id!==revision)return
   if(typeof result.enabled!=='boolean')throw Error()
   const changed=(state.running||action==='sync'||action==='enable'||action==='resume'||state.recipeCount!==result.recipeCount)&&!result.running
   state=result
   if(changed&&currentTab==='history'&&key&&key===account.value()&&(result.added||result.recipeCount))onSaved?.()
   if(!state.needsResume)attemptedResume=false
   issue=''
   await updateList(id)
  }catch(error){
   if(id!==revision)return
   issue=error.status===409?'Check which key is saved. Turn backup off before switching accounts.':
    'Unable to contact the backup service. Check the app and retry.'
  }finally{
   if(id===revision){
    actionPending=false
    updateControls()
    schedule()
   }
  }
 }
 // Keep the user's opt-in. Only the saved key that enabled backup can
 // trigger a scan on entry. Avoid repeated scans when switching tabs.
 async function checkHistory(force=false){
  await refresh()
  const key=account.savedKey()
  if(currentTab==='history'&&!issue&&state.enabled&&!state.running&&!state.needsResume&&
    key&&key===account.value()&&(force||Date.now()-total(state.lastSync)>60000))await refresh('sync')
 }
 $('historySaveNow').onclick=()=>{
  if(!account.savedKey()||account.savedKey()!==account.value())return showSettings()
  if(!state.enabled&&!confirm('Automatically save available Sogni videos and images to '+(native?'your public phone gallery':'the Docker gallery')+' and keep project settings and references in private storage? This can use mobile data and storage.'))return
  return refresh(state.needsResume?'resume':state.enabled?'sync':'enable')
 }
 toggle.onclick=()=>refresh(state.enabled?'disable':'enable')
 now.onclick=()=>refresh(state.needsResume?'resume':'sync')
 // A replacement key must never silently inherit permission to publish media.
 // Android cancels scheduled jobs inside its key replacement/deletion methods.
 async function stopForKeyChange(){
  ++revision
  clearTimeout(timer)
  actionPending=false
  attemptedResume=false
  if(native)return
  try{
   state=await command('disable')
   issue=''
  }catch{
   issue='Could not confirm that Docker stopped. Reconnect and turn backup off.'
   flash(issue)
  }finally{updateControls()}
 }
 function visible(tabName){
  currentTab=tabName
  if(tabName==='gallery')lastList=''
  else if(files.childElementCount){
   for(const row of [...files.children])removeRow(row)
   entries=[];next=null;limit=12
  }
  if(tabName==='history')void checkHistory()
  else if(['gallery','settings'].includes(tabName))void refresh()
  else clearTimeout(timer)
 }
 document.addEventListener('visibilitychange',()=>{if(document.hidden)clearTimeout(timer);else visible(currentTab)})
 account.ready.then(()=>refresh())
 updateControls()
 return {visible,refresh,checkHistory,updateControls,stopForKeyChange,hasRecipes:()=>total(state.recipeCount)>0,hasReferences:()=>!!state.enabled||total(state.referenceCount)>0}
}
