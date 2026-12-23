// Isolated worker for the live-test UI. Never contact any remote endpoint.
globalThis.fetch=async(url,init)=>{
 if(String(url)!=='https://api.sogni.ai/v1/subscriptions/status'||init.headers.Authorization!=='Bearer example-credential')throw Error('Unexpected external call')
 return Response.json({status:'success',data:{subscription:{active:true,tier:'unlimited'}}})
}
const fs=require('node:fs')
module.exports={SogniClient:{createInstance:async()=>({projects:{create:async p=>{
 if(p.disableNSFWFilter!==true||p.billingMode!=='subscription'||p.modelId!=='minimax-h3-fastvideo-int8_t2v_turbo'||p.frames!==192||p.width!==1344||p.height!==768||p.numberOfMedia!==1)
  throw Error('Expected one Unlimited FastH3 test.')
 return {id:'fixture',waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob([fs.readFileSync(process.env.TEST_DIR+'/test.mp4')],{type:'video/mp4'})}]}
}}})}}
