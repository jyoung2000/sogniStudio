// Board times are local to a clip. Guard the trimmed movie as well as the SDK grid.
export function validateBoard(job, plan, requireFiles=true) {
 const board=job.board??[]
 if(!Array.isArray(board)||board.length>plan.length*8)throw Error('Invalid storyboard size.')
 if(!board.length)return []
 if(!/^minimax-h3-.*_r2v/.test(job.model)||job.mode&&job.mode!=='sequence')
  throw Error('Timed images need H3 Reference to video. Remove them or switch back.')
 const occupied=plan.map((_,i)=>new Set(i&&job.pin?[1]:[]))
 for(const point of board){
  const {clip,frameIndex,caption}=point||{}
  if(!Number.isInteger(clip)||!plan[clip])throw Error('A storyboard clip is outside the new duration. Move or remove it.')
  const name='Clip '+(clip+1)
  if(!Number.isInteger(frameIndex)||frameIndex<1||frameIndex>=24*plan[clip]-1)
   throw Error(name+' needs a time between its first and last frames.')
  if(occupied[clip].has(frameIndex))throw Error(name+' already has an image on this frame. Check previous-frame guidance.')
  occupied[clip].add(frameIndex)
  if(occupied[clip].size>8)throw Error(name+' exceeds eight images, including previous-frame guidance.')
  if(typeof caption!=='string'||!caption.trim()||caption.length>600||/[\r\n<>]/.test(caption))
   throw Error(name+' needs a one-line visual description up to 600 characters, without angle brackets.')
  for(const tag of caption.match(/@[\w-]+/g)||[]){
   if(!job.refs.some(a=>a.tag===tag||a.persona===tag))throw Error('Missing storyboard reference '+tag+'.')
  }
  if((requireFiles===true||requireFiles===clip)&&!(point.file?.size||point.file?.byteLength))throw Error(name+' needs an image. Upload or generate one, or remove this card.')
 }
 return [...board].sort((a,b)=>a.clip-b.clip||a.frameIndex-b.frameIndex)
}

export function boardPrompt(points,offset,replace) {
 const defs=[],retain=[],cues=[]
 let shot=1
 for(const [i,p] of points.entries()){
  const pic='<Picture '+(offset+i+1)+'>',caption=replace(p.caption.trim())
  const time=(p.frameIndex/24).toFixed(3)
  const cut=p.cut?'[Shot '+(++shot)+'] At 00:'+time.padStart(6,'0')+', the camera cuts to ':'At '+time+' seconds, show '
  defs.push(pic+' is the keyframe of [Shot '+shot+'], showing '+caption+'.')
  retain.push(pic+' ([Shot '+shot+'] keyframe): fully_preserved - match composition and pose.')
  cues.push(cut+caption+". The shot's keyframe corresponds to "+pic+'.')
 }
 return {defs,retain,cues}
}

export function directorNotes(settings,points=[]) {
 const {mode,creativity,camera,action,identity,continuity,reference,dialogue}=settings
 return [
  {Quick:'Keep the rewrite concise. Retain the user’s sequence of events.',
   Cinematic:'Motivate a lens choice, camera endpoint, depth, contrast and blocking from the emotional beat.',
   Precision:'Prioritize exact choreography. Specify who moves, contact, direction, prop ownership, timing and final pose. Avoid new events.',
   Studio:'Direct a cohesive sequence. Establish geography, build the intended dramatic beat, then resolve it. Track hands, eyelines and ownership across every cut.'}[mode],
  'Creative latitude: '+creativity+'. Camera: '+camera+'. Action detail: '+action+'. Identity: '+identity+
  '. Continuity: '+continuity+'. Reference priority: '+reference+'. Dialogue: '+dialogue+'.',
  'Keep voices tied to the designated speaker. Identity references govern appearance, wardrobe references govern clothing, and motion guides govern movement only. Never transfer a background person from a setting.',
  points.length?'Honor these anchors at their clip-local times. Describe what is visible without printing internal labels or inventing tags.':''
 ].filter(Boolean)
}
