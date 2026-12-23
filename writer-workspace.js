import {beatList} from './h3.mjs'
import {finishShots} from './screenwriter.js'
import {writerStore} from './local-data.js'
import {highlightReferences} from './prompt-references.js'
import {logEvent,copyText,logError} from './diagnostics.js'

const $=id=>document.getElementById(id)
const stages={prepare:'Preparing',references:'Reading references',draft:'Writing prompts',review:'Reviewing continuity',check:'Checking the draft',complete:'Prompts ready'}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))

function carousel(flash,use){
 const track=$('writerTrack')
 let selected=0,programmed=-1
 const cleanup=[]
 function select(i){
  selected=Math.max(0,Math.min(i,track.children.length-1))
  $('writerIndex').textContent=(selected+1)+' of '+track.children.length
  $('writerPrev').disabled=selected===0
  $('writerNext').disabled=selected===track.children.length-1
  Array.from(track.children).forEach((el,j)=>el.setAttribute('aria-current',String(j===selected)))
 }
 function go(i){
  select(i)
  const item=track.children[selected]
  if(item){track.scrollLeft=item.offsetLeft;programmed=track.scrollLeft}
 }
 $('writerPrev').onclick=()=>go(selected-1)
 $('writerNext').onclick=()=>go(selected+1)
 track.onscroll=()=>{
  if(track.scrollLeft===programmed)return
  programmed=-1
  if(track.children.length<2||track.scrollWidth<=track.clientWidth)return
  const end=track.scrollWidth-track.clientWidth-track.scrollLeft<2
  select(end?track.children.length-1:Math.round(track.scrollLeft/track.children[1].offsetLeft))
 }
 return (data,recovered=false)=>{
  cleanup.splice(0).forEach(disconnect=>disconnect())
  track.replaceChildren()
  $('useResults').hidden=!recovered
  $('useResults').onclick=data?()=>use(data):null
  $('writerResults').hidden=!data
  if(!data)return
  const {shots,lengths}=data
  let prompts=shots
  if(shots.length===1&&lengths.length>1){
   try{prompts=beatList(shots[0],lengths.length)||shots}catch{}
  }
  let start=0
  prompts.forEach((text,i)=>{
   const card=document.createElement('div'),head=document.createElement('div')
   const label=document.createElement('strong'),copy=document.createElement('button'),field=document.createElement('textarea')
   const seconds=prompts.length===1?lengths.reduce((a,b)=>a+b,0):lengths[i]
   const title=(prompts.length===1?'Prompt':'Shot '+(i+1))+(seconds?' · '+start+'–'+(start+seconds)+'s':'')
   start+=seconds||0
   label.textContent=title
   field.readOnly=true;field.value=text;field.rows=6;field.placeholder='Empty shot'
   field.setAttribute('aria-label','Screenwriter '+title)
   copy.textContent='Copy';copy.className='link';copy.hidden=!text
   copy.onclick=async()=>flash(await copyText(text,field)?'Prompt copied':'Select and copy the prompt.')
   head.className='spread';head.append(label,copy);card.append(head,field)
   track.append(card)
   cleanup.push(highlightReferences(field))
  })
  $('writerNav').hidden=prompts.length<2
  go(0)
 }
}

export function setupWorkspace({flash,use}){
 const show=carousel(flash,use),native=window.Takechain
 let scope='',serial=0,active,timer
 const saveError=()=>{logEvent('storage_error');flash('Draft storage unavailable. Copy your prompts before closing.')}
 function reset(){
  if(active)stop(false)
  serial++;scope=''
  $('writerProgress').hidden=true
  show()
 }
 function dismiss(){
  if(active)return
  serial++
  show()
  $('writerProgress').hidden=true
  if(scope)writerStore(scope).remove('latest').catch(saveError)
 }
 $('discardResults').onclick=dismiss
 function start(operation){
  active=operation
  const tick=()=>$('writerElapsed').textContent=Math.max(0,Math.floor((Date.now()-operation.time)/1000))+'s'
  clearInterval(timer);tick();timer=setInterval(tick,1000)
  $('writerProgress').hidden=false
  $('writerBackground').textContent=''
  $('writerMeter').value=0
  $('writerMeter').max=operation.studio?5:4
 }
 function stage(name){
  if(!active||active.step===name)return
  active.step=name
  $('writerStage').textContent=stages[name]
  $('writerMeter').value=Object.keys(stages).filter(s=>active.studio||s!=='review').indexOf(name)
  if(name!=='prepare'&&name!=='complete')logEvent(name)
  if(active.service)native.progress('Screenwriter · '+stages[name])
 }
 function stop(success){
  if(!active)return
  clearInterval(timer)
  if(!success){
   $('writerProgress').hidden=true
   logEvent('writer_failed')
  }
  $('writerBackground').textContent=''
  if(active.service)native.endWriter(active.id,success)
  active=null
 }
 async function finish(shots,recovered=false){
  const {lengths,time,media}=active
  const latest={shots,lengths,media}
  show(latest,recovered)
  stage('complete')
  logEvent('complete',shots.length,Date.now()-time)
  if(scope)await writerStore(scope).set('latest',latest).catch(saveError)
 }
 async function poll(job,key){
  let failures=0
  while(active===job){
   let response
   try{
    response=await fetch('/writer-result',{headers:{'x-takechain':'1','x-writer-id':job.id,'api-key':key},cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000)})
    failures=0
   }catch{
    if(++failures>5)throw Error('Lost connection to Docker. Reopen to check for your draft.')
    logEvent('reconnect')
    await wait(2000)
    continue
   }
   if(active!==job)break
   const result=await response.json()
   if(response.status===202){
    stage(result.stage==='review'?'review':'draft')
    await wait(1200)
    continue
   }
   job.terminal=true
   if(!response.ok)throw Error(response.status===404?'Draft expired or Docker restarted.':result.error||'Screenwriter failed.')
   return result.shots
  }
  throw Error('Account changed.')
 }
 async function forget(job){
  if(!job.store||!job.terminal)return
  try{
   if((await job.store.get('pending'))?.id===job.id)await job.store.remove('pending')
  }catch{logEvent('storage_error')}
 }
 function begin({key,lengths,studio,count,refs,media}){
  if(active)throw Error('Screenwriter is already running.')
  serial++
  const job={id:crypto.randomUUID(),time:Date.now(),lengths,studio,media}
  if(native?.beginWriter){
   if(!native.beginWriter(job.id))throw Error('Could not start Screenwriter in the background. Reopen the app and retry.')
   job.service=true
  }
  start(job)
  logEvent('prepare',count,refs,studio?2:1)
  stage('prepare')
  if(job.service)$('writerBackground').textContent='Running on this phone. You can leave the app.'
  return {
   stage,finish,bindProfile(profile){scope=profile},
   async end(ok){if(active===job)stop(ok);await forget(job)},
   prepare(validation,review){
    return async(url,init)=>{
     stage('draft')
     if(native||!scope)return fetch(url,init)
     job.store=writerStore(scope)
     const ticket={id:job.id,time:job.time,studio,lengths,media,validation}
     try{await job.store.set('pending',ticket)}catch{
      job.store=null
      saveError()
      return fetch(url,init)
     }
     const response=await fetch(url,{...init,headers:{...init.headers,'x-writer-id':job.id,'x-writer-review':review?'1':'0'}})
     if(response.headers.get('X-Writer-Job')!=='1'){
      job.terminal=true
      return response
     }
     this.reviewed=true
     $('writerBackground').textContent='Running in Docker. You can close this tab.'
     const shots=await poll(job,key)
     return Response.json({choices:[{message:{content:JSON.stringify({shots})}}]})
    }
   }
  }
 }
 async function restore(profile,key){
  if(!profile||!key||active)return
  scope=profile
  const token=++serial,store=writerStore(scope)
  try{
   const [latest,pending]=await Promise.all([store.get('latest'),store.get('pending')])
   if(token!==serial)return
   if(latest)show(latest,true)
   if(!pending||native)return
   const job={...pending,store}
   start(job);stage('draft')
   $('assistant').open=true
   $('writerBackground').textContent='Reconnected to Docker'
   try{
    const result=await poll(job,key)
    if(token!==serial)return
    stage('check')
    const shots=finishShots(result,job.validation)
    await finish(shots,true)
    if(token!==serial)return
    logEvent('recovered')
    $('writerStatus').textContent='Recovered prompts below. Your editor is unchanged.'
    stop(true)
   }catch(e){
    if(token!==serial)return
    logError(e)
    $('writerStatus').textContent=e.message
    stop(false)
   }finally{await forget(job)}
  }catch{logEvent('storage_error')}
 }
 return {restore,begin,reset,dismiss}
}
