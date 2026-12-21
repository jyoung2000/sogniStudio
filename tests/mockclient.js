export const SogniClient={createInstance:async()=>({projects:{cancel:async id=>{;(window.canceled??=[]).push(id)},create:async p=>{
 if(p.frames!==362||!p.referenceVideo||p.billingMode!=='subscription'||p.positivePrompt.includes('@'))throw Error('Unexpected request')
 ;(window.calls??=[]).push({cut:p.referenceVideo.name,guide:p.controlNet,n:p.keyframes?.[0].frameIndex||0,text:p.positivePrompt,photo:!!p.referenceImage})
 await new Promise(r=>setTimeout(r,300))
 let report
 return {id:'fixture-id',on:(type,fn)=>{if(type==='progress')report=fn},waitForCompletion:async()=>{
  report?.(43)
  if(p.positivePrompt.includes('hold for cancel'))await new Promise(()=>{})
  await new Promise(r=>setTimeout(r,380))
 },jobs:[{getResultData:async()=>await (await fetch('/fixture')).blob()}]}
}}})}
