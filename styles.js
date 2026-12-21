// A style is a separate piece of prompt direction. It never rewrites a draft,
// and it requires no Screenwriter request. Freeze the wording with each job.
import {visualStep} from './engine.mjs'
const $=id=>document.getElementById(id)
const presets=[
  ['none','No preset',''],
  ['film','Cinematic','35 mm film, amber highlights, cool shaded areas, soft halation and fine grain.'],
  ['natural','Natural','True-to-life colors, soft daylight, realistic textures and gentle contrast.'],
  ['neon','Neon nights','Electric magenta and cyan lighting, glossy reflections and inky shadows.'],
  ['anime','Anime','Hand-drawn animation, precise outlines, clean cel shading and luminous skies.'],
  ['watercolor','Watercolor','Translucent washes, broken pigment edges and lightly textured watercolor paper.'],
  ['mono','Film noir','Black and white, sculpted light, dark silhouettes and sharp diagonal shadows.'],
  ['retro','Vintage','Faded print colors, soft focus, warm midtones and the grain of an old photograph.'],
  ['comic','Comic ink','Bold black contours, offset color blocks and printed halftone shadows.'],
  ['clay','Clay','Dimensional miniature sets, softly modeled clay and subtle fingerprints.'],
  ['pastel','Pastel','Powdery lavender, peach and mint, low contrast, diffuse glow and matte surfaces.'],
  ['pixel','Pixel art','Crisp square pixels, limited color ramps and carefully dithered gradients.']
]
const strengths={
  Subtle:'Use a light touch of',
  Balanced:'Use',
  Bold:'Strongly emphasize'
}
const presetFor=id=>presets.find(p=>p[0]===id)||presets[0]
const keyFor=id=>'takechain.preset.v1.'+id
export const originalPrompt=id=>presetFor(id)[2]
export function defaultPrompt(id){
  if(!originalPrompt(id))return
  try{return localStorage.getItem(keyFor(id))||undefined}catch{return}
}
export function saveDefault(id,text){
  if(!originalPrompt(id))throw Error('Choose a preset first.')
  const basePrompt=text.trim()
  styleSnapshot({preset:id,basePrompt})
  if(basePrompt===originalPrompt(id))localStorage.removeItem(keyFor(id))
  else localStorage.setItem(keyFor(id),basePrompt)
}
const strengthFor=value=>Object.hasOwn(strengths,value)?value:'Balanced'
const mentionWarning='Keep @mentions in the scene prompt. Remove references from custom style direction.'
export function styleTitle(presetId){return presetFor(presetId)[1]}
export function styleSnapshot(payload={},customName=payload?.customName){
  const [preset,title,standard]=presetFor(payload?.preset)
  const base=payload?.basePrompt
  if(base!==undefined&&(!standard||typeof base!=='string'||!base.trim()||base.length>600||/@|<[^>]+>|:\/\/|\b(?:data|blob):|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(base)))
    throw Error('Use 1–600 characters of plain style text without tags, links or mentions.')
  const look=base===undefined?standard:base.trim().replace(/\s+/g,' ')
  const strength=strengthFor(payload?.strength)
  const notes=typeof payload?.notes==='string'?payload.notes:''
  const custom=notes.trim().replace(/\s+/g,' ')
  if(!look&&!custom)return
  if(/@[\w-]+/.test(custom))throw Error(mentionWarning)
  const savedName=typeof customName==='string'?customName.trim():''
  const name=savedName||(look?title:'Custom')
  const direction=strengths[strength]+' this visual style — '+[look,custom].filter(Boolean).join(' ')
  // Only generated direction is normalized. Keep the author's editable layout.
  return {preset,name,strength,notes,direction,...(base!==undefined?{basePrompt:base}:{}),...(savedName?{customName:savedName}:{})}
}
export function styleControls(onPaint=()=>{},bike){
  let basePrompt
  let preset='none',strength='Balanced',customName='',originalNotes=''
  const notes=$('visualNotes'),toggle=$('styleTab'),editor=$('styleEditor')
  function read(){
    if($('visualStyle').hidden)return
    // Textarea values normalize CRLF on assignment. Preserve imported notes
    // exactly until the first actual edit, including changes to spacing.
    if(notes.value!==originalNotes.replace(/\r\n?/g,'\n')){
      customName=''
      originalNotes=notes.value
    }
    return styleSnapshot({preset,strength,notes:originalNotes,customName,basePrompt})
  }
  function paint(){
    let selection,warning
    try{selection=read()}catch(err){warning=err.message}
    for(const b of $('looks').children){
      const id=b.dataset.look
      b.setAttribute('aria-pressed',id===preset)
      const base=id===preset?basePrompt:defaultPrompt(id)
      const value=id===preset?selection:undefined
      bike?.paint(b.firstChild,value||{preset:id,basePrompt:base})
    }
    $('editPreset').hidden=preset==='none'
    $('editPreset').textContent='Edit '+styleTitle(preset)+' prompt'
    for(const b of $('strengths').children)b.setAttribute('aria-pressed',b.textContent===strength)
    const scope=$('mode').value==='sequence'?'all shots':$('mode').value==='workflow'?'visual prompts':$('kind').value
    $('styleSummary').hidden=!editor.hidden||!selection
    $('editStyle').textContent=selection?[selection.name,selection.strength].join(' · '):''
    $('styleChoice').hidden=!$('styleSummary').hidden
    $('styleChoice').textContent=editor.hidden?(warning?'Check style':'Choose a look'):'Done'
    notes.setAttribute('aria-invalid',String(!!warning))
    $('stylePreview').textContent=warning||selection?.direction||'Select a look or describe your own. You can also combine both.'
    $('styleScope').textContent=$('mode').value==='workflow'
      ?'Adds direction to supported image and video steps with a written prompt. Your workflow JSON stays editable.'
      :'Adds direction to '+(scope==='all shots'?'every shot':'the prompt')+' at render time. Your original text stays editable.'
    onPaint(selection)
  }
  function expand(open,scroll=false){
    editor.hidden=!open
    toggle.setAttribute('aria-expanded',String(open))
    paint()
    if(scroll)$('visualStyle').scrollIntoView({block:'start'})
  }
  function sync(){
    const mode=$('mode').value
    let enabled=mode==='sequence'||(mode==='single'&&['image','video'].includes($('kind').value))
    if(mode==='workflow'){
      try{enabled=JSON.parse($('plan').value)?.input?.steps?.some(visualStep)}catch{enabled=false}
    }
    $('visualStyle').hidden=!enabled
    expand(false)
  }
  function restore(saved){
    preset=presetFor(saved?.preset)[0]
    basePrompt=saved?.basePrompt
    strength=strengthFor(saved?.strength)
    customName=saved?.customName||''
    originalNotes=typeof saved?.notes==='string'?saved.notes:''
    notes.value=originalNotes
    paint()
  }
  for(const [id,name] of presets){
    const card=document.createElement('button'),tile=document.createElement('span')
    tile.setAttribute('aria-hidden','true')
    card.dataset.look=id
    card.append(tile,name)
    card.onclick=()=>{
      const next=defaultPrompt(id)
      if(preset!==id||next!==basePrompt)customName=''
      preset=id;basePrompt=next;paint()
    }
    $('looks').append(card)
  }
  for(const b of $('strengths').children)b.onclick=()=>{
    if(strength!==b.textContent)customName=''
    strength=b.textContent;paint()
  }
  function refreshDefault(id,apply=false){
    if(id===preset&&(apply||!customName)){
      basePrompt=defaultPrompt(preset)
      customName=''
    }
    paint()
  }
  $('editPreset').onclick=()=>bike?.open({preset,basePrompt:defaultPrompt(preset)},styleTitle(preset),()=>refreshDefault(preset,true))
  toggle.onclick=()=>expand(editor.hidden,true)
  notes.oninput=paint
  $('resetStyle').onclick=$('clearStyle').onclick=()=>restore()
  $('editStyle').onclick=()=>expand(true,true)
  $('applyStyle').onclick=()=>{
    if(notes.getAttribute('aria-invalid')==='true'){notes.focus();return}
    expand(false)
    $('promptTitle').focus({preventScroll:true})
    $('director').scrollIntoView({block:'center'})
  }
  $('plan').addEventListener('input',sync)
  return {sync,restore,refreshDefault,prompt:()=>expand(false),snapshot:read}
}
