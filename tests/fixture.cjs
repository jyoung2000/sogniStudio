const fs=require('fs')
module.exports={SogniClient:{createInstance:async()=>({projects:{create:async p=>{
 if(p.billingMode!=='subscription')throw Error('Billing flag missing')
 if(p.type==='video'&&(!p.referenceImage||p.frames!==362))throw Error('Missing references')
 if(p.positivePrompt.includes('forced stop'))throw Error('Forced stop')
 await new Promise(r=>setTimeout(r,900))
 return {id:'test',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob([fs.readFileSync(process.env.TEST_DIR+(p.type==='video'?'/test.mp4':'/face.png'))],{type:p.type==='video'?'video/mp4':'image/png'})}]}
}}})}}
