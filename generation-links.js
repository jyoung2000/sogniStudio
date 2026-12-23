// Relate saved text to immutable queue snapshots and the loaded account history.
// A link is an ID pair, never a copy of a project, a prompt or an expiring URL.
import {workflowText,workflowTarget} from './history-draft.js'
import {listedPrompt} from './history-import.js'
import {mediaKind,renderIndex,jobKind,renderId} from './history-media.js'
import {listSaved} from './saved-store.js'

const clean=s=>(s||'').normalize('NFC').trim().replace(/\s+/g,' ')
const time=j=>Number(j.finished||j.created)||Date.parse(j.finished||j.created)||0
export function details(j,render){
 const cloud=j.mode==='workflow'
 const target=cloud?workflowTarget(j.params):null
 const shots=cloud?[workflowText(j.params)]:j.origin==='remote'?[listedPrompt(j.record,render)]:j.shots||[]
 const media=mediaKind(j.media,j.ext)||(/video/i.test(target?.step?.toolName)?'video':/image/i.test(target?.step?.toolName)?'image':'')
 const model=cloud?target?.args?.model||target?.args?.modelId||'':j.model
 return {id:j.uid+(render?'/'+render:''),model,media,shots,kind:'generation',created:time(j),
  text:shots.filter(Boolean).join('\n'),notes:j.visualStyle?.direction}
}
function matches(p,j,info){
 if(p.media!==(j.mode==='workflow'?'workflow':info.media))return false
 const target=p.shots.map(clean),shots=info.shots.map(clean)
 if(!p.duration&&target.length===1)return !!target[0]&&shots.includes(target[0])
 if((p.promptMode==='whole')!==(j.promptMode==='whole'))return false
 return target.length===shots.length&&target.every((s,i)=>s===shots[i])&&
  clean(p.identity)===clean(j.identity)&&p.duration===(j.duration??shots.length*15)
}
export function generationLinks({jobs,linked=()=>[],remote,learning,scope,mount,reuse,label,selected}){
 const used=new Map(),recovered=new Map()
 // Track the text actually inserted, including an appended shot. A replaced
 // draft shouldn't remain attributed to a prompt that was discarded.
 function applied(entry,p,append){
  if(!append&&p.duration)used.clear()
  if(entry)used.set(entry.id,p.shots.map(clean).filter(Boolean))
 }
 // Keep explicit ancestry across a Screenwriter edit, while still
 // allowing a subsequently replaced prompt to break the association.
 function rewritten(before,after){
  for(const [id,values] of used){
   const changed=values.map(text=>{
    const i=before.findIndex(s=>clean(s).includes(text))
    return i>=0?clean(after[i]):''
   })
   if(changed.every(Boolean))used.set(id,changed)
   else used.delete(id)
  }
 }
 function reset(){used.clear()}
 function changeAccount(){reset();recovered.clear()}
 function remember(j,info){
  if(j.origin&&info.text)recovered.set(info.id,info)
 }
 async function promptIds(job){
  const info=details(job),ids=new Set()
  for(const [id,values] of used)if(values.length&&values.every(text=>info.shots.some(s=>clean(s).includes(text))))ids.add(id)
  try{
   for(const entry of await listSaved('prompt'))if(matches(entry.payload,job,info))ids.add(entry.id)
  }catch{} // Library storage is optional for queuing.
  return [...ids]
 }
 function rows(){
  const list=[],localIds=new Set()
  for(const j of [...jobs,...linked()]){
   if(j.archiveCopy)continue
   if(j.state!=='Done')continue
   list.push([j,details(j)])
   if(j.remote)localIds.add(j.remote)
   if(j.projectIds?.length===1)localIds.add(j.projectIds[0])
  }
  for(const j of remote()){
   const ids=j.origin==='remote'?renderIndex(j.record):[]
   if(localIds.has(j.id)&&ids.length<=1)continue
   for(const id of ids.length?ids:[undefined]){
    const row=id?{...j,onlyRender:id}:j
    let info=details(row,id)
    if(!info.text&&recovered.has(info.id))info=recovered.get(info.id)
    if(id)info.media=jobKind(j.record.jobs.find(f=>renderId(f)===id))||info.media
    list.push([row,info])
   }
  }
  return list
 }
 // Keep links to older results after editing a prompt. Local job links
 // travel with the queue. Account-only associations stay in this profile.
 const indexKey=id=>'takechain.links.'+scope()+'.'+id
 function links(id){
  try{return new Set(JSON.parse(localStorage.getItem(indexKey(id))||'[]'))}catch{return new Set()}
 }
 let snapshot
 function results(entry){
  // All cards in a single library paint share an account scan.
  if(!snapshot){snapshot=rows();queueMicrotask(()=>{snapshot=null})}
  const ids=links(entry.id),items=[]
  for(const [j,info] of snapshot){
   const exact=matches(entry.payload,j,info)
   if(!exact&&!j.promptIds?.includes(entry.id)&&!ids.has(info.id)&&!ids.has(j.uid))continue
   items.push({id:info.id,modelName:label(j),media:info.media,when:time(j),text:info.text,exact,
    mount:container=>mount(container,j),reuse:()=>reuse(j)})
  }
  return items.sort((a,b)=>b.when-a.when)
 }
 async function onSave(entry,source,previous){
  const p=entry.payload
  const ids=links(entry.id)
  if(source?.resultId)ids.add(source.resultId)
  for(const [j,info] of rows()){
   if(matches(p,j,info)||previous&&matches(previous.payload,j,info))ids.add(info.id)
  }
  if(ids.size)localStorage.setItem(indexKey(entry.id),JSON.stringify([...ids].slice(-4000)))
  const model=source?.model||selected(p.media)
  if(model)await learning.record({id:'prompt/'+entry.id,kind:'prompt',model,
   media:source?.media||p.media,text:p.shots.join('\n')})
 }
 return {promptIds,applied,rewritten,reset,changeAccount,results,onSave,remember}
}
