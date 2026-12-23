// Explicit opt-in. Run from tooling after setting a dedicated, capped developer key.
import {writeShots} from '../screenwriter.js'
import {directorNotes} from '../storyboard.mjs'
import cases from './cases.cjs'

const count=Number(process.argv[2]||1)
const models=['qwen4-35b-a3b-gguf-iq4xs','deepseek-v4-flash-vision-exp-dspark-1m']
if(!Number.isInteger(count)||count<1||count>100)throw Error('Select 1–100 cases.')
if(!process.env.SOGNI_API_KEY||process.env.CONFIRM_SOGNI_REQUESTS!==String(count*models.length)){
 console.error('This comparison sends '+count*models.length+' Sogni text requests and may use Sparks. Set SOGNI_API_KEY and CONFIRM_SOGNI_REQUESTS='+count*models.length+' to opt in.')
 process.exit(2)
}
const network=globalThis.fetch
globalThis.fetch=(url,options)=>{
 if(url!=='https://api.sogni.ai/v1/chat/completions')throw Error('Unexpected endpoint')
 const headers=new Headers(options.headers)
 headers.set('Authorization','Bearer '+headers.get('api-key'))
 headers.delete('api-key')
 return network(url,{...options,headers,redirect:'error',signal:AbortSignal.timeout(120000)})
}
const notes=directorNotes({mode:'Precision',creativity:'Faithful',camera:'Follow brief',action:'Natural',identity:'Preserve identity',
 continuity:'Match exit pose',reference:'By assigned role',dialogue:'Verbatim only'})
for(let i=0;i<count;i++){
 const {scene,seconds}=cases[(i*37)%cases.length].vars
 for(const model of models){
  try{
   const [script]=await writeShots({apiKey:process.env.SOGNI_API_KEY,model,director:{mode:'Precision',temperature:.16,notes},
    includePhotos:false,shots:[scene],durations:[seconds],targetModel:'minimax-h3-ref2va-fp8_r2v',assets:['A','B'].map((id,n)=>({tag:'@image'+(n+1),role:'Character '+id,kind:'image'}))})
   console.log(JSON.stringify({model,scene,seconds,script,validated:true}))
  }catch(e){
   console.log(JSON.stringify({model,scene,seconds,validated:false,reason:String(e.message).replaceAll(process.env.SOGNI_API_KEY,'[hidden]').slice(0,180)}))
   process.exitCode=1
  }
 }
}
