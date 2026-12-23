// The phone persists its intent before the first request that could spend
// capacity. Uncertain handoffs are kept out of both local run and recovery.
export function setupHandoff({workspace,jobs,transfers,store,draw,status}){
 let sending=false,checking=false,retry
 function move(list,from,to){
  for(const job of list){
   const i=from.indexOf(job)
   if(i>=0)from.splice(i,1)
   if(to)to.push(job)
  }
 }
 async function settle(group,result){
  if(!Array.isArray(result?.uids)||result.pending?.length)return
  const accepted=result.accepted===true&&group.every(j=>result.uids.includes(j.uid))
  const rejected=result.accepted===false&&result.uids.length===0&&result.pending?.length===0
  if(!accepted&&!rejected)return
  move(group,transfers,rejected?jobs:null)
  if(rejected)for(const j of group)delete j.handoff
  await store()
  draw()
  workspace.changed()
  return accepted
 }
 async function reconcile(){
  if(sending||checking||!workspace.active())return
  checking=true
  try{
   const hub=workspace.hub()
   const outstanding=transfers.filter(j=>j.handoff.hub===hub)
   for(const requestId of new Set(outstanding.map(j=>j.handoff.requestId))){
    const group=outstanding.filter(j=>j.handoff.requestId===requestId)
    const reply=await workspace.check(group.map(j=>j.uid),requestId)
    if(reply.hub!==hub||workspace.hub()!==hub)break
    const accepted=await settle(group,reply)
    if(accepted!==undefined)status(accepted?'Docker has the batch. You can close Takechain.':'Docker did not start this batch. Review Queue before retrying.')
   }
  }catch{ /* Retry on the next authenticated refresh. Never re-submit. */ }
  finally{checking=false}
 }
 window.addEventListener('workspaceupdated',reconcile)
 async function send(work,apiKey,unchanged){
  if(sending||checking||transfers.length)throw Error('Waiting for the previous Docker receipt. Reconnect to the same server before running more jobs.')
  if(!workspace.active())throw Error('Connect to Docker and choose Sync now first. The jobs are still on this phone.')
  if(work.some(j=>j.state!=='Waiting'||j.completed||j.pendingSubmission||j.projectId||j.remote||j.paid||j.mode==='workflow'))
   throw Error('Docker accepts new Unlimited jobs only. Resume previously started jobs on their original device.')
  const hub=workspace.hub(),requestId=crypto.randomUUID()
  if(!confirm('Run '+work.length+' job'+(work.length===1?'':'s')+' on your linked Docker server? Send your Sogni key over HTTPS for this run only. Docker uses Unlimited models. Keep this app open until Docker confirms.'))return
  sending=true
  try{
   status('Sending references and jobs to Docker… Keep Takechain open.')
   const data=await workspace.prepare(work)
   if(!unchanged()||workspace.hub()!==hub||work.some(j=>!jobs.includes(j)))throw Error('The account or device link changed. Review Queue before continuing.')
   for(const j of work)j.handoff={hub,requestId}
   move(work,jobs,transfers)
   try{await store()}catch(e){
    move(work,transfers,jobs)
    for(const j of work)delete j.handoff
    throw e
   }
   draw()
   let result,reason
   try{
    if(!unchanged()||workspace.hub()!==hub)throw Error('Device link changed.')
    result=await workspace.request('workspace-run',{...data,hub,requestId,apiKey})
   }catch(e){
    reason=e
    if(workspace.hub()===hub)try{result=await workspace.check(data.uids,requestId)}catch{}
    // A legacy link cannot call either endpoint. An explicit denial from
    // the server before submission can safely return the batch to Waiting.
    if(!result&&e.status===403&&e.message==='Create a new one-code link to use Docker rendering.'&&workspace.hub()===hub)
     result={accepted:false,pending:[],uids:[],hub}
   }
   const accepted=result?.hub===hub?await settle(work,result):undefined
   if(accepted){
    const text='Docker accepted the batch. You can close Takechain.'
    status(text)
    return text
   }
   if(accepted===false)throw Error(reason?.status===423?'Docker is busy. Jobs are waiting on this phone.':
    reason?.status===422?'Check your Unlimited membership, model and references. Jobs remain on this phone.':
    [403,404].includes(reason?.status)?'Update Docker and pair with a new one-use code. Jobs remain on this phone.':
    'Docker did not accept this batch. Review Queue before retrying.')
   clearTimeout(retry)
   retry=setTimeout(reconcile,3000)
   throw Error('Waiting for Docker confirmation. Do not resubmit. Reconnect to check the batch.')
  }finally{sending=false}
 }
 return {send,reconcile}
}
