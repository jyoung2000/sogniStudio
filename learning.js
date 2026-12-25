// A local preference library, separate from saved prompts, media and sync.
// Only an explicit context() request with sharing enabled can read out excerpts.
const historyLimit=300, ratingLimit=600
const blank=()=>({share:true,paused:false,items:[]})

function excerpt(value,limit){
 if(typeof value!=='string')return ''
 return value.slice(0,8192)
  .replace(/\b(?:[a-z][a-z0-9+.-]{0,20}:\/\/|(?:data|blob):|www\.)\S+/gi,' ')
  .replace(/\b(?:(?:bearer|api[ _-]?key|access[ _-]?token|password)\b\s*[:=]?|(?:secret|signature|token)\s*[:=])\s*\S+/gi,' ')
  .replace(/\b(?:sk[-_][\w.-]+|[a-z0-9]{64,})/gi,' ')
  .replace(/\s+/g,' ').trim().slice(0,limit)
}

function sample(input){
 const id=String(input?.id??'').trim()
 if(!id||id.length>400||/:\/\/|\b(?:data|blob):/i.test(id))return
 // A job or a draft can contain an API key, signed URLs and binary media.
 // Never copy the object wholesale or send identifiers to a model.
 const model=excerpt(input.model,180)
 return {
  id,kind:['prompt','reverse'].includes(input.kind)?input.kind:'generation',
  model:/^(unknown( model)?|n\/a|null|undefined)$/i.test(model)?'':model,
  media:input.media==='image'||input.media==='video'?input.media:'',
  text:excerpt(input.text,900),notes:excerpt(input.notes,160),
  created:Number(input.created)||Date.parse(input.created)||Date.now()
 }
}

function terms(text){
 return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[])
  .filter(w=>w.length>1&&!['the','of','to','and','in','with','for','an','on','is','it','at'].includes(w)))
}

// Keep the changed passage even when the correction is near the end of a
// long screenplay. Redact both versions before finding the first difference.
function correction(before,text,feedback){
 const a=excerpt(before,8192),b=excerpt(text,8192),note=excerpt(feedback,180)
 if(!b)throw Error('Enter the wording you want Screenwriter to learn.')
 if(a===b&&!note)throw Error('Change the wording or add a lesson first.')
 let i=0
 while(i<a.length&&a[i]===b[i])i++
 const start=Math.max(0,i-70)
 const clip=value=>value.slice(start,start+320).trim()
 return {before:a===b?'':clip(a),text:clip(b),feedback:note}
}

function matchingLessons(items,keywords){
 const score=item=>{
  const words=terms([item.before,item.text,item.feedback].join(' '))
  let n=0
  for(const w of keywords)if(words.has(w))n++
  return n/Math.sqrt(Math.max(1,keywords.size*words.size))
 }
 return items.filter(i=>i.kind==='lesson').map(i=>({i,score:score(i)}))
  .sort((a,b)=>b.score-a.score||b.i.created-a.i.created).slice(0,2)
  .map(({i})=>({before:i.before||undefined,preferred:i.text,why:i.feedback||undefined}))
}

// Aggregate votes for equivalent prompts without conflating individual outputs.
// A tied prompt has no trustworthy direction. An unrated job isn't a success.
function selectExamples(profile,{model,media,text}){
 if(!profile.share||profile.paused||!model||!['image','video'].includes(media))return
 const key=s=>s.toLowerCase().replace(/\s+/g,' ').trim()
 const query=key(excerpt(text,900)),keywords=terms(query)
 const items=profile.items.filter(item=>item.model===model&&item.media===media&&item.text)
 const result={}
 const superseded=new Set()
 for(const item of items)if(item.kind==='lesson'&&item.before)superseded.add(key(item.before))
 for(const lesson of matchingLessons(items,keywords)){
  const corrections=[...(result.corrections||[]),lesson]
  if(JSON.stringify({corrections}).length<=1800)result.corrections=corrections
 }
 const groups=new Map()
 for(const item of items){
  if(item.kind==='lesson'||superseded.has(key(item.text)))continue
  const id=key(item.text),group=groups.get(id)||{votes:0}
  const bucket=item.vote>0?'prefer':item.vote<0?'avoid':'unrated'
  group.votes+=item.vote||0
  if(!group[bucket]||item.created>group[bucket].created)group[bucket]=item
  groups.set(id,group)
 }
 const ranked=[]
 for(const [id,group] of groups){
  // Keep specific guidance when the same prompt produced a hit and a
  // miss. Without notes, equal votes contain no directional information.
  const mixed=!group.votes&&group.prefer&&group.avoid
  if(mixed&&!group.prefer.feedback&&!group.avoid.feedback)continue
  if(!mixed&&!group.votes&&id===query)continue
  const bucket=group.votes>0?'prefer':group.votes<0?'avoid':'unrated'
  const item=mixed?{...group.prefer,feedback:[
   group.prefer.feedback&&'Liked '+group.prefer.feedback,
   group.avoid.feedback&&'Disliked '+group.avoid.feedback
  ].filter(Boolean).join(' · ')}:group[bucket]
  const words=terms(item.text+' '+item.notes)
  let matches=0
  for(const word of keywords)if(words.has(word))matches++
  if(!matches&&keywords.size&&bucket==='unrated'&&!mixed)continue
  const relevance=matches/Math.sqrt(Math.max(1,keywords.size*words.size))
  const score=relevance+Math.min(4,Math.abs(group.votes))*.1+(item.feedback ? 0.01 : 0)
  ranked.push({bucket,item,score})
 }
 ranked.sort((a,b)=>b.score-a.score||b.item.created-a.item.created)
 for(const bucket of ['prefer','avoid','unrated']){
  for(const entry of ranked){
   if(entry.bucket!==bucket)continue
   const {kind,text,notes,feedback}=entry.item
   const row={kind,text:text.slice(0,320)}
   if(notes)row.notes=notes.slice(0,100)
   if(feedback)row.feedback=feedback
   const list=[...(result[bucket]||[]),row]
   if(JSON.stringify({...result,[bucket]:list}).length<=3000)result[bucket]=list
   if(result[bucket]?.length===2)break
  }
 }
 if(Object.keys(result).length)return result
}

function openMemory(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open('TakechainLearning',1)
  req.onupgradeneeded=()=>req.result.createObjectStore('profiles')
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(req.error)
 })
}

// A single read/modify/write transaction prevents lost votes from other tabs.
// Profiles are bounded. Updating a job never counts it as another generation.
async function transaction(owner,change){
 const db=await openMemory()
 try{
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction('profiles',change?'readwrite':'readonly')
   const store=tx.objectStore('profiles'),req=store.get(owner)
   let data
   req.onsuccess=()=>{
    data=req.result||blank()
    if(change&&change(data)!==false)store.put(data,owner)
   }
   tx.oncomplete=()=>resolve(data)
   tx.onabort=()=>reject(tx.error)
  })
 }finally{db.close()}
}

function remember(data,item,action,value){
 if(data.paused)return false
 const index=data.items.findIndex(i=>i.id===item.id)
 const prev=data.items[index]
 const next={...item,vote:prev?.vote||0,feedback:prev?.feedback||''}
 if(item.kind==='lesson')next.feedback=item.feedback
 if(prev){
  for(const field of ['model','media','notes','text'])if(!next[field])next[field]=prev[field]
  next.created=prev.created
 }
 if(action==='vote')next.vote=next.vote===value?0:value
 if(action==='feedback')next.feedback=excerpt(value,180)
 if(!action&&prev&&JSON.stringify(prev)===JSON.stringify(next))return false
 if(index>=0)data.items.splice(index,1)
 data.items.unshift(next)
 let rated=0,other=0
 data.items=data.items.filter(row=>row.kind==='lesson'||row.vote||row.feedback?++rated<=ratingLimit:++other<=historyLimit)
}

const icon='<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M3 10h4v11H3zM7 10c3-2 5-5 5-8 4 0 4 4 3 7h4q3 0 2 4l-2 6q-.5 2-3 2H7z"/></svg>'

export function setupLearning({scope,flash=()=>{}}){
 const settings=document.getElementById('learningSettings')
 const cards=new WeakMap()
 let profile,active,hinted=false,revision=0,reset=0
 if(settings)settings.innerHTML=`
  <div class="spread"><h2>Prompt learning</h2><small id="learningCount" role="status"></small></div>
  <p>Teach a correction in Screenwriter or rate individual results. Lessons are kept separately for each model. New profiles use selected examples in AI requests by default. Turn this off to keep examples on this device.</p>
  <details id="learningReview">
   <summary>Review stored examples</summary>
   <small>Keep up to ${ratingLimit} rated or annotated examples and ${historyLimit} other recent examples. Forgetting an example also removes its rating and note.</small>
   <select id="learningModel" aria-label="Filter examples by model"></select>
   <div id="learningList"></div>
   <button id="learningMore" type="button" hidden>Show more</button>
  </details>
  <label><input id="learningShare" type="checkbox" disabled>Use my examples in AI requests</label>
  <small>Send selected excerpts and notes to Sogni when you use Director, Screenwriter or reverse engineering. No background AI requests.</small>
  <label><input id="learningPause" type="checkbox" disabled>Pause recording and personalization</label>
  <button id="learningClear" type="button" disabled>Clear learning history</button>`
 const share=settings?.querySelector('#learningShare'),pause=settings?.querySelector('#learningPause')
 const count=settings?.querySelector('#learningCount'),clear=settings?.querySelector('#learningClear')
 const review=settings?.querySelector('#learningReview'),model=settings?.querySelector('#learningModel')
 const list=settings?.querySelector('#learningList'),more=settings?.querySelector('#learningMore')
 let limit=12

 function reviewItems(){
  const items=profile?.items||[]
  list.replaceChildren()
  const filter=model.value
  model.replaceChildren(new Option('All models',''))
  more.hidden=true
  if(!review.open)return
  const label=item=>item.model||'Unknown model'
  const models=[...new Set(items.map(label))].sort()
  for(const name of models)model.add(new Option(name,name))
  if(models.includes(filter))model.value=filter
  const visible=items.filter(i=>!model.value||label(i)===model.value)
  if(!visible.length)list.textContent='No stored examples.'
  more.hidden=visible.length<=limit
  for(const item of visible.slice(0,limit)){
   const row=document.createElement('div')
   const add=(tag,text)=>{
    const el=document.createElement(tag)
    el.textContent=text
    row.append(el)
    return el
   }
   add('small',[label(item),item.media,item.kind,item.kind==='lesson'?'Saved correction':item.vote>0?'Thumbs up':item.vote<0?'Thumbs down':'Unrated'].filter(Boolean).join(' · '))
   if(item.before)add('small','Before · '+item.before)
   add('p',(item.kind==='lesson'?'Preferred · ':'')+(item.text||'No prompt available'))
   if(item.notes)add('small',item.notes)
   if(item.feedback)add('blockquote',item.feedback)
   const forget=add('button','Forget')
   forget.type='button'
   const owner=active
   forget.onclick=()=>{
    if(scope()===owner&&confirm('Forget this example, its rating and any note?')){
     reset++
     update(data=>{data.items=data.items.filter(i=>i.id!==item.id)})
    }
   }
   list.append(row)
  }
 }

 function draw(group,rows){
  const card=cards.get(group)
  if(!card)return
  const row=card.owner===active?rows.get(card.id):null
  const disabled=!profile||profile.paused||card.owner!==active
  for(const button of group.querySelectorAll('button'))button.disabled=disabled
  card.up.setAttribute('aria-pressed',String(row?.vote===1))
  card.down.setAttribute('aria-pressed',String(row?.vote===-1))
  card.note.textContent=profile?.paused?'Learning paused':row?.feedback?'Edit note':'Add note'
  if(disabled||(!row&&card.stored))card.editor.hidden=true
  card.stored=!!row
  card.note.setAttribute('aria-expanded',String(!card.editor.hidden))
  if(card.editor.hidden)card.field.value=row?.feedback||''
 }

 function render(){
  const rows=new Map(profile?.items.map(item=>[item.id,item]))
  if(settings){
   reviewItems()
   pause.disabled=share.disabled=!profile
   share.checked=!!profile?.share
   pause.checked=!!profile?.paused
   clear.disabled=!rows.size&&!profile?.share
   count.textContent=profile?rows.size+(rows.size===1?' example · ':' examples · ')+profile.items.filter(i=>i.vote).length+' rated':active?'Storage unavailable':'Waiting for account'
  }
  for(const group of document.querySelectorAll('.learningRating'))draw(group,rows)
 }

 async function update(change){
  const owner=scope(),version=++revision
  if(owner!==active){
   hinted=false
   reset++
   active=owner
   profile=undefined
   render()
  }
  try{
   if(!owner)return
   const data=await transaction(owner,change)
   if(version===revision&&owner===scope()){
    profile=data
    render()
   }
  }catch{
   if(version===revision){
    profile=undefined
    render()
    if(change)flash('Could not save prompt learning. Check storage permissions and available space.')
   }
  }
 }
 const refresh=()=>update()
 async function teach({model,media,before,text,feedback,edits}){
  const owner=scope(),started=reset
  if(!owner||owner!==active||!profile)throw Error('Wait for the current learning profile to load.')
  model=excerpt(model,180)
  if(!model||!['image','video'].includes(media))throw Error('Choose a generation model for this lesson.')
  const changes=edits||[{before,text,feedback}]
  if(!changes.length||changes.length>41)throw Error('Choose up to 40 shots and their continuity note.')
  const lessons=changes.map(c=>({kind:'lesson',model,media,...correction(c.before,c.text,c.feedback),
   id:'lesson/'+crypto.randomUUID(),created:Date.now()}))
  let written=false,sharing=false
  await update(data=>{
   if(owner!==scope()||started!==reset||data.paused)return false
   sharing=data.share
   for(const lesson of lessons){
    // The latest revision supersedes a conflicting correction on the same input.
    data.items=data.items.filter(i=>!(i.kind==='lesson'&&i.model===model&&i.media===media&&
     (lesson.before?i.before===lesson.before:!i.before&&i.text===lesson.text)))
    remember(data,lesson)
   }
   written=true
  })
  if(owner!==scope()||started!==reset)throw Error('The active profile changed. Check your learning history.')
  if(!written||!profile)throw Error(profile?.paused?'Learning is paused in Settings.':'Could not save this lesson.')
  return (lessons.length===1?'Lesson saved':lessons.length+' lessons saved')+(sharing?' for this model.':' locally. Sharing is off.')
 }
 if(settings){
  review.ontoggle=()=>{limit=12;reviewItems()}
  model.onchange=()=>{limit=12;reviewItems()}
  more.onclick=()=>{limit+=12;reviewItems()}
  share.onchange=()=>{
   const checked=share.checked
   share.disabled=true
   update(data=>{data.share=checked})
  }
  pause.onchange=()=>{
   const checked=pause.checked
   pause.disabled=true
   update(data=>{data.paused=checked})
  }
  clear.onclick=()=>{
   if(confirm('Clear all prompt examples, ratings and notes for this profile and turn off sharing? Saved prompts and generations will stay.')){
    reset++
    update(data=>{data.items=[];data.share=false})
   }
  }
 }
 refresh()

 function record(example){
  const item=sample(example)
  if(!item?.text)return
  return update(data=>remember(data,item))
 }

 async function context(query){
  const owner=scope()
  try{
   // Always read current consent, even if it changed in another tab.
   if(!owner||settings&&(!share.checked||pause.checked))return
   const data=await transaction(owner)
   if(owner===scope())return selectExamples(data,query)
  }catch{/* Personalization is optional. Generation can proceed without it. */}
 }

 function mount(container,example){
  const item=sample(example)
  if(!item)return
  const owner=scope()
  const group=document.createElement('div')
  group.className='learningRating'
  group.setAttribute('role','group')
  group.setAttribute('aria-label','Rate this result')
  group.innerHTML=`
   <button type="button" aria-label="Thumbs up" title="More like this">${icon}</button>
   <button type="button" aria-label="Thumbs down" title="Less like this">${icon}</button>
   <button type="button" class="learningNote">Add note</button>
   <div hidden>
    <textarea maxlength="180" rows="2" aria-label="Feedback for this result" placeholder="What worked or should change?"></textarea>
    <button type="button">Save note</button><button type="button">Cancel</button>
   </div>`
  const [up,down,note,save,cancel]=group.querySelectorAll('button')
  const editor=group.querySelector('div'),field=group.querySelector('textarea')
  const resolve=example.resolve
  const edit=async(action,value)=>{
   if(!owner||scope()!==owner||group.hasAttribute('aria-busy'))return
   const started=reset
   if(typeof resolve==='function'&&(!item.text||!item.model||!item.media)){
    group.setAttribute('aria-busy','true')
    try{
     const info=await resolve()
     if(info)Object.assign(item,sample({...item,...info,id:item.id}))
    }catch{/* Still retain the vote locally when the remote job has expired. */}
    finally{group.removeAttribute('aria-busy')}
   }
   if(scope()!==owner||reset!==started)return
   await update(data=>remember(data,item,action,value))
   if(scope()!==owner||!profile||profile.paused||reset!==started)return
   if(!item.text||!item.model||!item.media)flash('This rating stays local because prompt or model details are unavailable.')
   else if(!hinted&&!profile.share&&action==='vote'){
    hinted=true
    flash('Rating saved on this device. Enable examples in Settings under Prompt learning to use ratings with AI.')
   }
  }
  up.onclick=()=>edit('vote',1)
  down.onclick=()=>edit('vote',-1)
  note.onclick=()=>{
   editor.hidden=!editor.hidden
   note.setAttribute('aria-expanded',String(!editor.hidden))
   if(!editor.hidden)field.focus()
  }
  cancel.onclick=()=>{
   editor.hidden=true
   note.setAttribute('aria-expanded','false')
   field.value=profile?.items.find(i=>i.id===item.id)?.feedback||''
   note.focus()
  }
  save.onclick=()=>{editor.hidden=true;edit('feedback',field.value);note.focus()}
  cards.set(group,{id:item.id,owner,up,down,note,editor,field})
  container.append(group)
  draw(group,new Map([[item.id,profile?.items.find(i=>i.id===item.id)]]))
  return group
 }
 return {record,context,mount,refresh,teach}
}
