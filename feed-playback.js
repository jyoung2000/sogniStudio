// Coordinate playback across the two scrolling feeds. Queue, editor and
// review-dialog playback remain explicit user actions.
export function setupFeedPlayback(gallery,history,nav){
 const nearby=new Set()
 const feeds=[gallery,history]
 let current=null,source='',manual=false,frame=0
 function select(video,byHand=false){
  if(current&&current!==video)current.pause()
  current=video
  source=video?.src||''
  manual=byHand
  if(!video||byHand)return
  video.muted=true
  video.playsInline=true
  // A browser may block autoplay. Keep its play button usable and don't
  // retry every animation frame, or undo a pause while this clip is in view.
  video.play().catch(()=>{})
 }
 function update(){
  frame=0
  if(document.hidden)return select(null)
  if(current?.isConnected&&document.fullscreenElement===current)return
  const bar=nav.getBoundingClientRect()
  const bottom=bar.width>bar.height?Math.min(innerHeight,bar.top||innerHeight):innerHeight
  let best=null,distance=Infinity
  for(const v of nearby){
   if(!v.isConnected||!v.hasAttribute('src')||v.error)continue
   const r=v.getBoundingClientRect()
   const visible=Math.min(bottom,r.bottom)-Math.max(0,r.top)
   if(!r.width||!r.height||visible<Math.min(bottom,r.height)*0.5)continue
   if(manual&&v===current&&source===v.src)return
   const d=Math.abs((r.top+r.bottom-bottom)/2)
   if(d<distance){best=v;distance=d}
  }
  if(best!==current||best&&source!==best.src)select(best)
 }
 function schedule(){
  if(!frame)frame=requestAnimationFrame(update)
 }
 // Avoid measuring every video in a long gallery on every scroll.
 const observer=window.IntersectionObserver&&new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries){
   if(isIntersecting&&target.isConnected)nearby.add(target)
   else nearby.delete(target)
  }
  schedule()
 },{rootMargin:'100px'})
 function track(node,added){
  if(node.nodeType!==1)return
  for(const video of node.matches('video')?[node]:node.querySelectorAll('video')){
   if(added){
    if(observer)observer.observe(video)
    else nearby.add(video)
   }else if(!feeds.some(feed=>feed.contains(video))){
    observer?.unobserve(video)
    nearby.delete(video)
    if(video===current)select(null)
   }
  }
 }
 const changes=new MutationObserver(records=>{
  for(const record of records){
   for(const node of record.removedNodes)track(node,false)
   for(const node of record.addedNodes)track(node,true)
  }
  schedule()
 })
 for(const feed of feeds){
  track(feed,true)
  changes.observe(feed,{childList:true,subtree:true,attributes:true,attributeFilter:['src','hidden']})
  feed.addEventListener('play',({target:v})=>{
   if(v.tagName!=='VIDEO'||v.paused)return
   if(document.hidden||!v.getClientRects().length){v.pause();return}
   if(current!==v){nearby.add(v);select(v,true)}
  },true)
  feed.addEventListener('loadedmetadata',schedule,true)
  feed.addEventListener('load',schedule,true)
 }
 window.addEventListener('scroll',schedule,{passive:true})
 window.addEventListener('resize',schedule)
 window.addEventListener('pagehide',()=>select(null))
 window.addEventListener('pageshow',schedule)
 document.addEventListener('fullscreenchange',schedule)
 document.addEventListener('visibilitychange',()=>document.hidden?select(null):schedule())
 return ()=>{select(null);schedule()}
}
