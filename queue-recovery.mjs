// A durable selection is inert unless Android redelivers this exact run.
// Store only a key fingerprint and queue IDs, never the credential or media.
async function owner(token,key){
 if(!key)return ''
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode('queue/v1/'+token+'/'+key))
 return Array.from(new Uint8Array(hash),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function selection(token,work,key,direct,protectedOnly){
 return {token,ids:work.filter(pendingJob).map(j=>j.uid),owner:await owner(token,key),direct,protectedOnly}
}
export async function recoverSelection(saved,token,jobs,key,protectedOnly){
 if(!token||saved?.token!==token||!saved.owner||!key||saved.owner!==await owner(token,key))
  throw Error('Check the saved key and review the queue before resuming.')
 if(saved.protectedOnly&&!protectedOnly)throw Error('Re-enable Unlimited only before resuming this batch.')
 if(!Array.isArray(saved.ids)||new Set(saved.ids).size!==saved.ids.length)throw Error('Review the interrupted queue.')
 const byId=new Map(jobs.map(j=>[j.uid,j]))
 return saved.ids.map(id=>{
  const j=byId.get(id)
  if(j?.state==='Canceled')return j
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

// Only the durable state goes to disk. Controllers belong to the current
// invocation, never to a job that might be restored after a restart.
export const pendingJob=j=>j.state!=='Done'&&j.state!=='Canceled'
export const canCancel=j=>pendingJob(j)&&j.state!=='Saving'
export function markCanceled(j){
 if(!canCancel(j))return
 j.state='Canceled'
 j.phase=j.percent=j.error=j.approval=j.waitingReason=null
}
export function batchResult(work){
 const canceled=work.filter(j=>j.state==='Canceled').length
 if(work.some(pendingJob))return 'Paused · resume when ready'
 if(!canceled)return 'Batch complete · saved to Gallery'
 return canceled===work.length?'Batch canceled':(work.length-canceled)+' completed · '+canceled+' canceled'
}

// A connection belongs to the whole run. Cancel it only when there is no
// work left. Once connected, each job has an independent stop signal.
export class QueueRun {
 constructor(work){
  this.jobs=work.filter(pendingJob)
  this.connection=new AbortController()
 }
 begin(job){
  this.current=job
  this.controller=new AbortController()
  return this.controller.signal
 }
 stopCanceled(){
  if(this.current?.state==='Canceled')this.controller.abort()
  if(!this.jobs.some(pendingJob))this.connection.abort()
 }
}
