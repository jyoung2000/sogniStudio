// Both platforms build the same single-purpose request. Never pass through
// arbitrary model, billing, tool or upload options from the persona form.
export function sheetRequest(profile,photos){
 if(!Array.isArray(photos)||photos.length<1||photos.length>3)throw Error('Choose one to three character photos.')
 if(profile?.purpose==='storyboard'){
  if(typeof profile.scene!=='string'||!profile.scene.trim()||profile.scene.length>4000)throw Error('Describe the frame first.')
  const [width,height]=profile.shape===1?[768,1344]:profile.shape===2?[1024,1024]:[1344,768]
  const positivePrompt='Create a single full-bleed movie still at the specified instant. Preserve the assigned identities, wardrobe and setting. No grid, annotations, labels, montage or timecode. '+profile.scene
  return {type:'image',modelId:'qwen_image_edit_2511_fp8',contextImages:photos,positivePrompt,
   numberOfMedia:1,steps:20,guidance:4,network:'fast',sizePreset:'custom',width,height,
   seed:crypto.getRandomValues(new Uint32Array(1))[0]>>>1,billingMode:'subscription',tokenType:'spark'}
 }
 const details=[
  ['name','Character',64],['description','Appearance',4000],['wardrobe','Clothing',700],
  ['relationship','Role',240],['personality','Personality',700],['backstory','Background',2000],['direction','Additional direction',600]
 ].flatMap(([k,label,max])=>{
  const value=typeof profile?.[k]==='string'?profile[k].trim().slice(0,max):''
  return value?[label+' — '+value]:[]
 })
 const positivePrompt=[
  'Create a single landscape character turnaround sheet. The '+(photos.length===1?'reference photo shows':'reference photos all show')+' the same individual. Match the first image for facial identity and use the other available views to resolve details.',
  'Arrange three separate full-length views from left to right, front, side profile and back, plus a large three-quarter portrait on the right. Use an upright relaxed stance, aligned feet and consistent scale. Keep the head and shoes fully inside the frame.',
  'Preserve facial structure, skin tone, hairline, age, body proportions, distinctive marks, outfit and accessories across every angle. Match the original visual medium. Use a plain pale studio backdrop, even soft lighting, generous spacing and clean edges. No captions, text, borders or logos.',
  ...details
 ].join('\n')
 return {type:'image',modelId:'qwen_image_edit_2511_fp8',contextImages:photos,
  positivePrompt,numberOfMedia:1,steps:20,guidance:4,network:'fast',sizePreset:'custom',width:1344,height:768,
  seed:crypto.getRandomValues(new Uint32Array(1))[0]>>>1,billingMode:'subscription',tokenType:'spark'}
}

export async function createSheet(Client,apiKey,profile,photos,stillCurrent=()=>true,off=false){
 const params=sheetRequest(profile,photos)
 let client,timer
 try{
  client=await Client.createInstance({apiKey,appId:'takechain-'+crypto.randomUUID(),appSource:'takechain'})
  if(!stillCurrent())throw Error('Account changed.')
  const work=async()=>{
   const project=await client.projects.create({...params,disableNSFWFilter:off===true})
   await project.waitForCompletion()
   const result=await project.jobs[0]?.getResultData()
   if(!result?.size||result.size>32*1024**2)throw Error('No usable sheet returned.')
   return result
  }
  return await Promise.race([work(),new Promise((_,no)=>{
   timer=setTimeout(()=>no(Error('Check Sogni history before trying again.')),600000)
  })])
 }finally{clearTimeout(timer);client?.dispose?.()}
}
