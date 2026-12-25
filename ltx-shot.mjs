// Keep the source clock separate from both H3's reserved edge frames and
// LTX's 24 fps clip clock. Only approved guides enter the paid request.
export function shotSpec({sourceSeconds,start,seconds,points,direction,look},strength){
 if(!Number.isInteger(start)||start<0||!Number.isInteger(seconds)||seconds<5||seconds>10||
    !Number.isFinite(sourceSeconds)||start+seconds>sourceSeconds+.001)
  throw Error('Select 5–10 whole seconds inside the source. Use the storyboard for longer scenes.')
 if(look)throw Error('Remove the style image for LTX. Apply its look to the edited frames first.')
 if(!points.length||points.length>5)throw Error('Approve 1–5 edited frames above first.')
 if(!Number.isFinite(strength)||strength<.5||strength>1.5)throw Error('Choose an edit strength from 0.5 to 1.5.')
 const seen=new Set()
 const frames=points.map(({time,file})=>{
  if(!file?.size||!Number.isFinite(time)||time<start||time>=start+seconds)
   throw Error('Check each edited still and its time inside the selected clip.')
  const frame=Math.min(Math.round((time-start)*24),seconds*24-1)
  if(seen.has(frame))throw Error('Choose distinct frames for each edit.')
  seen.add(frame)
  return {file,time:frame/24}
 })
 const prompt=[...new Set([direction.trim(),...points.map(p=>p.caption.trim())].filter(Boolean))].join(' ')
 if(!prompt||prompt.length>5000)throw Error('Describe the edit in 1–5,000 characters.')
 return {frames,prompt,edit_strength:strength}
}

function inline(file,max){
 return new Promise((ok,no)=>{
  const reader=new FileReader()
  reader.onload=()=>reader.result.length<=max?ok(reader.result):no(Error('Media exceeds the Shot Edit upload limit. Use a smaller file.'))
  reader.onerror=()=>no(Error('Could not read the selected media.'))
  reader.readAsDataURL(file)
 })
}
async function ratio(clip){
 const v=document.createElement('video'),url=URL.createObjectURL(clip)
 try{
  return await new Promise((ok,no)=>{
   v.onloadedmetadata=()=>v.videoHeight&&v.videoWidth?ok(v.videoWidth/v.videoHeight):v.onerror()
   v.onerror=()=>no(Error('Unable to inspect the prepared video.'))
   v.preload='metadata';v.src=url
  })
 }finally{v.removeAttribute('src');URL.revokeObjectURL(url)}
}
async function payload(clip,{frames,prompt,edit_strength},signal){
 const aspect=await ratio(clip),keyframes=[]
 for(const {file,time} of frames){
  signal.throwIfAborted()
  const image=await createImageBitmap(file)
  try{
   if(Math.abs(image.width/image.height/aspect-1)>.01)
    throw Error('The edited still at '+time.toFixed(2)+'s needs the same aspect ratio as the clip (within 1%).')
  }finally{image.close()}
  keyframes.push({time,image_uri:await inline(file,7000000)})
 }
 const body=JSON.stringify({video_uri:await inline(clip,15000000),keyframes,prompt,edit_strength})
 if(new Blob([body]).size>32*1024**2)throw Error('Use fewer or smaller edited frames to stay under 32 MB.')
 return body
}

const jobID=/^[A-Za-z0-9_-]{1,128}$/
export function resultURL(value){
 const url=new URL(value)
 if(url.protocol!=='https:'||url.username||url.password)throw Error('The result link is not a secure media URL.')
 return url.href
}
function delay(signal){
 return new Promise((ok,no)=>{
  const abort=()=>{clearTimeout(timer);no(Error('Stopped'))}
  const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);ok()},5500)
  signal.addEventListener('abort',abort,{once:true})
 })
}

export function setupShotEdit({root,read,cut,request,limited,save}){
 root.innerHTML=`
  <summary>Shot Edit · LTX</summary>
  <p>Render 5–10 seconds with the original motion and audio. Approve frames above. LTX receives the selected clip, approved edits and directions only. Billed separately by LTX.</p>
  <label>LTX API key<input id="ltxKey" type="password" autocomplete="off" spellcheck="false" maxlength="512" placeholder="Used once, never saved"></label>
  <label>Edit strength<input id="ltxStrength" type="number" min="0.5" max="1.5" step="0.1" value="1"></label>
  <button type="button" id="ltxSend">Render with LTX</button>
  <label>Job ID<input id="ltxJob" autocomplete="off" spellcheck="false" maxlength="128" placeholder="Paste an existing ID to resume"></label>
  <small>Keep this ID to check again after closing. Stopping checks does not cancel a render.</small>
  <div class="row"><button type="button" id="ltxCheck">Check job</button>
  <button type="button" id="ltxStop" hidden>Stop checking</button>
  <button type="button" id="ltxClear" class="link" hidden>New edit</button></div>
  <p id="ltxStatus" role="status"></p>
  <div id="ltxResult" hidden><video id="ltxMovie" playsinline controls preload="none"></video>
   <button type="button" id="ltxSave">Save MP4</button>
   <label>Private download link<input readonly id="ltxLink" autocomplete="off"></label>
  </div>`
 const el=id=>root.querySelector('#ltx'+id)
 const status=message=>el('Status').textContent=message
 let active,retry
 function controls(){
  const job=!!el('Job').value.trim()
  el('Key').disabled=el('Check').disabled=el('Job').readOnly=!!active
  el('Strength').disabled=!!active||!!retry||job
  el('Send').disabled=!!active||job
  el('Send').textContent=retry?'Retry original submission':'Render with LTX'
  el('Stop').hidden=!active
  el('Clear').hidden=!!active||(!retry&&!job)
 }
 function clearResult(){
  el('Result').hidden=true
  el('Movie').pause()
  el('Movie').removeAttribute('src')
  el('Link').value=''
 }
 function reset(){
  active?.abort()
  active=retry=null
  el('Job').value=el('Key').value=''
  el('Strength').value='1'
  clearResult();status('');controls()
 }
 function stop(){
  active?.abort()
  active=null
  el('Key').value=''
  if(retry)status('Submission uncertain. Retry the original request with the same key to avoid a duplicate.')
  else if(el('Job').value)status('Stopped checking. Keep your job ID to check later.')
  else status('Preparation stopped.')
  controls()
 }
 async function run(submit){
  if(active)return
  const key=el('Key').value.trim()
  let id=el('Job').value.trim()
  if(!/^[!-~]{1,512}$/.test(key))return status('Enter your LTX API key.')
  if(!submit&&!jobID.test(id))return status('Enter a valid LTX job ID.')
  if(submit&&id)return
  const controller=new AbortController(),{signal}=controller
  active=controller;controls()
  try{
   if(submit){
    if(limited())throw Error('Unlimited-only mode blocks paid Shot Edit submissions.')
    if(!retry){
     const input=read(),spec=shotSpec(input,el('Strength').valueAsNumber)
     status('Preparing the selected clip on this device…')
     const clip=await cut(input.file,input.start,input.seconds)
     signal.throwIfAborted()
     const body=await payload(clip,spec,signal)
     signal.throwIfAborted()
     if(!confirm('Send '+input.seconds+' seconds of video including audio, '+spec.frames.length+' edited still(s) and this instruction to LTX? This render uses LTX credits.\n\n'+spec.prompt))return status('No request sent.')
     retry={body,token:crypto.randomUUID()}
    }else if(!confirm('Retry the original LTX request using the same account and request ID? Later edits are excluded. LTX may bill if the first request did not reach it.'))return
    if(limited())throw Error('Unlimited-only mode blocks paid Shot Edit submissions.')
    status('Submitting to LTX…')
    el('Key').value=''
    const response=await request({...retry,key,signal})
    signal.throwIfAborted()
    if(!response.ok){
     if(response.status>=400&&response.status<500&&![408,409,429].includes(response.status))retry=null
     throw Error('Submission failed (HTTP '+response.status+'). Check your LTX key, balance and input.')
    }
    const data=await response.json()
    signal.throwIfAborted()
    if(!jobID.test(data?.id||''))throw Error('No valid job ID returned.')
    id=el('Job').value=data.id
    retry=null;controls()
   }
   clearResult()
   el('Key').value=''
   for(let attempt=0;attempt<120;attempt++){
    status('Checking job '+id+'…')
    if(submit||attempt)await delay(signal)
    signal.throwIfAborted()
    const response=await request({id,key,signal})
    if(!response.ok)throw Error('Could not check this job (HTTP '+response.status+').')
    const data=await response.json()
    signal.throwIfAborted()
    if(data.status==='completed'){
     const link=resultURL(data.result?.video_url)
     el('Link').value=el('Movie').src=link
     el('Result').hidden=false
     return status('Ready. Save the video before the private link expires.')
    }
    if(data.status==='failed')return status('LTX could not render this shot. Check your LTX account for details.')
    if(!['pending','processing'].includes(data.status))throw Error('Unknown LTX job state.')
    status(data.status==='pending'?'Waiting for LTX…':'LTX is editing the shot…')
   }
   status('Still processing. Check again with this job ID.')
  }catch(e){
   if(signal.aborted)return
   if(retry)status('Submission uncertain. Use the same LTX key and retry the original request to avoid a duplicate.')
   else if(id)status('Could not retrieve this job. Check again with the ID and LTX key.')
   else status(e.message)
  }finally{
   if(active===controller){active=null;controls()}
  }
 }
 el('Send').onclick=()=>run(true)
 el('Check').onclick=()=>run(false)
 el('Stop').onclick=stop
 el('Job').oninput=()=>{clearResult();controls()}
 el('Clear').onclick=()=>{
  if(confirm('Forget the current job or retry information? This does not cancel a submitted render.'))reset()
 }
 el('Save').onclick=async()=>{
  const link=el('Link').value
  el('Save').disabled=true
  try{
   const response=await fetch(link,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'})
   if(!response.ok)throw Error()
   const movie=await response.blob()
   if(!movie.size||link!==el('Link').value)throw Error()
   const saved=await save(movie,'Shot-Edit-'+Date.now()+'.mp4')
   if(window.Takechain&&!saved)throw Error()
   status('Video sent to downloads.')
  }catch{if(link===el('Link').value)status('Copy the private link and open it in a browser to download this video.')}
  finally{el('Save').disabled=false}
 }
 el('Link').onclick=()=>el('Link').select()
 root.ontoggle=()=>{if(!root.open)el('Key').value=''}
 controls()
 return {reset(){reset();root.open=false},hide(){if(active)stop();el('Key').value=''}}
}
