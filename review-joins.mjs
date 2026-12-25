import {beatList,dialogue} from './h3.mjs'
import {exitState,paragraphs} from './continuity.mjs'

// Local advice only. Long lines, deliberate holds and cuts remain editable.
export function scriptChecks(job,plan){
 const notes=plan.map(()=>[])
 const whole=job.promptMode==='whole'&&plan.length>1
 const scenes=whole?beatList(job.shots[0],plan.length)||(job.continuous&&paragraphs(job.shots[0],plan.length)):job.shots
 if(!scenes){
  notes[0].push('Every clip receives the whole story. Write shot prompts to place individual actions and dialogue.')
  return notes
 }
 const bodies=scenes.map(text=>text.split('\n').filter(l=>!/^(Summary|Sound|Score|Exit):/i.test(l)).join(' ').trim())
 const speakers=new Map()
 for(const [i,body] of bodies.entries()){
  if(!body)notes[i].push('No new action specified. Check where the movement should lead.')
  if(i&&body&&body===bodies[i-1])notes[i].push('Same action as the preceding clip. Check for an unintended replay.')
  if(job.continuous&&body&&i<plan.length-1&&!exitState(scenes[i]))
   notes[i].push('Add an Exit line describing the last visible pose and camera direction.')
  const speech=Array.from(dialogue(body).matchAll(/<d>\[[^\]]+\]\s*([^<]*)<\/d>/g),m=>m[1])
  const words=speech.join(' ').match(/[\p{L}\p{N}’'-]+/gu)?.length||0
  if(words>plan[i]*2.6)notes[i].push(words+' spoken words in '+plan[i]+'s. Check the time for pauses and reactions.')
  for(const [,actor,id] of body.matchAll(/(@[\w-]+)\s*\((S\d+)\)/g)){
   const role=job.refs.find(r=>r.tag===actor)?.role
   const owner=/^Character [A-C]$/.test(role)?role:actor
   if(speakers.has(id)&&speakers.get(id)!==owner)
    notes[i].push(id+' changed speakers. Check the voice assignment.')
   else speakers.set(id,owner)
  }
 }
 return notes
}

// Put both sides of every continuous join in the same visual review.
// Fill unused slots with board anchors and interior samples, in time order.
export function reviewSamples(job){
 const {durations,board=[]}=job
 const edges=[],inside=[]
 let offset=0
 for(const [i,seconds] of durations.entries()){
  const sample=t=>({number:i+1,sourceStart:offset+t-.005,seconds:.01})
  if(job.continuous&&durations.length>1){
   if(i)edges.push(sample(.5/24))
   if(i<durations.length-1)edges.push(sample(seconds-.5/24))
  }
  const points=board.filter(p=>p.clip===i)
  const times=points.length?points.map(p=>(p.frameIndex+.5)/24):[seconds*.15,seconds*.85]
  inside.push(...times.map(sample))
  offset+=seconds
 }
 const room=80-edges.length
 const selected=inside.length<=room?inside:Array.from({length:room},(_,i)=>inside[Math.round(i*(inside.length-1)/(room-1))])
 return [...edges,...selected].sort((a,b)=>a.sourceStart-b.sourceStart)
}

// Move the actual player, with no upload, second decode or extra media copy.
export function joinInspector(parent,player,plan){
 if(!player||!plan||plan.length<2)return
 const panel=document.createElement('details'),title=document.createElement('summary')
 panel.className='joinInspector'
 title.textContent='Review joins'
 const chooser=document.createElement('select')
 chooser.setAttribute('aria-label','Choose a clip boundary')
 let frames=0
 plan.slice(0,-1).forEach((seconds,i)=>{
  frames+=Math.round(seconds*24)
  const time=Math.floor(frames/1440)+':'+(frames/24%60).toFixed(2).padStart(5,'0')
  chooser.add(new Option('Clips '+(i+1)+' → '+(i+2)+' · '+time,String(frames)))
 })
 const tools=document.createElement('div'),message=document.createElement('small')
 message.setAttribute('role','status')
 const clear=()=>player.removeEventListener('timeupdate',pause)
 const pause=()=>{if(player.currentTime>=+chooser.value/24+1){player.pause();clear()}}
 player.addEventListener('pause',()=>{if(player.paused)clear()})
 function jump(side){
  clear()
  if(side)player.pause()
  message.textContent=''
  const t=+chooser.value/24
  player.currentTime=side?t+side*.5/24:Math.max(0,t-1)
  if(!side){
   player.addEventListener('timeupdate',pause)
   player.play().catch(()=>{clear();message.textContent='Press play to preview the join.'})
  }
 }
 for(const [text,side] of [['Last frame',-1],['Play join',0],['First frame',1]]){
  const b=document.createElement('button')
  b.textContent=text
  b.onclick=()=>jump(side)
  tools.append(b)
 }
 chooser.onchange=()=>jump(-1)
 panel.ontoggle=()=>{if(!panel.open)clear()}
 panel.append(title,chooser,tools,message)
 parent.append(panel)
}
