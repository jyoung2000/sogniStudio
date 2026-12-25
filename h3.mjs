// MiniMax H3 Context-IR. Keep the editable shots as plain text so that
// saved prompts, undo, library sync and history all carry the same cues.
export function beatList(text, count) {
  if (!/^Beat 1:[ \t]*/i.test(text)) return
  const parts = text.split(/^Beat (\d+):[ \t]*/gim)
  const beats = []
  for (let i=1; i<parts.length; i+=2) {
    if (+parts[i]!==beats.length+1 || !parts[i+1].trim())
      throw Error('Number the beats in order from 1 and give each an action.')
    beats.push(parts[i+1].trim())
  }
  if (beats.length!==count)
    throw Error('This prompt has '+beats.length+' beats. Use '+count+' for this duration or ask Screenwriter to improve it again.')
  return beats
}

// Only explicit voice cues become dialogue. A sign, brand name or subtitle
// in quotation marks must not give H3 an extra speaking part.
export function dialogue(text) {
  return text.replace(/(\(S\d+(?:,S\d+)*\)[^"\n“”<>]*?)\[([\p{L} -]+)\]\s*["“]([^"”\n]+)["”]/gu,
    (_,speaker,language,line)=>speaker+'<d>['+language+'] '+line+'</d>')
}

export function sceneParts(text) {
  const body=[], sound=[], score=[], synopsis=[]
  for (const line of text.split('\n')) {
    const cue=line.match(/^(Sound|Score|Summary):\s*(.+)$/i)
    if (!cue) body.push(line.replace(/^Exit:\s*/i,'At the end of this interval, match this visible state: '))
    else ({score,sound,summary:synopsis})[cue[1].toLowerCase()].push(cue[2].trim())
  }
  if(!body.join('').trim()) throw Error('Describe a visible action before Sound or Score.')
  return {
    synopsis:synopsis.join(' '),
    scene:dialogue(body.join('\n').trim()),
    sound:sound.join(' ')||'Natural ambience of the location with effects synchronized to the visible movements.',
    score:score.join(' ')||'N/A'
  }
}

export function basePrompt(text,style='',alignment='') {
  const {scene,sound,score}=sceneParts(text)
  return [alignment,'integrated_multimodal_description: [Shot 1] '+[style,scene].filter(Boolean).join(' '),
    'overall_soundscape: '+sound,'non_diegetic_music: '+score].filter(Boolean).join('\n\n')
}

// Imported jobs can already contain a complete prompt and custom bindings.
export function framePrompt(params,job) {
  const text=params.positivePrompt
  if (!/^minimax-h3-.*_(i2v|flf2v)(_|$)/.test(job.model) ||
      !params.referenceImage || params.keyframes?.length ||
      /integrated_multimodal_description:|subject_definitions:/i.test(text)) return text
  const last=!!params.referenceImageEnd
  // Sogni SDK 5.110 snaps single requests to the nearest 17-frame
  // step. The final visible picture is one frame before clip duration.
  const step=Math.round((Math.round(Number(params.duration)*24)-124)/17)
  const frames=params.duration==null?Number(params.frames):124+17*Math.max(0,Math.min(14,step))
  const end=(frames-1)/24
  if (last && !(end>0)) return text
  const labels=new Map([[job.params.referenceImage,'<Picture 1>']])
  if(last) labels.set(job.params.referenceImageEnd,'<Picture 2>')
  const scene=text.replace(/@[\w-]+/g,tag=>labels.get(tag)??tag)
  const alignment=last?
    'How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the '+end.toFixed(2)+'-second mark of the target video.':
    'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.'
  return basePrompt(scene,job.visualStyle?.direction,alignment)
}

export const roles={
  image:['Character A','Character B','Character C','Separate subject','Prop','Wardrobe','Setting','Composition','Visual style'],
  video:['Motion','Camera movement','Character and action','Scene structure'],
  audio:['Audio','Voice','Rhythm','Sound effects']
}
export function newImageRole(assets) {
  return roles.image.slice(0,3).find(role=>!assets.some(a=>a.kind==='image'&&a.role===role))||'Separate subject'
}

export function imageRole(role) {
  switch(role) {
    case 'Composition':return ['fully_preserved','crop, viewpoint, subject placement, silhouette and depth. Preserve the scene except for requested changes']
    case 'Visual style':return ['weak_reference','palette, contrast, medium, mark-making, edges and texture only. Keep the cast and layout of the target scene']
    case 'Setting':return ['fully_preserved','the location, layout and light direction only. Exclude incidental people']
    case 'Wardrobe':return ['attribute_transfer','garment cut, material and colors on the intended wearer. Keep the wearer’s own face']
    case 'Prop':return ['fully_preserved','the object’s shape, proportions, markings and materials only']
    case 'Separate subject':return ['fully_preserved','this distinct subject’s appearance and proportions, separate from every other subject']
    default:return ['fully_preserved','facial identity, hair and distinctive features across views. Use the specified wardrobe and action']
  }
}

export function videoRole(asset) {
  switch(asset.role) {
    case 'Camera movement':return 'camera path, framing changes and speed only. Keep the target cast, setting and action'
    case 'Motion':return 'body movement, trajectory and tempo only. Keep the target identity, wardrobe, camera and location'
    case 'Scene structure':return 'the sequence of cuts, framing and pacing only. Keep the target subjects and location'
    default:return (asset.timeline?'timing, camera movement and action':'the subject and action')+
      ' unless overridden by the assigned images or cast'
  }
}

export function audioRole(role) {
  return ({Voice:'voice timbre and cadence for the designated speaker, excluding the sample words',
    Rhythm:'rhythm and beat timing only', 'Sound effects':'the texture and timing of the indicated sound effect'})[role]||'the specified sound texture'
}
