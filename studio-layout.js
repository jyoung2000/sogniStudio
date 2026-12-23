// One set of controls and one draft across window sizes. Never duplicate
// a media file or make a network request just to display a preview.
export function studioLayout({$,mobile,assets,tab,flash,lock,addReferences,vault}){
 const desktop=matchMedia('(min-width:760px)')
 if(!mobile)document.documentElement.classList.add('docker')
 const menu=$('shortcutMenu'),trigger=$('navMenu'),stage=$('stage'),media=$('stageMedia')
 function toggle(open){
  menu.hidden=!open
  trigger.setAttribute('aria-expanded',String(open))
  if(open)menu.querySelector('button').focus({preventScroll:true})
 }
 trigger.onclick=()=>toggle(menu.hidden)
 menu.onclick=e=>{
  const id=e.target.closest('[data-open]')?.dataset.open
  if(!id)return
  toggle(false)
  if(id==='library')tab(id)
  else{tab('create');$(id).click()}
 }
 document.addEventListener('pointerdown',e=>{
  if(!menu.hidden&&!menu.contains(e.target)&&!trigger.contains(e.target))toggle(false)
 })
 document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!menu.hidden){toggle(false);trigger.focus()}
 })
 menu.onfocusout=e=>{if(e.relatedTarget&&!menu.contains(e.relatedTarget)&&!trigger.contains(e.relatedTarget))toggle(false)}
 $('libraryCreate').onclick=()=>tab('create')
 $('stageLibrary').onclick=()=>tab('library')
 $('stageBrowse').onclick=$('stageAdd').onclick=()=>$('stagePicker').click()
 const inputs={image:['refs',9],video:['videos',3],audio:['audio',3]}
 let selected
 const attach=files=>lock(async()=>{
  const groups=new Map()
  for(const f of files){
   const kind=f.type.split('/')[0]
   if(!Object.hasOwn(inputs,kind))throw Error('Choose an image, MP4 or audio file.')
   if(!groups.has(kind))groups.set(kind,[])
   groups.get(kind).push(f)
  }
  for(const [kind,list] of groups){
   const [id,limit]=inputs[kind]
   const added=await addReferences(id,kind,limit,list,null)
   selected=added[0]
   preview()
  }
 })
 $('stagePicker').onchange=e=>{const files=[...e.target.files];e.target.value='';if(files.length)void attach(files)}
 stage.ondragover=e=>{e.preventDefault();stage.classList.add('dropping')}
 stage.ondragleave=e=>{if(!stage.contains(e.relatedTarget))stage.classList.remove('dropping')}
 stage.ondrop=e=>{
  e.preventDefault();stage.classList.remove('dropping')
  if(e.dataTransfer.files.length)void attach([...e.dataTransfer.files])
  else flash('Drop files from your device.')
 }
 function preview(){
  if(!assets.includes(selected))selected=assets.at(-1)
  const a=selected
  const show=!!a&&!mobile&&desktop.matches
  if(!show||media.firstChild?.src!==a.url){
   media.firstChild?.pause?.()
   media.replaceChildren()
   if(show){
    const el=document.createElement(a.kind==='image'?'img':a.kind)
    el.src=a.url
    if(a.kind==='image')el.alt='Reference '+a.tag
    else{el.controls=true;el.preload='metadata';el.playsInline=true}
    media.append(el)
   }
  }
  $('stageEmpty').hidden=show
  $('stageBar').hidden=!show
  $('stagePrev').hidden=$('stageNext').hidden=assets.length<2
  $('stageLabel').textContent=a?a.tag+'  ·  '+a.file.name:''
 }
 for(const [key,n] of [['stagePrev',-1],['stageNext',1]])$(key).onclick=()=>{
  selected=assets[(assets.indexOf(selected)+n+assets.length)%assets.length]
  preview()
 }
 desktop.addEventListener?.('change',preview)
 let wasOpen=false
 function show(name){
  toggle(false)
  const card=$('assetCard'),panel=$('assetLibrary')
  if(name==='library'){
   if(card.parentElement!==$('library')){
    wasOpen=panel.open
    $('library').append(card)
    if(panel.open)void vault.refresh()
    else panel.open=true
   }
  }else if(card.parentElement===$('library')){
   $('gallery').firstElementChild.after(card)
   panel.open=wasOpen
  }
  $('assetLibrary').querySelector('summary').inert=name==='library'
  if(name!=='create'){
   media.firstChild?.pause?.()
   for(const el of $('assets').querySelectorAll('audio,video'))el.pause()
  }
  if(!['library','gallery'].includes(name))for(const el of card.querySelectorAll('audio,video'))el.pause()
  $('pageName').textContent=document.querySelector('nav [data-tab="'+name+'"]')?.textContent||'Personas'
 }
 return {show,preview}
}
