// A durable selection is inert unless Android redelivers this exact run.
// Store only a key fingerprint and queue IDs, never the credential or media.
async function owner(token,key){
 if(!key)return ''
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('queue/v1/'+token+'/'+key))
 return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function selection(token,work,key,direct,protectedOnly){
 return {token,ids:work.filter(j=>j.state!=='Done').map(j=>j.uid),owner:await owner(token,key),direct,protectedOnly}
}
export async function recoverSelection(saved,token,jobs,key,protectedOnly){
 if(!token||saved?.token!==token||!saved.owner||!key||saved.owner!==await owner(token,key))
  throw Error('Check the saved key and review the queue before resuming.')
 if(saved.protectedOnly&&!protectedOnly)throw Error('Re-enable Unlimited only before resuming this batch.')
 if(!Array.isArray(saved.ids)||new Set(saved.ids).size!==saved.ids.length)throw Error('Review the interrupted queue.')
 const byId=new Map(jobs.map(j=>[j.uid,j]))
 return saved.ids.map(id=>{
  const j=byId.get(id)
  if(!j||j.state==='Stopped'||j.state==='Paused'||j.approval)throw Error('Check Queue before resuming.')
  if(j.state==='Done')return j
  if(!Number.isInteger(j.completed)||j.completed<0||j.completed>j.shots.length||j.files.length!==j.completed)
   throw Error('Check completed clips before resuming.')
  if(j.projectId&&(j.projectShot??j.completed)!==j.completed)
   throw Error('The project ID belongs to a different shot. Check History.')
  if(j.pendingSubmission&&!(j.mode==='workflow'?j.remote:j.media!=='text'&&j.projectId))
   throw Error('Submission uncertain. Check Sogni History before retrying.')
  return j
 })
}
