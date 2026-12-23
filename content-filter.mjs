// v1 stores the actual filter state. The switch now names the requested
// action, so a saved "on" must continue to mean filtering is enabled.
export const filterKey='takechain.contentFilter.v1'
let session
export function filterOff(){
 if(session!==undefined)return session
 try{return window.localStorage.getItem(filterKey)==='off'}catch{return false}
}
export function setFilterOff(value){
 session=value===true
 try{
  window.localStorage.setItem(filterKey,session?'off':'on')
  session=undefined
  return true
 }catch{return false}
}
export function editableFilter(j){
 return j&&['Waiting','Stopped','Interrupted'].includes(j.state)&&!j.completed&&!j.remote&&!j.projectId&&
  !j.pendingSubmission&&!j.projectIds?.length&&!j.screenwriterTest
}
export const heldMessage='Sogni withheld this result. No downloadable media is available. Changing the filter cannot release this result.'
export function filterError(error){
 const code=[error?.code,error?.category,error?.vendorErrorCode,error?.vendorFailureCategory,error?.message,
  typeof error==='string'?error:''].join(' ')
 if(/disabling.*filter.*requires|filter.*eligib/i.test(code))
  return 'Sogni refused the filter-off request. Check account eligibility or switch off “Request filter off” in Settings.'
 if(/did not pass NSFW filter/i.test(code))return heldMessage
 if(/sensitive.?content.?detected|content[_ ]policy|policyviolation/i.test(code))
  return 'The model provider declined '+(/audio/i.test(code)?'the audio':/video/i.test(code)?'the video':'this request')+'. Review the prompt and references. Provider rules still apply with the filter off.'
}
