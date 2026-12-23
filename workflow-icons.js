// Original 24 px workflow symbols. A text glyph keeps older native pickers
// usable when the system menu cannot draw inline SVG.
const artwork={
 '':['✓','M12 2L3 5v6q0 7 9 11 9-4 9-11V5zM8 11l3 3 5-5'],
 'Reference to image':['▣','M8 3h13v13H8zM8 13l5-5 3 3 2-2 3 3M12 6h.1M5 8H3v13h13v-2'],
 'Reference to video':['▸','M3 4h13v16H3zM16 10l5-3v10l-5-3M4 16l4-4 3 3 2-2 3 3M7.5 8h.1'],
 'Recreate video · H3 Control':['↻','M3 11a9 9 0 1 1 2 7M3 5v6h6M10 8l6 4-6 4z'],
 'Text to video':['▶','M3 5h12M3 10h7M3 15h5M13 10l8 5-8 5z'],
 'Image to video':['◩','M20 10V4H3v16h8M3 17l6-6 3 3M8 8h.1M15 12l6 4-6 4z'],
 'First and last frame':['◫','M2 5h7v14H2zM15 5h7v14h-7zM9 12h6M12 9l3 3-3 3'],
 'Image and audio to video':['♫','M20 8V4H3v15h6M3 16l6-6 3 3M8 8h.1M15 18v-7l6-2v4M15 18a2.5 2.5 0 1 0-5 0 2.5 2.5 0 0 0 5 0'],
 'Sound to video':['♪','M3 10v4M7 6v12M11 9v6M15 6l7 6-7 6z'],
 'Video to video':['⇆','M2 8h18l-4-4M22 16H4l4 4M10 11l4 1.5-4 1.5z'],
 'Upscale video':['⤢','M10 4H3v16h18v-7M14 4h7v7M21 4l-7 7M7 10l5 3-5 3z'],
 'Animate character':['♙','M14 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0M4 5l8 5 8-5M12 10v4l5 7M12 14l-5 7'],
 'Multi-input video':['⊞','M2 4h6v6H2zM2 14h6v6H2zM14 8h8v8h-8zM8 7h3v10H8M11 12h3'],
 'Other video tools':['▤','M3 4h18v16H3zM7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4'],
 'Text to image':['▧','M3 5h13M3 10h5M3 15h2M10 10h11v10H10zM10 18l4-4 3 3 2-2 2 2'],
 'Edit image':['✎','M12 4H3v16h16v-8M17 3l4 4-9 9-5 1 1-5zM15 5l4 4'],
 'Upscale image':['⤢','M10 4H3v16h18v-7M14 4h7v7M21 4l-7 7M3 18l6-6 4 4 2-2 6 6'],
 'Remove background':['◩','M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M4 20 20 4'],
 'Other image tools':['▦','M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 17h7M17.5 14v7'],
 'Generate audio':['♫','M3 10v4M7.5 6v12M12 3v18M16.5 7v10M21 10v4'],
 '3D generation':['◇','M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10'],
 'Text generation':['✎','M4 5h16M4 10h12M4 15h6M14 18l6-6 2 2-6 6-3 1z'],
 segment_image:['◪','M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M8 8h8v8H8z'],
 generate_speech:['◖','M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6'],
 generate_music:['♫','M9 17V6l12-3v12M9 9l12-3M9 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 15a3 3 0 1 1-6 0 3 3 0 0 1 6 0'],
 apply_style:['✧','M9 4c0 6 2 8 7 9-5 1-7 3-7 9-1-6-3-8-7-9 4-1 6-3 7-9zM18 2v7M14.5 5.5h7'],
 restore_photo:['↺','M3 3v6h6M3 9a9 9 0 1 1 1 8M8 16l4-5 4 5'],
 change_angle:['∠','M3 20h18M3 20 17 4M12 20a9 9 0 0 0-3-7'],
 stitch_video:['⧓','M2 5h8v14H2zM14 5h8v14h-8zM10 9h4M10 15h4'],
 orbit_video:['◎','M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 16C-6 9 22 1 22 12c0 4-6 7-12 7l3-3M10 19l3 3'],
 extend_video:['⊕','M14 4H3v16h11M7 8l5 4-5 4zM14 12h8M18 8v8'],
 replace_video_segment:['⇄','M3 5h18v14H3zM8 5v14M16 5v14M10 12h4M12 10l2 2-2 2'],
 overlay_video:['▣','M3 4h13v12H3zM16 9h5v11H8v-4M8 7l4 3-4 3z'],
 add_subtitles:['▭','M2 4h20v16H2zM6 12h5M15 12h3M6 16h12'],
 inspect_asset:['⌕','M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6'],
 extract_metadata:['ⓘ','M3 3h18v18H3zM12 7v.1M11 11h1v6M10 17h4'],
 ask_clarifying_question:['?','M3 3h18v14H9l-6 4zM10 8a2 2 0 1 1 3 2l-1 1M12 14h.1'],
 finalize_response:['✓','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6'],
 create_asset_manifest:['☷','M4 3h16v18H4zM8 8h8M8 12h8M8 16h5'],
 label_asset:['◇','M3 3h9l9 9-9 9-9-9zM8 8h.1'],
 map_assets_for_model:['⊡','M3 4h6v6H3zM15 14h6v6h-6zM6 10v7h9M9 7h9v7'],
 template:['☁','M6 18a4 4 0 0 1-1-8 7 7 0 0 1 14-1 5 5 0 0 1-1 9z']
}
const aliases={
 image_to_3d:'3D generation',generate_image:'Text to image',generate_video:'Text to video',
 edit_image:'Edit image',remove_background:'Remove background',upscale_video:'Upscale video',
 upscale_image:'Upscale image',animate_photo:'Image to video',video_to_video:'Video to video',
 sound_to_video:'Sound to video',dance_montage:'Animate character',analyze_image:'inspect_asset',
 analyze_video:'inspect_asset',validate_asset_references:'finalize_response',refine_result:'apply_style'
}
function symbol(value){
 const key=value.replace(/^tool:/,'')
 const name=Object.hasOwn(aliases,key)?aliases[key]:key
 return Object.hasOwn(artwork,name)?artwork[name]:artwork.template
}
function icon(path){
 const ns='http://www.w3.org/2000/svg'
 const svg=document.createElementNS(ns,'svg')
 svg.setAttribute('viewBox','0 0 24 24')
 svg.setAttribute('aria-hidden','true')
 const line=document.createElementNS(ns,'path')
 line.setAttribute('d',path)
 svg.append(line)
 return svg
}

// A label normally just focuses a select. Older WebViews lack showPicker,
// so offer the same options in a short-lived dialog for label taps there.
function activatePicker(event,select){
 if(select.contains(event.target)||select.disabled)return
 select.focus({preventScroll:true})
 try{
  select.showPicker()
  event.preventDefault()
  return
 }catch{ /* Older WebViews can still open the select directly. */ }
 const dialog=document.createElement('dialog')
 if(!dialog.showModal)return
 event.preventDefault()
 dialog.className='workflowChoices'
 dialog.setAttribute('aria-label',select.labels?.[0]?.textContent||'Workflow')
 const item=(title,choose)=>{
  const button=document.createElement('button')
  button.type='button'
  button.textContent=title
  button.onclick=()=>{dialog.close();choose()}
  dialog.append(button)
  return button
 }
 item('Cancel',()=>{})
 for(const option of select.options){
  if(option.matches(':disabled'))continue
  const button=item(option.text,()=>{
   if(select.disabled||!select.contains(option)||option.matches(':disabled')||option.selected)return
   select.value=option.value
   for(const name of ['input','change'])select.dispatchEvent(new Event(name,{bubbles:true}))
  })
  button.setAttribute('aria-pressed',String(option.selected))
 }
 dialog.onclose=()=>dialog.remove()
 document.body.append(dialog)
 dialog.showModal()
}

// Leave the real select in charge of keyboard, accessibility, focus, locking,
// selection events and the current value. Rebuilt catalogs replace its options.
export function setupWorkflowIcons(){
 const cloud=document.getElementById('cloudModel')
 cloud?.labels?.[0]?.addEventListener('click',event=>activatePicker(event,cloud))
 const custom=CSS.supports('appearance','base-select')&&'HTMLSelectedContentElement' in window
 for(const id of ['workflow','modelWorkflow','defaultVideoWorkflow','defaultImageWorkflow']){
  const select=document.getElementById(id)
  if(!select||select.hasAttribute('data-workflow-icons'))continue
  // A native label click only focuses the select in some browsers. Treat
  // the visible label and the space beside it as part of the picker.
  const hit=id==='workflow'?document.getElementById('workflowRow'):select.labels?.[0]
  hit?.addEventListener('click',event=>activatePicker(event,select))
  select.dataset.workflowIcons=custom?'svg':'text'
  if(custom)select.classList.add('workflowPicker')
  // Some WebViews stop cloning the selected option after replaceChildren.
  function syncSelection(){
   const content=select.querySelector('selectedcontent')
   const selected=select.selectedOptions[0]
   if(content&&selected&&(!content.firstElementChild||content.textContent!==selected.text))
    content.replaceChildren(...selected.cloneNode(true).childNodes)
  }
  function decorate(){
   for(const option of select.options){
    const [glyph,path]=symbol(option.value)
    if(custom){
     if(!option.firstElementChild)option.prepend(icon(path))
    }else if(!option.label.startsWith(glyph+' ')){
     option.setAttribute('aria-label',option.text)
     option.label=glyph+' '+option.text
    }
   }
   if(custom&&select.firstElementChild?.localName!=='button'){
    const face=document.createElement('button')
    face.type='button'
    face.append(document.createElement('selectedcontent'))
    select.prepend(face)
    syncSelection()
   }
  }
  decorate()
  if(custom)select.addEventListener('input',syncSelection)
  new MutationObserver(decorate).observe(select,{childList:true})
 }
}
