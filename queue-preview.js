// Reuse the gallery's local URL. Only decode nearby results, one at a time,
// and keep just a small JPEG when the transient video element is released.
const nearby=new Set()
let decoding=false
const observer=new IntersectionObserver(entries=>{
 for(const {target,isIntersecting} of entries){
  if(isIntersecting)nearby.add(target)
  else nearby.delete(target)
 }
 void drain()
},{rootMargin:'180px 0px'})

async function drain(){
 if(decoding)return
 decoding=true
 try{
  while(nearby.size){
   const tile=nearby.values().next().value
   nearby.delete(tile)
   if(!tile.isConnected)continue
   observer.unobserve(tile)
   try{
    const image=new Image()
    image.alt=''
    image.src=await videoFrame(tile.dataset.src,Number(tile.dataset.start)||0)
    tile.prepend(image)
   }catch{
    // A missing/unsupported frame must not block the rest of the queue.
    tile.classList.add('noFrame')
   }
  }
 }finally{decoding=false}
}

async function videoFrame(src,start){
 const video=document.createElement('video')
 video.muted=true
 video.playsInline=true
 video.preload='metadata'
 let timer
 try{
  await new Promise((resolve,reject)=>{
   timer=setTimeout(reject,12000)
   video.onerror=reject
   video.onloadedmetadata=()=>{
    const seconds=Number.isFinite(video.duration)?video.duration:1
    video.currentTime=start+Math.min(1,seconds*.2)
   }
   video.onseeked=resolve
   video.src=src
  })
  const w=video.videoWidth,h=video.videoHeight
  if(!w||!h)throw Error('No video frame')
  const canvas=document.createElement('canvas'),scale=Math.min(1,360/Math.max(w,h))
  canvas.width=Math.max(1,Math.round(w*scale))
  canvas.height=Math.max(1,Math.round(h*scale))
  canvas.getContext('2d').drawImage(video,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/jpeg',.84)
 }finally{
  clearTimeout(timer)
  video.onseeked=video.onerror=video.onloadedmetadata=null
  video.removeAttribute('src')
  video.load()
 }
}

function play(tile,{image=false,label,range,download}={}){
 const dialog=document.getElementById('queuePlayer')
 const media=dialog.querySelector(image?'img':'video')
 const save=document.getElementById('queueSave')
 dialog.querySelector('strong').textContent=label
 dialog.querySelector('video').hidden=image
 dialog.querySelector('img').hidden=!image
 dialog.querySelector('p').hidden=true
 save.hidden=!download
 save.onclick=download||null
 media.onerror=()=>{dialog.querySelector('p').hidden=false}
 if(image)media.alt=label
 // Previous releases discarded individual clips. Use their actual time
 // boundaries in the joined export and keep seeks within the selected shot.
 if(range){
  const {start,end}=range
  media.onloadedmetadata=()=>{media.currentTime=start}
  media.onseeking=()=>{
   if(media.currentTime<start||media.currentTime>end)media.currentTime=start
  }
  media.ontimeupdate=()=>{
   if(media.currentTime>=end){
    media.pause()
    media.currentTime=end-1/24
   }
  }
  media.onplay=()=>{if(media.currentTime>=end-.05)media.currentTime=start}
 }
 media.src=tile.dataset.src+(range?'#t='+range.start+','+range.end:'')
 dialog.onclose=()=>{
  save.onclick=null
  media.onerror=media.onloadedmetadata=media.onseeking=media.ontimeupdate=media.onplay=null
  if(!image)media.pause()
  media.removeAttribute('src')
  if(!image)media.load()
 }
 dialog.showModal()
 if(!image)void media.play().catch(()=>{})
}

function previewTile(id,src,options){
 const tile=document.createElement('button')
 tile.type='button'
 tile.className='queueThumb'
 tile.dataset.src=src
 tile.dataset.job=id
 tile.setAttribute('aria-label',(options.image?'View image for ':'Play ')+options.label)
 tile.setAttribute('aria-haspopup','dialog')
 tile.onclick=()=>play(tile,options)
 return tile
}

export function videoTile(id,src,options={label:'Job '+id}){
 const tile=previewTile(id,src,options)
 if(options.range)tile.dataset.start=options.range.start
 observer.observe(tile)
 return tile
}

export function imageTile(id,src){
 const tile=previewTile(id,src,{label:'Job '+id,image:true})
 tile.classList.add('imageThumb')
 const image=new Image()
 image.loading='lazy'
 image.alt=''
 image.onerror=()=>{tile.textContent='View image'}
 image.src=src
 tile.append(image)
 return tile
}

export function releaseTile(tile){
 if(!tile)return
 observer.unobserve(tile)
 nearby.delete(tile)
}

const shotsByJob=new Map()
function releaseShot(entry){
 releaseTile(entry.tile)
 if(entry.blob)URL.revokeObjectURL(entry.tile.dataset.src)
}
export function releaseShots(present){
 for(const [uid,entries] of shotsByJob)if(!present.has(uid)){
  entries.forEach(releaseShot)
  shotsByJob.delete(uid)
 }
}

function shotPreview(job,index,start,seconds,output,mobile,save){
 const blob=mobile?job.files?.[index]:null
 const fromMovie=!!output&&(mobile?!blob:!job.shotFiles)
 let entries=shotsByJob.get(job.uid)
 if(!entries)shotsByJob.set(job.uid,entries=[])
 const existing=entries[index]
 if(existing?.fromMovie===fromMovie)return existing.tile
 if(existing)releaseShot(existing)
 const src=fromMovie?output:mobile?URL.createObjectURL(blob):'/shot/'+job.uid+'/'+index
 const label='Job '+job.id+' · Shot '+(index+1)+' of '+job.shots.length
 const filename='Takechain-'+job.uid+'-shot-'+(index+1)+'.mp4'
 const download=()=>{
  if(mobile)return save(blob,filename,true)
  const a=document.createElement('a')
  a.href=src;a.download=filename;a.click()
 }
 const tile=videoTile(job.id,src,{label,range:fromMovie?{start,end:start+seconds}:null,download:fromMovie?null:download})
 entries[index]={tile,blob,fromMovie}
 return tile
}

export function shotList(job,plan,output,mobile,save){
 const grid=document.createElement('ol')
 grid.className='shotList'
 grid.setAttribute('aria-label','Job '+job.id+' shots')
 let start=0
 for(const [i,seconds] of plan.entries()){
  const row=document.createElement('li'),label=document.createElement('span')
  label.textContent='Shot '+(i+1)+' · '+seconds+'s'
  const ready=i<job.completed&&(mobile?job.files?.[i]||output:job.state!=='Done'||job.shotFiles||output)
  if(ready){
   const tile=shotPreview(job,i,start,seconds,output,mobile,save)
   row.append(tile)
  }else{
   const state=document.createElement('span')
   state.className='shotState'
   const current=i===job.completed
   const live=current&&(job.state==='Generating'||job.state.startsWith('Shot '))
   if(live){
    state.classList.add('live')
    state.textContent=Number.isFinite(job.percent)?Math.round(job.percent)+'%':'Rendering'
   }else if(i<job.completed)state.textContent='Unavailable'
   else if(job.state==='Canceled')state.textContent='Canceled'
   else if(current&&['Paused','Interrupted','Stopped'].includes(job.state))state.textContent=job.state
   else state.textContent='Waiting'
   row.append(state)
  }
  row.append(label)
  grid.append(row)
  start+=seconds
 }
 return grid
}
