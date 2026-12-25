import {localPlan} from './web/stitch.js'

export function setupLocalJoin({lock,readMetadata,join,show,save,mobile}){
 const $=id=>document.getElementById(id)
 const picker=$('local'),order=$('localOrder'),start=$('join'),stop=$('stopJoin')
 let clips=[],revision=0,active
 const report=text=>$('localStatus').textContent=text
 function time(seconds){
  const ticks=Math.round(seconds*100)
  return Math.floor(ticks/6000)+':'+(ticks%6000/100).toFixed(2).padStart(5,'0')
 }
 function list(){
  order.replaceChildren()
  $('localOptions').hidden=clips.length<2
  for(const [i,{file,seconds}] of clips.entries()){
   const row=document.createElement('li'),label=document.createElement('span')
   label.textContent=(i+1)+'. '+file.name
   const length=document.createElement('small')
   length.textContent=time(seconds)
   label.append(length)
   row.append(label)
   for(const [icon,title,delta] of [['↑','Move earlier',-1],['↓','Move later',1],['×','Remove',0]]){
    const b=document.createElement('button')
    b.textContent=icon
    b.setAttribute('aria-label',title+' · '+file.name)
    b.disabled=!clips[i+delta]
    b.onclick=()=>{
     if(active)return
     const [moved]=clips.splice(i,1)
     if(delta)clips.splice(i+delta,0,moved)
     list()
     const next=order.children[Math.min(i+delta,clips.length-1)]
     ;(next?.querySelector('button:enabled')||picker).focus()
    }
    row.append(b)
   }
   order.append(row)
  }
  start.disabled=true
  if(!clips.length)return report('')
  try{
   const plan=localPlan(clips.map(c=>c.seconds))
   report(time(plan.reduce((a,b)=>a+b,0))+' total · 24 fps · H.264 + AAC')
   start.disabled=false
  }catch(e){report(e.message)}
 }
 picker.onchange=async()=>{
  const token=++revision
  const files=[...picker.files].sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true}))
  picker.value=''
  if(!files.length)return
  clips=[]
  list()
  if(files.length>40)return report('Choose up to 40 MP4s.')
  const entries=[]
  try{
   for(const file of files){
    report('Reading clip '+(entries.length+1)+' of '+files.length+'…')
    const {movieSeconds}=await readMetadata(file)
    if(token!==revision)return
    if(!Number.isFinite(movieSeconds)||movieSeconds<.25||movieSeconds>600.02)
     return report(file.name+' needs a readable MP4 duration between 0.25 seconds and 10 minutes.')
    entries.push({file,seconds:movieSeconds})
   }
   clips=entries
   list()
  }catch{if(token===revision)report('Could not read these clips. Choose readable MP4 files.')}
 }
 stop.onclick=()=>active?.abort()
 start.onclick=()=>lock(async()=>{
  const transition=$('localTransition').value
  const plan=localPlan(clips.map(c=>c.seconds))
  const controller=active=new AbortController()
  start.hidden=true
  stop.hidden=false
  try{
   const movie=await join(clips.map(c=>c.file),plan,{
    signal:controller.signal,smooth:transition!=='cut',continuous:transition==='match',local:true,report
   })
   controller.signal.throwIfAborted()
   stop.hidden=true
   const name='Local-'+Date.now()
   show(movie,name,'output',plan)
   $('emptyGallery').hidden=true
   const saved=mobile&&await save(movie,name+'.mp4')
   report(saved?'Saved to Movies/Takechain.':'Export ready in Studio exports.')
   $('preview').scrollIntoView({block:'center'})
  }catch(e){
   if(controller.signal.aborted)report('Export canceled. Your clip order is unchanged.')
   else {report(e.message);throw e}
  }finally{
   active=null
   stop.hidden=true
   start.hidden=false
  }
 })
}
