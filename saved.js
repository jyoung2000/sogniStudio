// Entries store reusable text. Media previews are mounted from history on demand.
import {listSaved,saveEntry,deleteEntry,setPinned} from './saved-store.js'
import {styleTitle,styleSnapshot,defaultPrompt,originalPrompt} from './styles.js'
const $=id=>document.getElementById(id)
function el(tag,text='',cls=''){
 const node=document.createElement(tag)
 node.textContent=text;node.className=cls
 return node
}
function action(text,task,handler,cls=''){
 const b=el('button',text,cls)
 b.type='button'
 b.dataset.action=task
 b.onclick=handler
 return b
}
function sample(bikes,payload,name){
 const shell=action('','previewStyle',()=>bikes.open(payload,name),'savedSample')
 const tile=el('span')
 shell.setAttribute('aria-label','Preview '+name+' on the bike')
 shell.append(tile)
 bikes.paint(tile,payload)
 return shell
}
const durationLabel=t=>Math.floor(t/60)+':'+String(t%60).padStart(2,'0')
const styleLabel=s=>[s.customName||(s.preset==='none'?'Custom':styleTitle(s.preset)),s.strength].join(' · ')
function describe({kind,payload:p}){
 if(kind==='style')return styleLabel(p)
 const media={video:'Video',image:'Image',audio:'Audio',text:'Text',model:'3D',workflow:'Workflow'}[p.media]||'Prompt'
 const mode=p.promptMode==='whole'?'One prompt':p.shots.length>1&&p.shots.length+' shots'
 return [media,p.duration&&durationLabel(p.duration),mode,p.style&&styleLabel(p.style)].filter(Boolean).join(' · ')
}
function content({kind,payload:p}){
 if(kind==='style')return p.notes.trim()||styleSnapshot(p)?.direction||''
 return [...p.shots,p.identity].filter(Boolean).join('\n')
}
function label(text,id){
 const l=el('label',text);l.htmlFor=id
 return l
}
function select(id,options,value){
 const field=el('select')
 field.id=id
 for(const [v,name] of options)field.add(new Option(name,v))
 field.value=value
 return field
}
function area(id,text,rows=3){
 const field=el('textarea')
 field.rows=rows;field.id=id;field.value=text||''
 return field
}
function styleFields(root,payload,bikes){
 const preview=sample(bikes,payload,'Style')
 let basePrompt=payload.basePrompt
 const group=el('div','','savedStyleFields'),fields=el('div')
 const options=[...$('looks').children].map(b=>[b.dataset.look,styleTitle(b.dataset.look)])
 const base=select('savedPreset',options,payload.preset)
 const strength=select('savedStrength',['Subtle','Balanced','Bold'].map(v=>[v,v]),payload.strength)
 const notes=area('savedNotes',payload.notes,4)
 notes.maxLength=600
 notes.placeholder='Lighting, texture, color and other details…'
 fields.append(label('Base style',base.id),base)
 group.append(preview,fields)
 root.append(group,label('Strength',strength.id),strength,label('Custom direction',notes.id),notes)
 const example=el('p','','savedExample')
 root.append(example)
 function read(){
  const p={preset:base.value,strength:strength.value,notes:notes.value,...(basePrompt?{basePrompt}:{})}
  if(!styleSnapshot(p))throw Error('Choose a base style or write your own direction.')
  return p
 }
 function update(){
  try{
   const p=read()
   example.textContent=styleSnapshot(p).direction
   bikes.paint(preview.firstChild,p)
   preview.disabled=false
   preview.onclick=()=>bikes.open(p,'Style')
  }catch(e){
   example.textContent=e.message
   preview.disabled=true
   bikes.paint(preview.firstChild,{preset:'none'})
  }
 }
 base.onchange=()=>{
  basePrompt=base.value===payload.preset?payload.basePrompt:defaultPrompt(base.value)
  update()
 }
 notes.oninput=strength.onchange=update
 update()
 return read
}
function promptFields(root,payload,active,editing){
 const p=payload,whole=p.promptMode==='whole'
 const inputs=(whole?p.shots.slice(0,1):p.shots).map((text,i)=>area('savedShot'+i,text,!whole&&p.shots.length>1?2:5))
 const identity=area('savedIdentity',p.identity,2)
 const shotFields=el('div')
 let scope
 if(p.duration&&!editing&&!whole){
  const options=[['all','Full sequence · '+durationLabel(p.duration)+' · '+inputs.length+' shot'+(inputs.length===1?'':'s')]]
  inputs.forEach((_,i)=>options.push([String(i),'Shot '+(i+1)+' only']))
  const all=p.shots.filter(s=>s.trim()).length>1||p.identity?.trim()||!p.shots[active]?.trim()
  scope=select('savedScope',options,all?'all':String(active))
  root.append(label('Save as',scope.id),scope)
  scope.onchange=paint
 }
 function full(){return !!p.duration&&(!scope||scope.value==='all')}
 function paint(){
  shotFields.replaceChildren()
  inputs.forEach((field,i)=>{
   if(full()||i===Number(scope?.value||0)){
    const title=whole?'Video prompt · '+durationLabel(p.duration):full()?'Shot '+(i+1):'Prompt'
    shotFields.append(label(title,field.id),field)
    if(i>0&&full())field.placeholder='Leave blank to continue the previous shot'
   }
  })
  if(full())shotFields.append(label('Continuity notes',identity.id),identity)
 }
 paint()
 root.append(shotFields)
 let include
 if(p.style){
  include=el('input');include.type='checkbox';include.id='savedWithStyle';include.checked=editing
  const option=el('label','','savedInclude')
  option.append(include,el('span','Include style · '+styleLabel(p.style)))
  root.append(option)
 }
 root.append(el('small','Keeps @mentions as text. Reference files and persona photos stay separate.'))
 return ()=>{
  const shots=full()?inputs.map(f=>f.value):[inputs[Number(scope?.value||0)].value]
  if(!shots.some(text=>text.trim()))throw Error('Write a prompt before saving.')
  if(whole)while(shots.length<p.shots.length)shots.push('')
  return {media:p.media,shots,...(whole?{promptMode:'whole'}:{}),
   ...(full()?{duration:p.duration,identity:identity.value}:{}),...(include?.checked?{style:p.style}:{})}
 }
}

const generationCount=n=>n+' generation'+(n===1?'':'s')
function promptSnapshot(title,text){
 const details=el('details','','savedSnapshot')
 details.append(el('summary',title),el('p',text))
 return details
}

export function savedLibrary({bikes,refreshDefault,readPrompt,readStyle,applyPrompt,applyStyle,flash,locked,results:findResults,onSave}){
 const dialog=$('savedDialog'),list=$('savedList'),form=$('savedForm'),search=$('savedSearch')
 const problem=$('savedProblem'),name=$('savedName'),results=$('savedResults')
 const generations=el('div')
 generations.id='savedGenerations';generations.hidden=true
 list.after(generations)
 let kind,records=[],editing,read,saveSource,returnToList=false,applyOnSave=false,writing=false,version=0
 let returnToPrompt,defaults=false,batch
 const fill=$('missingBikes')
 fill.onclick=()=>{
  if(batch){batch.abort();return}
  if(writing||locked())return
  change(async()=>{
   const job=batch=new AbortController()
   fill.disabled=false
   fill.textContent='Stop checking previews'
   try{
    const result=await bikes.missing(records.map(r=>r.payload),job.signal,
     progress=>{fill.textContent='Stop previews · '+progress})
    if(result)fill.textContent=result
   }catch(e){
    if(!job.signal.aborted)throw e
    problem.textContent='Stopped. A submitted edit may still finish at Sogni.'
   }finally{
    batch=null
    if(fill.textContent.startsWith('Stop'))fill.textContent='Generate missing previews'
   }
  })
 }
 function chooseDefaults(show){
  defaults=show
  search.value=''
  list.scrollTop=0
  render()
 }
 $('showDefaults').onclick=()=>chooseDefaults(true)
 $('showSavedStyles').onclick=()=>chooseDefaults(false)
 const unmount=[]
 const count=(type,n)=>$(type+'Count').textContent=n?String(n):''
 async function counts(){
  for(const type of ['prompt','style']){
   try{count(type,(await listSaved(type)).length)}catch{count(type,0)}
  }
 }
 function screen(title,browse){
  clearGenerations()
  $('savedTitle').textContent=title
  $('savedLabel').textContent=window.Takechain?'Saved on this phone':'Saved in this browser'
  list.hidden=!browse
  form.hidden=$('savedBar').hidden=browse
  problem.textContent=''
  if(!dialog.open)dialog.showModal()
  const panel=browse?list:form
  panel.scrollTop=0
 }
 function report(error){
  const message=error?.message||'Unable to update the library.'
  if(dialog.open)problem.textContent=message
  else flash(message)
 }
 async function change(fn){
  if(writing)return
  writing=true;dialog.setAttribute('aria-busy','true')
  const controls=[...dialog.querySelectorAll('button,input,textarea,select')].filter(e=>!e.disabled)
  controls.forEach(e=>e.disabled=true)
  problem.textContent=''
  try{await fn()}catch(e){report(e)}
  finally{controls.forEach(e=>e.disabled=false);writing=false;dialog.removeAttribute('aria-busy')}
 }
 function editor(type,payload,{active=0,record=null,back=false,apply=false,source}={}){
  if(locked())return flash('Wait for the current operation to finish.')
  kind=type;editing=record;returnToList=back;applyOnSave=apply;saveSource=source
  ++version
  name.value=record?.name||''
  name.placeholder=kind==='prompt'?'e.g. Harbor at dusk':'e.g. Faded copper'
  $('deleteEntry').hidden=!record
  $('saveEntry').textContent=record?'Save changes':apply?'Save & apply':'Save'
  const root=$('savedFields')
  root.replaceChildren()
  read=type==='prompt'?promptFields(root,payload,active,!!record):styleFields(root,payload,bikes)
  screen((record?'Edit ':'Save ')+type,false)
  name.focus({preventScroll:true})
 }
 function use(entry,append,index){
  if(writing||locked())return
  try{
   const {payload:p}=entry
   const ok=kind==='style'?applyStyle(p,entry.name):
    applyPrompt(index===null?p:{media:p.media,shots:[p.shots[index]],style:p.style},append,entry)
   if(ok!==false){
    closeDialog()
    flash(kind==='prompt'?(append?'Added to the prompt.':'Prompt loaded. Review any @mentions before queuing.'):'Applied '+entry.name+'.')
   }
  }catch(e){report(e)}
 }
 function clearGenerations(){
  returnToPrompt=null
  for(const release of unmount.splice(0)){
   try{release()}catch{/* One failed preview must not prevent the others from closing. */}
  }
  generations.replaceChildren()
  generations.hidden=true
 }
 function showGenerations(entry,items,opener){
  const scroll=list.scrollTop
  returnToPrompt=()=>{
   screen('My prompts',true)
   list.scrollTop=scroll
   opener.focus({preventScroll:true})
  }
  const back=action('‹ My prompts','back',returnToPrompt,'savedBack')
  list.hidden=true
  generations.hidden=false
  $('savedLabel').textContent=generationCount(items.length)
  $('savedTitle').textContent=entry.name
  generations.append(back,promptSnapshot('Saved prompt',content(entry)))
  if(!items.length)generations.append(el('p','No matching generations in your current history. Use this prompt in Create or refresh History to check earlier results.','savedEmpty'))

  // Load only a few previews at a time, even for a frequently reused prompt.
  let shown=0
  const more=action('Show more','more',()=>load(true),'savedMore')
  function load(moveFocus){
   more.remove()
   const rows=items.slice(shown,shown+6)
   for(const item of rows){
    const card=el('article','','savedGeneration')
    const preview=el('div','','savedResultMedia')
    const time=item.when?new Date(item.when).toLocaleString():'Earlier generation'
    const medium={video:'Video',image:'Image'}[item.media]||item.media||'Result'
    card.append(el('small',medium+' · '+time),el('h3',item.modelName||'Unknown model'),preview)
    if(item.text)card.append(promptSnapshot(item.exact?'Prompt used':'Prompt used · differs from saved',item.text))
    if(item.reuse)card.append(action('Reuse settings','reuse',async()=>{
     if(locked())return report(Error('Wait for the current operation to finish.'))
     closeDialog()
     try{await item.reuse()}catch(e){report(e)}
    },'savedReuse'))
    generations.append(card)
    try{
     const release=item.mount(preview)
     if(typeof release==='function')unmount.push(release)
    }catch{preview.textContent='Preview unavailable.'}
    if(moveFocus&&item===rows[0]){card.tabIndex=-1;card.focus()}
   }
   shown+=rows.length
   if(shown<items.length)generations.append(more)
  }
  load(false)
  generations.scrollTop=0
  back.focus({preventScroll:true})
 }
 function card(entry){
  const row=el('article','','savedEntry'),top=el('div','','savedTop'),details=el('div')
  const p=entry.payload
  if(kind==='style')top.append(sample(bikes,p,entry.name))
  details.append(el('h3',entry.name),el('small',describe(entry)))
  const pin=action(entry.pinned?'★':'☆','pin',()=>change(async()=>{
   await setPinned(entry,!entry.pinned)
   await browse(kind,true)
  }),'savedPin')
  pin.setAttribute('aria-pressed',String(entry.pinned))
  pin.setAttribute('aria-label',(entry.pinned?'Unpin ':'Pin ')+entry.name)
  top.append(details,pin)
  const preview=el('p',content(entry),'savedText')
  row.append(top,preview)
  if(kind==='prompt'&&findResults){
   const open=action('View generations','generations',()=>{
    // History may have refreshed since the user opened the library.
    try{
     const items=findResults(entry)
     updateCount(items.length)
     showGenerations(entry,items,open)
    }catch(e){report(e)}
   },'savedGenerationCount')
   function updateCount(n){
    open.textContent=generationCount(n)
    open.setAttribute('aria-label',open.textContent+' for '+entry.name)
   }
   try{updateCount(findResults(entry).length)}catch{/* Keep the prompt editable if history is unavailable. */}
   row.append(open)
  }
  let index=null
  const actions=el('div','','savedActions')
  const apply=action(p.promptMode==='whole'?'Use prompt':p.duration?'Use sequence':'Use','use',()=>use(entry,false,index),'primary')
  const append=action('Append','append',()=>use(entry,true,index))
  append.hidden=!!p.duration
  if(p.duration&&p.promptMode!=='whole'){
   const choices=[['all','Full sequence · '+durationLabel(p.duration)]]
   p.shots.forEach((text,i)=>{if(text.trim())choices.push([String(i),'Shot '+(i+1)+' only'])})
   const scope=select('',choices,'all')
   scope.removeAttribute('id')
   scope.setAttribute('aria-label','Use part of '+entry.name)
   scope.onchange=()=>{
    index=scope.value==='all'?null:Number(scope.value)
    preview.textContent=index===null?content(entry):p.shots[index]
    append.hidden=index===null
    apply.textContent=index===null?'Use sequence':'Use shot'
   }
   row.append(scope)
  }
  actions.append(action('Edit','edit',()=>editor(kind,p,{record:entry,back:true})))
  if(kind==='prompt')actions.append(append)
  else actions.append(action('Preview','preview',()=>bikes.open(p,entry.name)))
  actions.append(apply)
  row.append(actions)
  return row
 }
 function defaultCard(entry){
  const {payload:p,name}=entry
  const row=el('article','','savedEntry'),top=el('div','','savedTop'),info=el('div')
  info.append(el('h3',name),el('small',p.basePrompt?'Edited default':'Original default'))
  top.append(sample(bikes,p,name),info)
  const actions=el('div','','savedActions')
  actions.append(action('Edit prompt','editDefault',()=>bikes.open(p,name,()=>{
   refreshDefault(p.preset)
   render()
  })),action('Use','use',()=>use(entry,false,null),'primary'))
  row.append(top,el('p',p.basePrompt||originalPrompt(p.preset),'savedText'),actions)
  return row
 }
 function render(){
  results.replaceChildren()
  const query=search.value.trim().toLowerCase()
  const show=kind==='style'&&defaults
  $('styleLibraryTools').hidden=kind!=='style'
  $('showDefaults').setAttribute('aria-pressed',String(show))
  $('showSavedStyles').setAttribute('aria-pressed',String(!show))
  fill.hidden=show||!records.length
  fill.textContent='Generate missing previews'
  const entries=show?[...$('looks').children].slice(1).map(b=>{
   const preset=b.dataset.look
   return {kind,name:styleTitle(preset),payload:{preset,strength:'Balanced',notes:'',basePrompt:defaultPrompt(preset)}}
  }):records
  const filtered=entries.filter(r=>[r.name,describe(r),content(r)].join(' ').toLowerCase().includes(query))
  if(!filtered.length){
   const empty=el('div','','savedEmpty')
   empty.append(el('h3',query?'No matches':'No saved '+kind+'s yet'),
    el('p',query?'Try another name or keyword.':'Tap + New to start one here, or save the current '+kind+' from Create.'))
   results.append(empty)
  }
  for(const record of filtered)results.append(show?defaultCard(record):card(record))
 }
 async function browse(type,retain=false){
  const id=++version
  kind=type;editing=null;read=null;saveSource=undefined
  $('styleLibraryTools').hidden=true
  if(!retain){search.value='';defaults=false}
  screen(kind==='style'?'My styles':'My prompts',true)
  results.replaceChildren(el('p','Loading…'))
  try{
   const rows=await listSaved(kind)
   if(id!==version||!dialog.open)return
   records=rows;count(type,rows.length);render()
  }catch(e){results.replaceChildren();report(e)}
 }
 function closeDialog(){
  clearGenerations()
  dialog.close()
  ++version
  results.replaceChildren()
  $('savedFields').replaceChildren()
  read=editing=null
  saveSource=undefined
  records=[]
 }
 function cancel(){
  if(batch){batch.abort();return}
  if(writing)return
  if(returnToPrompt)return returnToPrompt()
  if(!form.hidden&&returnToList)void browse(kind,true)
  else closeDialog()
 }
 form.onsubmit=event=>{
  event.preventDefault()
  change(async()=>{
   const payload=read()
   const item=await saveEntry({kind,name:name.value,payload,id:editing?.id,revision:editing?.revision})
   let linkFailed=false
   if(kind==='prompt'&&onSave){
    try{await onSave(item,saveSource,editing)}catch{linkFailed=true}
   }
   if(applyOnSave)applyStyle(item.payload,item.name,true)
   if(returnToList){defaults=false;await browse(kind,true)}
   else{
    closeDialog()
    flash('Saved “'+item.name+'” to My '+kind+'s.')
    void counts()
   }
   if(linkFailed)report(Error('Prompt saved, but its generation link could not be updated.'))
  })
 }
 $('deleteEntry').onclick=()=>{
  if(!editing||!confirm('Delete “'+editing.name+'” here and on synced devices? Existing drafts and jobs will keep their copies.'))return
  change(async()=>{
   await deleteEntry(editing)
   await browse(kind,true)
  })
 }
 $('newEntry').onclick=()=>editor(kind,kind==='style'?{preset:'none',notes:'',strength:'Balanced'}:
  {media:readPrompt().media,shots:['']},{back:true})
 $('myPrompts').onclick=()=>browse('prompt')
 $('myStyles').onclick=()=>browse('style')
 $('savePrompt').onclick=()=>{
  try{const draft=readPrompt();editor('prompt',draft,{active:draft.active})}
  catch(e){report(e)}
 }
 $('saveStyle').onclick=()=>{
  try{const style=readStyle();if(style)editor('style',style,{apply:true})}
  catch(e){report(e)}
 }
 $('savedCancel').onclick=cancel
 $('savedClose').onclick=()=>{if(!writing)closeDialog()}
 dialog.oncancel=e=>{e.preventDefault();cancel()}
 dialog.onclose=()=>{if(!dialog.open)clearGenerations()}
 search.oninput=render
 window.addEventListener('focus',()=>{if(!dialog.open)void counts()})
 void counts()
 return {refresh:async()=>{
  await counts()
  if(dialog.open&&!list.hidden&&!writing)await browse(kind,true)
 },savePrompt:(payload,source)=>editor('prompt',payload,{source}),saveStyle:payload=>editor('style',payload)}
}
