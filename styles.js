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
const strengthFor=value=>Object.hasOwn(strengths,value)?value:'Balanced'
const mentionWarning='Keep @mentions in the scene prompt. Remove references from custom style direction.'
export function styleTitle(presetId){return presetFor(presetId)[1]}
export function styleSnapshot(payload={},customName=payload?.customName){
  const [preset,title,look]=presetFor(payload?.preset)
  const strength=strengthFor(payload?.strength)
  const notes=typeof payload?.notes==='string'?payload.notes:''
  const custom=notes.trim().replace(/\s+/g,' ')
  if(!look&&!custom)return
  if(/@[\w-]+/.test(custom))throw Error(mentionWarning)
  const savedName=typeof customName==='string'?customName.trim():''
  const name=savedName||(look?title:'Custom')
  const direction=strengths[strength]+' this visual style — '+[look,custom].filter(Boolean).join(' ')
  // Only generated direction is normalized. Keep the author's editable layout.
  return {preset,name,strength,notes,direction,...(savedName?{customName:savedName}:{})}
}
export function styleControls(onPaint=()=>{}){
  let preset='none',strength='Balanced',customName='',originalNotes=''
  const notes=$('visualNotes'),tabs=[$('promptTab'),$('styleTab')],editor=$('styleEditor')
  function read(){
    if($('visualStyle').hidden)return
    // Textarea values normalize CRLF on assignment. Preserve imported notes
    // exactly until the first actual edit, including changes to spacing.
    if(notes.value!==originalNotes.replace(/\r\n?/g,'\n')){
      customName=''
      originalNotes=notes.value
    }
    return styleSnapshot({preset,strength,notes:originalNotes,customName})
  }
  function paint(){
    let selection,warning
    try{selection=read()}catch(err){warning=err.message}
    for(const b of $('looks').children)b.setAttribute('aria-pressed',b.dataset.look===preset)
    for(const b of $('strengths').children)b.setAttribute('aria-pressed',b.textContent===strength)
    const scope=$('mode').value==='sequence'?'all shots':$('mode').value==='workflow'?'visual prompts':$('kind').value
    $('styleSummary').hidden=!editor.hidden||!selection
    $('editStyle').textContent=selection?[selection.name,selection.strength,scope].join(' · '):''
    $('styleTab').classList.toggle('has-look',!!selection)
    notes.setAttribute('aria-invalid',String(!!warning))
    $('stylePreview').textContent=warning||selection?.direction||'Select a look or describe your own. You can also combine both.'
    $('styleScope').textContent=$('mode').value==='workflow'
      ?'Adds direction to supported image and video steps with a written prompt. Your workflow JSON stays editable.'
      :'Adds direction to '+(scope==='all shots'?'every shot':'the prompt')+' at render time. Your original text stays editable.'
    onPaint(selection)
  }
  function switchTab(style,scroll=false){
    editor.hidden=!style
    $('promptPanel').hidden=style
    tabs.forEach((b,i)=>{
      const selected=i===Number(style)
      b.setAttribute('aria-selected',selected)
      b.tabIndex=selected?0:-1
    })
    paint()
    if(scroll)$('styleTabs').scrollIntoView({block:'start'})
  }
  function sync(){
    const mode=$('mode').value
    let enabled=mode==='sequence'||(mode==='single'&&['image','video'].includes($('kind').value))
    if(mode==='workflow'){
      try{enabled=JSON.parse($('plan').value)?.input?.steps?.some(visualStep)}catch{enabled=false}
    }
    $('visualStyle').hidden=!enabled
    switchTab(false)
  }
  function restore(saved){
    preset=presetFor(saved?.preset)[0]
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
    card.onclick=()=>{if(preset!==id)customName='';preset=id;paint()}
    $('looks').append(card)
  }
  for(const b of $('strengths').children)b.onclick=()=>{
    if(strength!==b.textContent)customName=''
    strength=b.textContent;paint()
  }
  tabs.forEach((b,i)=>{
    b.onclick=()=>switchTab(!!i,true)
    b.onkeydown=e=>{
      if(!['ArrowRight','ArrowLeft','Home','End'].includes(e.key))return
      e.preventDefault()
      const next=e.key==='Home'?0:e.key==='End'?1:1-i
      switchTab(!!next);tabs[next].focus()
    }
  })
  notes.oninput=paint
  $('resetStyle').onclick=$('clearStyle').onclick=()=>restore()
  $('editStyle').onclick=()=>switchTab(true,true)
  $('applyStyle').onclick=()=>switchTab(false,true)
  $('plan').addEventListener('input',sync)
  return {sync,restore,prompt:()=>switchTab(false),snapshot:read}
}
