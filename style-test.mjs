// Both platforms preview the same text-only preset. Keep the
// comparison scene, edit settings and seed fixed when refining the notes.
import {styleSnapshot} from './styles.js'

export function styleNotes(value,max=600){
 if(typeof value!=='string'||!value.trim()||value.length>max)
  throw Error('Use 1–'+max+' characters of visual style direction.')
 if(/@|<[^>]+>|:\/\/|\b(?:data|blob):|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/i.test(value))
  throw Error('Use plain style text without tags, links or embedded data.')
 return value.trim()
}

// Preserve the strength and base wording of a finished preset. Inputs
// remain text only. The model, seed and reference are fixed by the app.
export function previewText(value){
 if(typeof value==='string')return styleSnapshot({preset:'none',strength:'Balanced',notes:styleNotes(value)}).direction
 if(!value||Object.keys(value).length!==1||!Object.hasOwn(value,'direction'))throw Error('Invalid preset.')
 const text=styleNotes(value.direction,1300)
 if(!/^(Use|Strongly emphasize|Use a light touch of) this visual style — .+/.test(text))throw Error('Invalid style direction.')
 return text
}

export async function createStyleTest(Client,apiKey,notes,stock,stillCurrent=()=>true,off=false){
 const direction=previewText(notes)
 if(!apiKey?.trim())throw Error('Enter your Sogni developer key.')
 const size=stock instanceof Blob?stock.size:stock instanceof Uint8Array?stock.byteLength:0
 if(!size||size>8*1024**2)throw Error('The sample image is unavailable.')
 const params={
  type:'image',modelId:'qwen_image_edit_2511_fp8',contextImages:[stock],
  positivePrompt:[
   'Restyle the supplied image. Preserve exactly the subjects, objects, their positions, proportions, framing, viewpoint and scene geometry.',
   'Change the rendering medium, palette, lighting, tonal contrast, edges and surface treatment only. Apply the look throughout the scene. Keep all content in place. No new objects, text, logos, borders or comparison panels.',
   direction
  ].join('\n'),
  numberOfMedia:1,width:1024,height:1024,sizePreset:'custom',steps:20,guidance:4,
  seed:144703,network:'fast',billingMode:'subscription',tokenType:'spark'
 }
 let client,timer,canceled=false,watch
 function check(){
  if(canceled||!stillCurrent())throw new DOMException('Style test canceled.','AbortError')
 }
 async function render(){
  check()
  client=await Client.createInstance({apiKey:apiKey.trim(),appId:'takechain-'+crypto.randomUUID(),appSource:'takechain'})
  // A slow connection can finish after the timeout or account change.
  if(canceled)client.dispose?.()
  check()
  const project=await client.projects.create({...params,disableNSFWFilter:off===true})
  await project.waitForCompletion()
  check()
  const result=await project.jobs[0]?.getResultData()
  check()
  if(!(result instanceof Blob)||!result.size||result.size>32*1024**2)throw Error('No usable preview returned.')
  return result
 }
 try{
  const stop=new Promise((_,reject)=>{
   timer=setTimeout(()=>reject(Error('Style test timed out.')),600000)
   watch=setInterval(()=>{if(!stillCurrent())reject(new DOMException('Style test canceled.','AbortError'))},500)
  })
  return await Promise.race([render(),stop])
 }catch(e){
  if(e?.name==='AbortError')throw new DOMException('Style test canceled.','AbortError')
  // SDK errors can include signed media links or credentials.
  throw Error('Could not finish the style test. Check Sogni History before trying again.')
 }finally{
  canceled=true
  clearTimeout(timer)
  clearInterval(watch)
  client?.dispose?.()
 }
}
