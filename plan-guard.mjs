import {continuationModel} from './continuity.mjs'
import {coverage,activePlan} from './coverage.mjs'

// Both the app and worker check persisted jobs as well as new drafts. Treat
// unknowns and hosted steps as unverified, never infer eligibility from a job.
export function assertActive(subscription){
 if(!activePlan(subscription))throw Error('Unlimited only requires an active Unlimited or Unlimited Pro plan. Check your key in Settings.')
}
export function assertIncluded(job,models){
 const fail=reason=>{throw Error('Unlimited only · '+reason)}
 if(!job||!['single','sequence'].includes(job.mode)||job.approval||job.remote)
  fail('Hosted workflows and separate cost approvals are blocked. Choose a direct model.')
 if(job.paid)fail('A job requires Premium Spark. Remove it from the batch or use Generate now with an included model.')
 const model=models.find(m=>m.id===job.model)
 if(coverage(model)!=='included'||model.mediaType!==job.media)
  fail('Choose a model marked as included. Paid and unverified models are blocked.')
 if(job.mode==='sequence'&&continuationModel(job)!==job.model&&
    !models.some(m=>m.id===continuationModel(job)&&m.mediaType==='video'&&coverage(m)==='included'))
  fail('The continuation model is not included. Turn off Continuous take or choose another H3 model.')
 const params=job.params||{}
 if([params.billingMode,params.billing_mode,job.billingMode,job.billing_mode].some(mode=>mode!=null&&mode!=='subscription'))
  fail('Remove the custom billing override in Advanced model options.')
 if(params.modelId&&params.modelId!==job.model||params.model_id&&params.model_id!==job.model)
  fail('Remove the model override in Advanced model options.')
}
