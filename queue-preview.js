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
    image.src=await videoFrame(tile.dataset.src)
    tile.prepend(image)
   }catch{
    // A missing/unsupported frame must not block the rest of the queue.
    tile.classList.add('noFrame')
   }
  }
 }finally{decoding=false}
}

async function videoFrame(src){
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
    video.currentTime=Math.min(1,seconds*.2)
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

function play(tile){
 const dialog=document.getElementById('queuePlayer')
 const video=dialog.querySelector('video')
 dialog.querySelector('strong').textContent='Job '+tile.dataset.job
 dialog.querySelector('p').hidden=true
 video.onerror=()=>{dialog.querySelector('p').hidden=false}
 video.src=tile.dataset.src
 dialog.onclose=()=>{
  video.onerror=null
  video.pause()
  video.removeAttribute('src')
  video.load()
 }
 dialog.showModal()
 void video.play().catch(()=>{}) // Native controls remain available if playback needs another tap.
}

export function videoTile(id,src){
 const tile=document.createElement('button')
 tile.type='button'
 tile.className='queueThumb'
 tile.dataset.src=src
 tile.dataset.job=id
 tile.setAttribute('aria-label','Play completed video for job '+id)
 tile.setAttribute('aria-haspopup','dialog')
 tile.onclick=()=>play(tile)
 observer.observe(tile)
 return tile
}

export function releaseTile(tile){
 if(!tile)return
 observer.unobserve(tile)
 nearby.delete(tile)
}
