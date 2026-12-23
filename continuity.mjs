// The H3 variants share a size grid. Never send a frame to a text-only endpoint.
const textModels=new Set([
 'minimax-h3-fastvideo-int8_t2v_turbo','minimax-h3-fastvideo-int8_t2v_turbo_2stage',
 'minimax-h3-fl2va-fp8_t2v','minimax-h3-fl2va-fp8_t2v_balanced','minimax-h3-fl2va-fp8_t2v_turbo'
])
export const isTextSequence=id=>textModels.has(id)
export const continuationModel=j=>j.continuous===true&&isTextSequence(j.model)?
 j.model.replace('_t2v','_i2v'):j.model
export const frameCount=seconds=>124+17*Math.max(0,Math.ceil((24*seconds-124)/17))
// Skip the repeated anchor and (for R2V) its one pre-roll frame only when
// there are surplus frames. Use the same window for export and next anchor.
export function timeline(j,plan){
 const duplicate=isTextSequence(j.model)?1:j.pin?2:0
 return plan.map((seconds,i)=>j.continuous===true&&i?
  Math.min(duplicate,frameCount(seconds)-24*seconds):0)
}

export const takeDirection='Direct one uninterrupted take. No establishing shot after the first beat. No fade, cut, pause or camera reset unless requested. End each nonfinal scene with a short sentence describing the exact pose, prop positions, motion vector and camera movement still underway. Open the next scene a fraction of a second later. Preserve lens, lighting, ambient bed, musical tempo and voice across boundaries. Resolve the action only once, at the end.'

function exitState(text){
 const lines=text.split('\n').filter(l=>!/^(Sound|Summary|Score):/i.test(l))
 const last=lines.join(' ').trim().split(/(?<=[.!?])\s+/).at(-1)
 return last&&last.length<=320&&!/["“”]|<\/?d>|\(S\d+\)/i.test(last)?last:''
}
// An unnumbered paragraph per clip is also a timed draft. Don't split
// arbitrary sentences, quotes or the sound cues of a single scene.
function paragraphs(text,count){
 const parts=text.trim().split(/\n\s*\n/).map(s=>s.trim())
 if(parts.length===count&&parts.every(s=>!/^(Summary|Sound|Score):/i.test(s)&&
   (s.match(/["“”]/g)||[]).length%2===0))return parts
}
export function continuousAction(j,i,plan,beats){
 const start=plan.slice(0,i).reduce((a,b)=>a+b,0),end=start+plan[i]
 const total=plan.reduce((a,b)=>a+b,0),last=i===plan.length-1
 const scenes=beats||(j.promptMode==='whole'?paragraphs(j.shots[0],plan.length):j.shots)
 const previous=scenes&&i&&scenes[i-1]?exitState(scenes[i-1]):''
 const opening=i?'Already in motion. Continue immediately with the same velocity, eyeline, grips, camera path, lens and light. Keep ambience, voice and score flowing without restarting.':'Begin one uninterrupted take.'
 const closing=last?'Resolve the final action.':'Stay in motion through the last frame. No fade, stop or conclusion.'
 const direction=[`Seconds ${start}–${end} of ${total}.`,opening,previous&&'Initial state only, do not replay: '+previous,closing].filter(Boolean)
 if(scenes){
  // Inherit explicit audio direction when a later beat omits it.
  for(const cue of ['Sound','Score']){
   const pattern=new RegExp('^'+cue+':.+','im')
   if(!pattern.test(scenes[i])){
    const inherited=scenes.slice(0,i).reverse().map(s=>s.match(pattern)?.[0]).find(Boolean)
    if(inherited)direction.push(inherited)
   }
  }
  direction.push(scenes[i]||'Advance the ongoing movement from the visible frame without repeating dialogue or previous actions.')
 }else{
  const progress=i===0?'Start the action.':last?'Finish the remaining action.':i*2<plan.length?'Develop the action.':'Advance toward the ending.'
  direction.push(progress+' Render only this interval of the following story. Speak each line once at its matching action.\n'+j.shots[0])
 }
 return direction.join('\n')
}
