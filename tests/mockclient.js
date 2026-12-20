export const SogniClient={createInstance:async()=>({projects:{create:async p=>{
 if(p.frames!==362||!p.referenceVideo||p.billingMode!=='subscription'||p.positivePrompt.includes('@'))throw Error('Unexpected request')
 ;(window.calls??=[]).push({cut:p.referenceVideo.name,guide:p.controlNet,n:p.keyframes?.[0].frameIndex||0,text:p.positivePrompt,photo:!!p.referenceImage})
 await new Promise(r=>setTimeout(r,300))
 return {waitForCompletion:async()=>{},jobs:[{getResultData:async()=>await (await fetch('/fixture')).blob()}]}
}}})}
