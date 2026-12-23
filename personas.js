import {inspectButton,previewPersona} from './persona-preview.js'
// Profiles belong to the current browser/WebView. They never touch the queue
// database or Sogni until the user attaches a profile or requests AI assistance.
const DB = 'TakechainPersonas'
const byId = id => document.getElementById(id)
const localMessage = 'Saved on this device in this app or browser. Shared across keys. Pair Android and Docker in Settings to sync profiles and media.'
const normalize = v => v.trim().toLowerCase()
const slug = v => v.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9_]/gi,'').replace(/^[^a-z]+/i,'').slice(0,32)
const cover = p => p.photos[0] || p.sheet
const imageCount = p => p.photos.length + (p.sheet ? 1 : 0)
const imageTypes = 'image/jpeg,image/png,image/webp'
const empty = () => ({
  id:crypto.randomUUID(), name:'', handle:'', aliases:'', relationship:'',
  description:'', wardrobe:'', personality:'', backstory:'', voiceNotes:'',
  photos:[], sheet:null, voice:null, voiceSeconds:0
})
function el(tag, text='', cls='') {
  const e=document.createElement(tag)
  if(text) e.textContent=text
  if(cls) e.className=cls
  return e
}
function btn(text, click, cls='', id='') {
  const e=el('button',text,cls)
  e.type='button'
  if(id)e.id=id
  e.onclick=click
  return e
}
function line(...items) {
  const e=el('div','','pp-line')
  e.append(...items)
  return e
}
export function openLibrary() {
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(DB,1)
    req.onupgradeneeded=()=>{
      const table=req.result.createObjectStore('people',{keyPath:'id'})
      table.createIndex('handleKey','handleKey',{unique:true})
    }
    req.onsuccess=()=>{req.result.onversionchange=()=>req.result.close();resolve(req.result)}
    req.onerror=()=>reject(req.error)
  })
}
function readAll(db) {
  return new Promise((resolve,reject)=>{
    const req=db.transaction('people').objectStore('people').getAll()
    req.onsuccess=()=>resolve(req.result.filter(p=>!p._deleted).sort((a,b)=>b.updated-a.updated))
    req.onerror=()=>reject(req.error)
  })
}
// Comparison and write share a transaction to prevent overwriting edits in another tab.
function commit(db,profile,remove=false) {
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('people','readwrite')
    const people=tx.objectStore('people')
    const req=people.get(profile.id)
    const next={...profile,revision:crypto.randomUUID(),updated:Date.now(),handleKey:normalize(profile.handle)}
    let conflict=false
    req.onsuccess=()=>{
      if(req.result?.revision!==profile.revision){conflict=true;tx.abort();return}
      if(req.result?._sync)next._sync=req.result._sync
      else delete next._sync
      if(remove&&next._sync)people.put({id:next.id,_deleted:'persona',revision:next.revision,_sync:next._sync})
      else if(remove)people.delete(profile.id)
      else people.put(next)
    }
    tx.oncomplete=()=>{window.dispatchEvent(new Event('librarychange'));resolve(next)}
    tx.onabort=()=>reject(Error(conflict?'That persona changed elsewhere. Reopen it before saving.'
      :tx.error?.name==='ConstraintError'?'That @handle is already taken. Choose a different handle.'
      :'Could not update this library. Check available device storage.'))
  })
}
// Re-encode to strip photo metadata and make a detached copy that outlives the file picker.
async function prepareImage(file,sheet) {
  if(!file || !imageTypes.split(',').includes(file.type))throw Error('Choose a JPEG, PNG or WebP image.')
  const image=new Image(),url=URL.createObjectURL(file)
  const canvas=document.createElement('canvas')
  try{
    image.src=url
    await image.decode()
    const ratio=Math.min(1,(sheet?3072:2048)/Math.max(image.naturalWidth,image.naturalHeight))
    canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio))
    canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio))
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height)
    const png=file.type!=='image/jpeg'
    const data=await new Promise(resolve=>canvas.toBlob(resolve,png?'image/png':'image/jpeg',.96))
    if(!data)throw Error()
    return new File([data],(sheet?'sheet':'portrait')+(png?'.png':'.jpg'),{type:data.type})
  }catch{throw Error('Could not read the photo. Try a smaller JPEG or PNG.')}
  finally{URL.revokeObjectURL(url);canvas.width=canvas.height=0}
}
// Use short mono PCM clips. Device recorders can supply a range of file types.
async function prepareVoice(file) {
  if(!file||file.size>16*1024*1024)throw Error('Choose a short voice sample under 16 MB.')
  let sound
  try{
    const ctx=new OfflineAudioContext(1,1,32000)
    sound=await ctx.decodeAudioData(await file.arrayBuffer())
  }catch{throw Error('Cannot decode this audio. Try a WAV or MP3 file.')}
  if(!Number.isFinite(sound.duration)||sound.duration<.1||sound.duration>15.05)
    throw Error('Select a voice clip up to 15 seconds long. About 5 seconds of clear speech works well.')
  const frames=Math.min(sound.length,15*sound.sampleRate)
  const buf=new ArrayBuffer(44+frames*2),view=new DataView(buf)
  const text=(i,s)=>[...s].forEach((c,n)=>view.setUint8(i+n,c.charCodeAt(0)))
  const u16=(i,n)=>view.setUint16(i,n,true),u32=(i,n)=>view.setUint32(i,n,true)
  text(0,'RIFF');u32(4,36+frames*2);text(8,'WAVEfmt ');u32(16,16);u16(20,1);u16(22,1)
  u32(24,sound.sampleRate);u32(28,sound.sampleRate*2);u16(32,2);u16(34,16);text(36,'data');u32(40,frames*2)
  const channels=Array.from({length:sound.numberOfChannels},(_,n)=>sound.getChannelData(n))
  for(let i=0;i<frames;i++){
    let sample=0
    for(const channel of channels)sample+=channel[i]/channels.length
    view.setInt16(44+i*2,Math.round(Math.max(-1,Math.min(1,sample))*32767),true)
  }
  return {voice:new File([buf],'voice.wav',{type:'audio/wav'}),voiceSeconds:frames/sound.sampleRate}
}

export async function initPersonas({onUse,onClose,enhance,generateSheet,flash}) {
  const root=byId('personas'),db=await openLibrary()
  let records=await readAll(db),draft=null,dirty=false,working=false,pendingSheet=null
  const urls=new Set()
  const error=e=>flash(e.message||'Could not update persona.')
  function release(container){
    for(const e of container.querySelectorAll('img,audio')){
      if(e.tagName==='AUDIO')e.pause()
      if(urls.delete(e.src))URL.revokeObjectURL(e.src)
    }
    container.replaceChildren()
  }
  function media(file,alt,audio=false){
    const item=el(audio?'audio':'img')
    item.src=URL.createObjectURL(file)
    urls.add(item.src)
    if(audio){item.controls=true;item.preload='metadata';item.setAttribute('aria-label',alt)}
    else{item.alt=alt;item.loading='lazy'}
    return item
  }
  function inspect(p,index=0){
    const file=p.photos[index]||p.sheet
    const label=file===p.sheet?'character sheet':'photo '+(index+1)
    return inspectButton(media(file,label),label,()=>previewPersona(p,index))
  }
  function reset(title,back,extra){
    release(root)
    const goBack=btn('‹',back,'pp-back')
    goBack.setAttribute('aria-label','Back')
    const head=line(goBack,el('h1',title))
    if(extra)head.append(extra)
    root.append(head)
    if(!root.hidden)window.scrollTo(0,0)
  }
  function leave(){
    if(working)return flash('Wait for the current edit to finish.')
    if((dirty||pendingSheet)&&!confirm('Discard unsaved persona changes?'))return
    draft=null;dirty=false;pendingSheet=null
    if(records.length)library()
    else{release(root);onClose()}
  }
  async function guard(fn){
    if(working)return
    working=true
    const fields=root.querySelector('fieldset')
    if(fields)fields.disabled=true
    try{await fn()}catch(e){error(e)}
    finally{working=false;if(fields)fields.disabled=false}
  }
  function library(){
    draft=null;dirty=false
    reset('Personas',()=>{release(root);onClose()},btn('+ New',()=>editor(empty()),'pp-highlight','personaNew'))
    const search=el('input'),grid=el('div','','pp-grid')
    search.type='search';search.placeholder='Search names, handles or aliases'
    search.setAttribute('aria-label','Search personas')
    root.append(search,el('small',localMessage),grid)
    function filter(){
      release(grid)
      const query=normalize(search.value)
      for(const p of records){
        if(!normalize([p.name,'@'+p.handle,p.aliases,p.description].join(' ')).includes(query))continue
        const card=btn('',()=>show(p),'pp-card')
        const count=imageCount(p)
        card.append(media(cover(p),p.name),el('b',p.name),el('span','@'+p.handle),
          el('small',count+' image'+(count===1?'':'s')+(p.voice?' · Voice':'')))
        const entry=el('div','','pp-entry')
        entry.append(card,inspectButton(null,p.name,()=>previewPersona(p)))
        grid.append(entry)
      }
      if(!grid.children.length)grid.append(el('p','No matching personas.'))
    }
    search.oninput=filter
    filter()
  }
  function use(p){return guard(()=>onUse(p))}
  function duplicate(p){
    let handle,base=p.handle.slice(0,24)
    for(let n=2;!handle;n++){
      const v=base+'_'+n
      if(!records.some(x=>normalize(x.handle)===normalize(v)))handle=v
    }
    editor({...p,photos:[...p.photos],id:crypto.randomUUID(),revision:undefined,handle,name:p.name.slice(0,57)+' copy'})
  }
  function show(p){
    draft=null;dirty=false
    reset('Persona',library,btn('Edit',()=>editor({...p,photos:[...p.photos]}),'pp-highlight','personaEdit'))
    const hero=el('div','','pp-hero'),caption=el('div')
    caption.append(el('h2',p.name),el('b','@'+p.handle))
    hero.append(inspect(p),caption)
    root.append(hero,btn('Use @'+p.handle,()=>use(p),'primary','personaUse'))
    const info=el('div','','pp-group')
    for(const [label,value] of [
      ['Description',p.description],['Wardrobe',p.wardrobe],['Also known as',p.aliases],['Relationship or role',p.relationship],
      ['Personality',p.personality],['Backstory',p.backstory],['Voice direction',p.voiceNotes]
    ])if(value)info.append(el('h3',label),el('p',value))
    if(info.children.length)root.append(info)
    const strip=el('div','','pp-strip')
    p.photos.forEach((f,i)=>strip.append(inspect(p,i)))
    root.append(el('h2','Reference files'),strip)
    if(p.sheet)root.append(el('h3','Character sheet'),inspect(p,p.photos.length))
    if(p.voice)root.append(el('h3','Voice sample'),media(p.voice,'Voice sample',true))
    root.append(line(btn('Duplicate',()=>duplicate(p),'','personaDuplicate'),btn('Delete',()=>guard(async()=>{
      if(!confirm('Delete @'+p.handle+' and its files here and on synced devices? Drafts and jobs that already use it keep their own copies.'))return
      await commit(db,p,true)
      records=records.filter(x=>x.id!==p.id)
      flash('Persona deleted.')
      if(records.length)library()
      else editor(empty())
    }),'pp-delete','personaDelete')),el('small',localMessage))
  }
  function editor(p){
    draft=p;dirty=false;pendingSheet=null
    const editing=!!p.revision
    reset(editing?'Edit persona':'New persona',leave)
    const form=el('fieldset'),refs=el('div'),sheet=el('div'),voice=el('div')
    const review=el('div','','pp-review'),writer=el('div','','pp-writer')
    const optIn=el('input'),run=btn('✧ Enhance description',rewrite,'pp-highlight','personaEnhance')
    let auto=!p.handle
    root.append(form)
    function changed(){
      dirty=true
      if(review.children.length)review.replaceChildren()
      if(pendingSheet)compareInputs()
    }
    function field(group,k,label,placeholder,max=240,rows=0){
      const id='persona'+k[0].toUpperCase()+k.slice(1)
      const input=el(rows?'textarea':'input'),caption=el('label',label)
      input.id=id;input.value=p[k];input.maxLength=max;input.placeholder=placeholder;caption.htmlFor=id
      if(rows)input.rows=rows
      input.oninput=()=>{
        p[k]=input.value
        changed()
        if(k==='handle')auto=!input.value
        if(k==='name'){
          if(auto)byId('personaHandle').value=p.handle=slug(input.value)
          if(!cover(p))avatar.textContent=Array.from(p.name.trim())[0]?.toUpperCase()||'@'
        }
      }
      group.append(caption,input)
      return input
    }
    function picker(id,title,accept,multiple,fn){
      const label=el('label',title,'pp-pick'),input=el('input')
      input.id=id;input.type='file';input.accept=accept;input.multiple=multiple
      input.onchange=()=>{
        const files=[...input.files]
        input.value=''
        if(!files.length)return
        guard(async()=>{
          try{await fn(files);window.dispatchEvent(new CustomEvent('assetupload',{detail:files}));changed();draw()}
          finally{if(!p.photos.length&&!p.sheet)optIn.checked=false}
        })
      }
      label.append(input)
      return label
    }
    const base=el('div','','pp-base'),who=el('div')
    field(who,'name','Name','Nova',64)
    const handle=field(who,'handle','@handle','Nova',32)
    handle.autocapitalize='off';handle.spellcheck=false
    const avatar=el('div','','pp-avatar')
    base.append(avatar,who)
    form.append(base,el('small','Mention the handle in a scene. Use letters, numbers and underscores.'))
    const add=picker('personaPhotos','＋ Add photos',imageTypes,true,async files=>{
      if(files.length+imageCount(p)>9)throw Error('Choose up to nine images, including the sheet.')
      if(pendingSheet&&files.length+p.photos.length>8)throw Error('Discard the sheet preview first or leave room for a sheet.')
      const added=[]
      for(const f of files)added.push(await prepareImage(f,false))
      p.photos.push(...added)
    })
    form.append(line(el('h2','Character photos'),add),refs)
    const extra=el('details'),audio=el('details')
    const sheetTitle=el('summary'),voiceTitle=el('summary')
    extra.id='personaSheetBuilder'
    extra.append(sheetTitle)
    const sheetPick=picker('personaSheet','Choose sheet',imageTypes,false,async files=>{
      if(pendingSheet)throw Error('Use or discard the preview before uploading a sheet.')
      if(!p.sheet&&imageCount(p)>=9)throw Error('Remove one photo to make room for a sheet.')
      p.sheet=await prepareImage(files[0],true)
      status.textContent=''
    })
    const description=field(form,'description','Description','Face, hair, distinctive features and details that should stay the same.',4000,4)
    optIn.type='checkbox';optIn.id='personaIncludePhotos'
    const optLabel=el('label','','pp-opt')
    optLabel.append(optIn,el('span','Include reduced copies of photos and the character sheet'))
    writer.append(el('h2','Screenwriter'),el('small','Enhancing sends these profile details to Sogni. Voice audio stays here. Review the draft before applying.'),optLabel,run,review)
    form.append(writer)
    field(form,'wardrobe','Default wardrobe','Amber flight suit, copper visor, white shoulder stripe.',700,2)
    const builder=el('div','','pp-sheet-builder'),sources=el('div'),selection=el('small')
    const direction=el('textarea'),directionLabel=el('label','Sheet direction (optional)')
    const generate=btn('',requestSheet,'pp-highlight','sheetGenerate'),status=el('small'),candidate=el('div')
    const stale=el('small','Inputs changed. Regenerate to include those edits.')
    const selected=new Set()
    let knownPhotos=[]
    sources.id='sheetSources'
    sources.setAttribute('role','group')
    sources.setAttribute('aria-label','Photos for the character sheet')
    direction.id='sheetDirection';direction.rows=2;direction.maxLength=600
    direction.placeholder='Show the jacket from behind and include a close-up of the visor.'
    directionLabel.htmlFor=direction.id
    direction.oninput=compareInputs
    status.id='sheetStatus';status.setAttribute('role','status')
    candidate.id='sheetCandidate'
    builder.append(el('h3','Qwen Image Edit 2511'),el('p','Use your description and up to three photos for front, side, back and portrait views. The first selected photo guides the face.'),
      sources,selection,directionLabel,direction,
      el('small','Each attempt sends the selected photos, name, description, wardrobe, role, personality, backstory and direction to Sogni and may use plan capacity or Spark.'),
      generate,status,candidate)
    if(generateSheet)extra.append(builder)
    extra.append(sheet,sheetPick)
    form.append(extra)
    function sheetInputs(){
      const {name,description,wardrobe,relationship,personality,backstory}=p
      return {photos:p.photos.filter(f=>selected.has(f)),name,description,wardrobe,relationship,personality,backstory,direction:direction.value.trim()}
    }
    function compareInputs(){
      if(!pendingSheet)return
      const before=pendingSheet.inputs,now=sheetInputs()
      stale.hidden=now.photos.length===before.photos.length&&now.photos.every((f,i)=>f===before.photos[i])&&
        Object.keys(now).every(k=>k==='photos'||now[k]===before[k])
    }
    function updateSheetControls(){
      const full=p.photos.length>=9
      selection.textContent=full?'Remove one photo to make room for the sheet.':
        !p.photos.length?'Add a character photo above to get started.':
        !selected.size?'Select at least one photo.':
        selected.size+(selected.size===1?' photo':' photos')+' selected'+(selected.size===3&&p.photos.length>3?' · Uncheck one to swap photos.':'')
      for(const input of sources.querySelectorAll('input'))input.disabled=!input.checked&&selected.size>=3
      generate.disabled=full||!selected.size
      generate.textContent=pendingSheet?'Regenerate sheet':'Generate sheet'
      sheetTitle.textContent='Character sheet · '+(pendingSheet?'Preview ready':p.sheet?'Added':generateSheet?'Generate or upload':'Upload')
      sheetPick.hidden=!!pendingSheet
      compareInputs()
    }
    function drawSources(){
      release(sources)
      for(const f of selected)if(!p.photos.includes(f))selected.delete(f)
      for(const [i,file] of p.photos.entries()){
        if(!knownPhotos.includes(file)&&selected.size<3)selected.add(file)
        const label=el('label'),check=el('input')
        check.type='checkbox';check.checked=selected.has(file)
        check.setAttribute('aria-label','Use photo '+(i+1)+' for the sheet')
        check.onchange=()=>{
          if(check.checked&&selected.size<3)selected.add(file)
          else{selected.delete(file);check.checked=false}
          updateSheetControls()
        }
        label.append(media(file,''),check)
        sources.append(label)
      }
      knownPhotos=p.photos.slice()
      updateSheetControls()
    }
    function reviewSheet(result,inputs){
      // Keep the candidate outside the persona until Use sheet. Swipe between
      // the exact sources for this attempt and the proposed sheet in the viewer.
      const preview={name:inputs.name||'Sheet preview',photos:inputs.photos,sheet:result}
      pendingSheet={inputs,result}
      release(candidate)
      candidate.append(el('h3','Sheet preview'),inspect(preview,inputs.photos.length),
        el('small','Tap to zoom and compare with the source photos. Use this sheet, then save the persona to keep it.'),
        stale,line(btn('Discard',()=>finishPreview(false),'','sheetDiscard'),btn('Use sheet',()=>finishPreview(true),'primary','sheetUse')))
      updateSheetControls()
      candidate.scrollIntoView({block:'nearest'})
    }
    function finishPreview(useSheet){
      if(!pendingSheet)return
      if(useSheet){
        if(p.photos.length>=9)return flash('Remove one photo to make room for a sheet.')
        p.sheet=pendingSheet.result
      }
      pendingSheet=null
      release(candidate)
      if(useSheet){changed();draw()}else updateSheetControls()
      status.textContent=useSheet?'Sheet added to this draft. Save the persona to keep it.':'Preview discarded.'
    }
    function requestSheet(){
      guard(async()=>{
        const inputs=sheetInputs()
        if(!inputs.photos.length||inputs.photos.length>3||p.photos.length>=9)return
        builder.setAttribute('aria-busy','true')
        generate.textContent='Generating…'
        status.textContent='Waiting for Sogni. Keep this editor open.'
        try{
          const result=await generateSheet(inputs)
          if(draft!==p||!form.isConnected)return
          if(!result){status.textContent='No new preview. Check Sogni History before retrying.';return}
          if(!(result instanceof File)||!result.size||result.type!=='image/png')throw Error('No usable sheet returned.')
          if(result.size>40*1024*1024)throw Error('This sheet exceeds the 40 MB limit.')
          status.textContent=''
          reviewSheet(result,inputs)
        }catch(e){
          status.textContent=(e.message||'Could not generate a sheet.')+(pendingSheet?' Your last preview is still available.':'')
        }finally{
          builder.removeAttribute('aria-busy')
          updateSheetControls()
        }
      })
    }
    const lore=el('details')
    lore.append(el('summary','Aliases, role and backstory'))
    field(lore,'aliases','Aliases','Nova Lee, Captain, N',240)
    field(lore,'relationship','Relationship or role','Lead character, sibling, friend, pet',120)
    field(lore,'personality','Personality','Dry humor, patient under pressure.',700,2)
    field(lore,'backstory','Backstory','Where they come from, what they want, how they know the cast.',2000,3)
    form.append(lore)
    audio.append(voiceTitle,voice,el('small','Use an authorized sample up to 15 seconds long. Aim for five seconds of clear speech without music.'))
    const voicePick=picker('personaVoice','Choose voice sample','audio/*',false,async files=>{
      Object.assign(p,await prepareVoice(files[0]))
    })
    audio.append(voicePick)
    field(audio,'voiceNotes','Voice direction','Pace, pitch, phrasing and delivery.',600,2)
    form.append(audio)
    function move(i,j){
      if(j<0||j>=p.photos.length||i===j)return
      const photo=p.photos.splice(i,1)[0]
      p.photos.splice(j,0,photo)
      changed();draw()
    }
    function draw(){
      for(const box of [avatar,refs,sheet,voice])release(box)
      if(cover(p))avatar.append(inspect(p))
      else avatar.append(el('span',Array.from(p.name.trim())[0]?.toUpperCase()||'@'))
      const strip=el('div','','pp-strip')
      p.photos.forEach((f,i)=>{
        const row=el('div','','pp-photo')
        const remove=btn('×',()=>{p.photos.splice(i,1);changed();draw()},'pp-remove')
        remove.setAttribute('aria-label','Remove photo '+(i+1))
        const controls=line()
        const backward=btn('‹',()=>move(i,i-1))
        const forward=btn('›',()=>move(i,i+1))
        backward.setAttribute('aria-label','Move photo '+(i+1)+' left')
        forward.setAttribute('aria-label','Move photo '+(i+1)+' right')
        backward.disabled=i===0;forward.disabled=i===p.photos.length-1
        const make=btn(i?'Set cover':'Cover',()=>move(i,0),'pp-cover')
        controls.append(backward,make,forward)
        row.append(inspect(p,i),remove,controls)
        strip.append(row)
      })
      if(p.photos.length)refs.append(strip)
      refs.append(el('small',imageCount(p)+' of 9 images · Add a clear face and alternate angles. The first photo is the cover. Tap a photo to inspect it.'))
      if(generateSheet)drawSources()
      else updateSheetControls()
      sheetPick.firstChild.textContent=p.sheet?'Upload replacement':'Upload a sheet'
      if(p.sheet)sheet.append(el('h3','Current sheet'),inspect(p,p.photos.length),btn('Remove sheet',()=>{p.sheet=null;status.textContent='';changed();draw()},'pp-delete'))
      voiceTitle.textContent=p.voice?'Voice · '+p.voiceSeconds.toFixed(1)+' s':'Voice sample and direction'
      voicePick.firstChild.textContent=p.voice?'Replace voice sample':'Choose voice sample'
      if(p.voice)voice.append(media(p.voice,'Voice sample',true),btn('Remove sample',()=>{p.voice=null;p.voiceSeconds=0;changed();draw()},'pp-delete'))
      optIn.disabled=!cover(p)
      if(!cover(p))optIn.checked=false
    }
    function rewrite(){
      guard(async()=>{
        if(optIn.checked&&!cover(p))throw Error('Add a photo or character sheet first.')
        if(!optIn.checked&&![p.description,p.wardrobe,p.personality,p.backstory,p.relationship,p.voiceNotes].some(v=>v.trim()))
          throw Error('Write some character details or include reference photos first.')
        run.textContent='Drafting…'
        let next
        try{next=await enhance(p,optIn.checked)}
        finally{run.textContent='✧ Enhance description'}
        if(!next?.trim())throw Error('No draft returned. Your description is unchanged.')
        const proposed=el('textarea')
        proposed.rows=5;proposed.value=next.trim()
        proposed.setAttribute('aria-label','Proposed description')
        const before=description.value
        review.replaceChildren(el('h3','Screenwriter draft'),proposed,line(
          btn('Discard',()=>review.replaceChildren()),
          btn('Apply draft',()=>{
            if(!proposed.value.trim()||proposed.value.length>description.maxLength)return flash('Use 1–4000 characters.')
            p.description=description.value=proposed.value.trim()
            dirty=true
            compareInputs()
            review.replaceChildren(btn('Undo rewrite',()=>{
              p.description=description.value=before
              compareInputs()
              review.replaceChildren()
            }))
            description.scrollIntoView({block:'center'})
          },'primary','personaApply')
        ))
        review.scrollIntoView({block:'center'})
      })
    }
    function save(attach){
      if(pendingSheet){
        extra.open=true
        candidate.scrollIntoView({block:'center'})
        return flash('Use or discard the sheet preview before saving.')
      }
      guard(async()=>{
        const copy={...p}
        for(const k in copy)if(typeof copy[k]==='string')copy[k]=copy[k].trim()
        if(!copy.name){byId('personaName').focus();throw Error('Enter a character name.')}
        copy.handle=copy.handle.replace(/^@/,'')
        if(!/^[a-z][a-z0-9_]{0,31}$/i.test(copy.handle)||/^(image|audio|video)\d+$/i.test(copy.handle)){
          handle.focus();throw Error('Start the handle with a letter. Avoid file tags like image1.')
        }
        if(!cover(p)){refs.scrollIntoView({block:'center'});throw Error('Add a character photo or a character sheet.')}
        const saved=await commit(db,copy)
        records=[saved,...records.filter(x=>x.id!==saved.id)]
        show(saved)
        if(attach)await onUse(saved)
        else flash('Saved @'+saved.handle+' on this device.')
      })
    }
    form.append(el('small','Use photos and voices you have permission to use. '+localMessage),
      line(btn('Save',()=>save(false),'','personaSave'),btn('Save and use',()=>save(true),'primary','personaSaveUse')))
    draw()
  }
  return {
    list:()=>records.slice(),
    async refresh(){
      records=await readAll(db)
      if(!working&&!draft&&!root.hidden&&root.querySelector('.pp-grid'))library()
    },
    async open(id){
      if(working)return
      if(draft&&(!id||id===draft.id))return
      if((dirty||pendingSheet)&&!confirm('Discard unsaved persona changes?'))return
      try{records=await readAll(db)}catch(e){error(e)}
      pendingSheet=null
      const match=id&&records.find(p=>p.id===id)
      if(match)show(match)
      else if(records.length)library()
      else editor(empty())
    }
  }
}
