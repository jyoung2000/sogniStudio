// Prompts and styles are personal to this browser profile or Android WebView.
// This database is independent of the render queue and its media.
import {shotPlan} from './engine.mjs'
const database='TakechainSaved'
const storeName='entries'
const conflict='This item changed or was deleted in another tab. Reopen your library and try again.'
const unavailable='Could not access your saved library. Check site storage permissions and available space.'

function checkKind(kind){
 if(kind!=='prompt'&&kind!=='style')throw Error('Choose a prompt or style library.')
}

// Rebuild the payload explicitly. A draft may also contain a key, uploaded files,
// rendered media and other private data that must not end up in this library.
function styleFields(style){
 const {preset,strength,notes}=style??{}
 if([preset,strength,notes].some(v=>typeof v!=='string'))throw Error('Choose a style and check its strength and notes.')
 const base=style.basePrompt
 if(base!==undefined&&(typeof base!=='string'||!base.trim()||base.length>600))throw Error('Check the base style prompt.')
 return {preset,strength,notes,...(base!==undefined?{basePrompt:base}:{})}
}
function payloadFields(kind,payload){
 if(kind==='style')return styleFields(payload)
 const {media,shots,identity,duration,style,promptMode}=payload??{}
 if(typeof media!=='string'||!media.trim())throw Error('Choose a media type for the prompt.')
 if(!Array.isArray(shots)||shots.length>40||![...shots].every(s=>typeof s==='string')||!shots.some(s=>s.trim()))
  throw Error('Write at least one prompt and use up to 40 shots.')
 const result={media,shots:[...shots]}
 if(duration!==undefined){
  if(!Number.isInteger(duration)||duration<5||duration>600)throw Error('Choose 5–600 whole seconds.')
  result.duration=duration
 }
 // Older scripts omit the mode. Only store it for a single video brief,
 // whose remaining render slots must be empty, never hidden user input.
 if(promptMode==='whole'){
  if(media!=='video'||duration===undefined||shots.length!==shotPlan(duration).length||
     shots.slice(1).some(text=>text!==''))throw Error('Use one prompt for the full video or save separate shot prompts.')
  result.promptMode='whole'
 }
 if(identity!==undefined){
  if(typeof identity!=='string')throw Error('Enter character details as text.')
  result.identity=identity
 }
 if(style!==undefined){
  result.style=styleFields(style)
  if(typeof style.customName==='string'&&style.customName.trim())
   result.style.customName=style.customName.trim().slice(0,80)
 }
 return result
}
function record({id,kind,name,payload,revision,pinned,updated}){
 return {id,kind,name,payload,revision,pinned,updated}
}
export function openSavedDB(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(database,1)
  req.onupgradeneeded=()=>{
   const entries=req.result.createObjectStore(storeName,{keyPath:'id'})
   entries.createIndex('names',['kind','nameKey'],{unique:true})
   entries.createIndex('kind','kind')
   entries.createIndex('updated','updated')
  }
  req.onsuccess=()=>resolve(req.result)
  req.onerror=()=>reject(Error(unavailable))
 })
}
async function transact(kind,mode,run){
 checkKind(kind)
 let db
 try{
  db=await openSavedDB()
  return await new Promise((resolve,reject)=>{
   const tx=db.transaction(storeName,mode)
   let result,reason
   tx.oncomplete=()=>resolve(result)
   tx.onabort=()=>reject(Error(reason||(tx.error?.name==='ConstraintError'
    ?'A '+kind+' with this name already exists. Choose a different name.'
    :unavailable)))
   run(tx.objectStore(storeName),value=>{result=value},message=>{reason=message;tx.abort()})
  }).then(value=>{
   if(mode==='readwrite')window.dispatchEvent(new Event('librarychange'))
   return value
  })
 }catch(error){
  if(error instanceof DOMException||!db)throw Error(unavailable)
  throw error
 }finally{db?.close()}
}

export async function listSaved(kind){
 return transact(kind,'readonly',(entries,done)=>{
  const req=entries.index('kind').getAll(kind)
  req.onsuccess=()=>done(req.result.map(record).sort((a,b)=>b.pinned-a.pinned||b.updated-a.updated))
 })
}

// Read the latest revision and apply each edit within one readwrite transaction.
// The unique names index also protects concurrent creates from separate tabs.
function change({kind,id,revision},edit){
 const creating=id===undefined&&revision===undefined
 if(!creating&&(typeof id!=='string'||!id||!Number.isSafeInteger(revision)))throw Error(conflict)
 return transact(kind,'readwrite',(entries,done,abort)=>{
  function apply(current){
   if(!creating&&(!current||current.kind!==kind||current._deleted||current.revision!==revision))return abort(conflict)
   if(!edit){
    if(current._sync)entries.put({id,_deleted:kind,revision:revision+1,_sync:current._sync})
    else entries.delete(id)
    done(record(current))
    return
   }
   const next=edit(current)
   if(current?._sync)next._sync=current._sync
   // Multiple changes may share one millisecond. Keep recency unambiguous.
   const latest=entries.index('updated').openKeyCursor(null,'prev')
   latest.onsuccess=()=>{
    next.updated=Math.max(Date.now(),(latest.result?.key??0)+1)
    next.revision=(revision??0)+1
    if(creating)entries.add(next)
    else entries.put(next)
    done(record(next))
   }
  }
  if(creating)apply()
  else{
   const req=entries.get(id)
   req.onsuccess=()=>apply(req.result)
  }
 })
}

function fieldsFor({kind,name,payload,id}){
 checkKind(kind)
 name=typeof name==='string'?name.trim():''
 if(!name||name.length>80||/[\r\n\0]/.test(name))throw Error('Enter a name of 1–80 characters.')
 return {id:id??crypto.randomUUID(),kind,name,nameKey:name.normalize('NFC').toLowerCase(),payload:payloadFields(kind,payload)}
}
export async function saveEntry({kind,name,payload,id,revision,pinned}){
 if(pinned!==undefined&&typeof pinned!=='boolean')throw Error('Choose whether to pin this item.')
 const fields=fieldsFor({kind,name,payload,id})
 return change({kind,id,revision},current=>({...fields,pinned:pinned??current?.pinned??false}))
}

// One approval, one transaction. A conflict in either collection rolls back
// both additions. Only the approved wording goes into the syncable records.
export async function saveCapturedStyle({name,notes,savePrompt=false}){
 if(typeof notes!=='string'||!notes.trim()||notes.length>600||/@[\w-]+|\0/.test(notes))
  throw Error('Use 1–600 characters of style direction without @mentions.')
 if(typeof savePrompt!=='boolean')throw Error('Choose whether to save the style prompt.')
 const rows=[fieldsFor({kind:'style',name,payload:{preset:'none',strength:'Balanced',notes}})]
 if(savePrompt)rows.push(fieldsFor({kind:'prompt',name,payload:{media:'image',shots:[notes]}}))
 return transact('style','readwrite',(entries,done,abort)=>{
  const latest=entries.index('updated').openKeyCursor(null,'prev')
  latest.onsuccess=()=>{
   let updated=Math.max(Date.now(),(latest.result?.key??0)+1)
   const result={}
   for(const fields of rows){
    const row={...fields,updated:updated++,revision:1,pinned:false}
    const adding=entries.add(row)
    adding.onerror=event=>{
     if(adding.error?.name==='ConstraintError'){
      event.preventDefault()
      abort('A '+row.kind+' with this name already exists. Choose a different name.')
     }
    }
    result[row.kind]=record(row)
   }
   done(result)
  }
 })
}
export async function setPinned(entry,pinned){
 if(typeof pinned!=='boolean')throw Error('Choose whether to pin this item.')
 if(!entry?.id)throw Error(conflict)
 return change(entry,current=>({...current,pinned}))
}
export async function deleteEntry(entry){
 if(!entry?.id)throw Error(conflict)
 return change(entry,null)
}
