// The account can contain models that are newer than the installed catalog.
const allowed=new Set(['image','video','audio','model'])
export function mediaKind(...values){
 for(const value of values){
  if(typeof value!=='string')continue
  const type=value.toLowerCase().split(/[?#;]/,1)[0]
  const name=type.split('/')[0]
  if(allowed.has(name))return name
  const ext=type.split('.').pop()
  if(/^(jpe?g|png|webp|avif|gif)$/.test(ext))return 'image'
  if(/^(mp4|webm|mov|m4v)$/.test(ext))return 'video'
  if(/^(wav|mp3|aac|m4a|ogg|flac)$/.test(ext))return 'audio'
 }
}
export function outputLink(file){
 return [file?.resultUrl,file?.result_url,file?.result?.videoUrl,file?.result?.video_url,file?.result?.url,file?.result?.imageUrl,file?.url].map(link).find(Boolean)
}
export function jobKind(file){
 if(link(file?.result?.videoUrl)||link(file?.result?.video_url))return 'video'
 return mediaKind(file?.kind,file?.mediaType,file?.mimeType,file?.contentType,file?.type,
  file?.result?.contentType,file?.result?.mimeType,file?.result?.mediaType,file?.result?.media_type,file?.result?.content_type,file?.outputFormat,file?.result?.outputFormat,file?.media_type,file?.mime_type,file?.content_type,outputLink(file))||
   (Array.isArray(file?.result?.artifacts)?file.result.artifacts.filter(f=>f&&f.success!==false).map(f=>mediaKind(f.contentType,f.mimeType)).find(Boolean):undefined)
}
export const validID=id=>typeof id==='string'&&/^[\w-]{1,160}$/.test(id)
export const renderId=x=>x?.imgID||x?.imgId||x?.img_id||x?.imageId||x?.image_id||x?.id
export const restricted=x=>x?.userCanceled||x?.sensitiveContentWithheld||x?.sensitive_content_withheld||x?.urlUnavailable==='sensitiveContent'||
 x?.url_unavailable==='sensitiveContent'||x?.media_encrypted||(x?.triggered_nsfw_filter===true&&x?.nsfw_detected!==true)||
 x?.mediaEncrypted||(x?.triggeredNSFWFilter===true&&x?.nsfwDetected!==true)
const rows=value=>Array.isArray(value)?value:[]
const playable=kind=>['image','video','audio'].includes(kind)
const delivered=x=>['jobCompleted','completed'].includes(x?.status)
const link=value=>typeof value==='string'&&/^https:\/\//i.test(value)?value:undefined

// Never persist signed URLs, account data, prompts or reference images in the
// project index. The render IDs let a saved record find its own local backup.
export function renderIndex(record){
 if(restricted(record))return []
 const jobs=rows(record?.jobs)
 const blocked=new Set(jobs.filter(x=>restricted(x)||restricted(x?.result)||restricted(x?.parentRequest)).map(renderId))
 return [...new Set(jobs.filter(delivered).map(renderId).filter(id=>validID(id)&&!blocked.has(id)))]
}

// Keep the SDK's normal completion and media lookup rules. A render's stored
// URL can expire before the backed-up bytes or the right to get a new URL.
export async function projectMedia(client,j,signal){
 if(!validID(j.id)||restricted(j.record)||restricted(j.statusRecord))return []
 const originals=rows(j.record?.jobs)
 const blocked=new Set(originals.filter(x=>restricted(x)||restricted(x?.result)||restricted(x?.parentRequest)).map(renderId))
 let result,denied=false
 try{result=await client.projects.getResult(j.id,{kind:j.media})}
 catch(e){denied=[401,403,429].includes(e?.status)}
 signal.throwIfAborted()
 if(restricted(result)||restricted(result?.result))return []
 const current=rows(result?.jobs)
 for(const job of current)if(restricted(job)||restricted(job?.result))blocked.add(renderId(job))
 const known=new Set(current.map(renderId))
 // A project response can be truncated. Only use previously indexed, already
 // delivered IDs for omitted renders. Look those up in the local backup.
 const extra=originals.filter(x=>delivered(x)&&!known.has(renderId(x)))
 const found=new Map()
 for(const job of [...current,...extra]){
  const id=renderId(job)
  if(!validID(id)||blocked.has(id)||restricted(job)||!delivered(job)||found.has(id))continue
  const source=originals.find(x=>renderId(x)===id)
  const kind=jobKind(job)||jobKind(source)||j.media
  if(!playable(kind))continue
  const url=denied?undefined:outputLink(job)||outputLink(source)
  const refresh=!denied&&(!job.urlUnavailable||job.urlUnavailable==='unknownMediaKind')?async()=>{
   const p={jobId:j.id,type:'complete'}
   const next=kind==='image'?await client.projects.downloadUrl({...p,imageId:id}):
    await client.projects.mediaDownloadUrl({...p,id})
   return link(next)
  }:null
  found.set(id,{id,kind,url,refresh})
 }
 return [...found.values()]
}

async function workflowMedia(client,j){
 if(j.withheld)return []
 let artifacts
 try{
  const detail=await client.workflows.get(j.id)
  if(restricted(detail))return []
  artifacts=detail.artifacts
 }catch{}
 const blocked=new Set(rows(j.artifacts).flatMap((a,i)=>restricted(a)||restricted(a?.result)?[a?.id||'#'+(a?.index??i)]:[]))
 // A signed URL changes on refresh. Keep a stable key separate from project
 // render IDs, which are also used for the per-render local backup lookup.
 return rows(artifacts?.length?artifacts:j.artifacts).flatMap((f,index)=>{
  const kind=jobKind(f)||j.media
  if(!f||blocked.has(f.id||'#'+(f.index??index))||restricted(f)||restricted(f?.result)||!playable(kind)||!outputLink(f)&&!j.backed)return []
  const key=validID(f.id)?f.id:String(f.index??index)
  return [{kind,url:outputLink(f),key,archiveKey:validID(f.id)?f.id:'#'+key}]
 })
}

export async function showMedia(client,j,panel,signal,backup,rate){
 let files=j.mode==='workflow'?await workflowMedia(client,j):await projectMedia(client,j,signal)
 if(j.mode!=='workflow'&&j.onlyRender!==undefined)files=files.filter(file=>file.id===j.onlyRender)
 if(signal.aborted)return
 panel.replaceChildren()
 if(!files.length){
  panel.textContent='No playable result available. The file may have expired.'
  return
 }
 for(const [index,file] of files.entries()){
  if(signal.aborted)return
  const el=document.createElement(file.kind==='image'?'img':file.kind)
  el.controls=true;el.playsInline=true;el.referrerPolicy='no-referrer'
  if(file.kind==='image'){
   el.alt='Generated image '+(index+1)
   el.decoding='async'
  }
  if(file.kind==='video'){
   el.muted=true
   el.preload='metadata'
   signal.addEventListener('abort',()=>{el.onerror=null;el.removeAttribute?.('src');el.load?.()},{once:true})
  }
  panel.append(el)
  rate?.(panel,file,index)
  let triedBackup=false,triedRefresh=false,triedRemote=false
  const preferSaved=(file.kind==='video'||file.kind==='image')&&(j.backed||j.record?.renderCount)
  function remote(){
   if(!file.url||triedRemote)return false
   triedRemote=true
   el.src=file.url
   return true
  }
  // Use each source once. A signature failure never resubmits a generation.
  async function fallback(){
   if(signal.aborted)return
   if(!preferSaved&&remote())return
   if((file.id||file.archiveKey)&&backup&&!triedBackup){
    triedBackup=true
    try{
     const saved=await backup(file.id||file.archiveKey,file.kind)
     if(signal.aborted)return
     if(typeof saved==='string'){el.src=saved;return}
     if(saved?.size){
      const src=URL.createObjectURL(saved)
      signal.addEventListener('abort',()=>URL.revokeObjectURL(src),{once:true})
      el.src=src
      return
     }
    }catch{if(signal.aborted)return}
   }
   if(remote())return
   if(file.refresh&&!triedRefresh){
    triedRefresh=true
    try{
     const url=await file.refresh()
     if(signal.aborted)return
     if(url&&url!==file.url){el.src=url;return}
    }catch{}
   }
   if(!signal.aborted)el.replaceWith(document.createTextNode('This result is unavailable from Sogni and local backups.'))
  }
  el.onerror=fallback
  await fallback()
 }
}
