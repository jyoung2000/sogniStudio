// Guide times use the source clock. The H3 renderer applies the export
// pre-roll separately, so the stored storyboard stays in movie coordinates.
export function guidePosition(time,start,plan){
 const end=start+plan.reduce((a,b)=>a+b,0)
 if(!Number.isFinite(time)||time<start||time>=end)
  throw Error('Move the guide inside the selected video range or remove it.')
 const at=Math.floor((time-start)*24+1e-6)
 let offset=0
 for(const [clip,seconds] of plan.entries()){
  const count=seconds*24
  if(at<offset+count){
   // H3 reserves the start, end and sometimes the previous frame.
   const frameIndex=Math.max(clip?2:1,Math.min(count-2,Math.round((time-start)*24)-offset))
   return {clip,frameIndex,sourceTime:start+(offset+frameIndex)/24}
  }
  offset+=count
 }
 throw Error('Choose an earlier frame.')
}

export function guideBoard(points,start,plan){
 if(points.length>5)throw Error('Use up to five edited frames.')
 const seen=new Set()
 return points.map(({time,file,caption})=>{
  const {clip,frameIndex}=guidePosition(time,start,plan)
  const key=clip+'-'+frameIndex
  if(seen.has(key))throw Error('Two guides land on the same frame. Choose another time.')
  seen.add(key)
  const text=caption.trim()
  if(!text||text.length>600||/[<>@\r\n]/.test(text))throw Error('Describe the edited frame in one line without tags or angle brackets.')
  if(!file?.size)throw Error('Choose a guide image first.')
  return {clip,frameIndex,caption:text,file,cut:false,kind:'image',name:'storyboard.jpg'}
 }).sort((a,b)=>a.clip-b.clip||a.frameIndex-b.frameIndex)
}

const features={
 subject:'identity, proportions and wardrobe',
 layout:'framing, pose, spatial layout and viewpoint',
 look:'medium, texture, palette and lighting',
 motion:'action timing, camera path, movement and intentional cuts'
}

// Only these small, validated fields belong in a writing request. Never
// serialize File objects, local paths, data URLs or a whole form.
export function remakeBrief({preserve=[],look,board=[]},plan){
 let start=0
 const offsets=plan.map(n=>{const t=start;start+=n;return t})
 return {
  preserve:preserve.filter(k=>Object.hasOwn(features,k)&&!(look&&k==='look')).map(k=>features[k]),
  styleReference:!!look,
  editedFrames:board.map(({clip,frameIndex,caption})=>({
   shot:clip+1,seconds:+(frameIndex/24).toFixed(3),movieTime:+(offsets[clip]+frameIndex/24).toFixed(3),caption
  }))
 }
}

export function remakeInstructions(spec){
 return [
  spec.preserve.length?'Preserve the source '+spec.preserve.join(' and ')+', except for requested edits.':'Use the original as the starting point.',
  spec.styleReference?'Take only the rendering technique, color and light from the style image. Keep its subjects and setting out of the result.':'',
  spec.editedFrames.length?'Match the edited stills at their marked times. Keep the changes consistent before and after them, including through motion, cuts and occlusion. Follow the source performance between guides.':'',
  'Keep everything outside the requested change intact.'
 ].filter(Boolean).join(' ')
}

// Direct route for an already precise edit. No vision or chat call and no
// rendering until the user reviews and submits the new draft in Create.
export function localRemake({media,width,height,seconds},opts,plan){
 const video=media==='video',spec=remakeBrief(opts,plan)
 const instruction=remakeInstructions(spec)
 const change=opts.direction||'Recreate the source as closely as possible.'
 const description=[change,instruction].join(' ')
 if(!video)return {media,width,height,shots:[description],identity:'',frames:0,notes:''}
 const edits=[...new Set(spec.editedFrames.map(p=>p.caption))]
 const identity=[instruction,edits.length?'Visible edits throughout the scene — '+edits.join('. '):''].filter(Boolean).join(' ')
 if(identity.length>2000)throw Error('Shorten the guide descriptions to fit the continuity notes.')
 let start=opts.start
 const shots=plan.map(length=>{
  const from=start
  start+=length
  return 'Follow the matching source interval from '+from+'s to '+Math.min(start,seconds)+'s. '+change+
   (start>seconds?' Hold the final visible pose to the end.':'')
 })
 return {media,width,height,seconds,duration:opts.duration,shots,identity,frames:0,notes:''}
}

export async function prepareStill(file,targetRatio=0){
 if(!file?.size||file.size>32*1024**2||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Choose a JPEG, PNG or WebP up to 32 MB.')
 const bitmap=await createImageBitmap(file)
 try{
  const canvas=document.createElement('canvas')
  // Fit model-generated stills to the source before the side-by-side
  // review. User uploads retain their original framing.
  const ratio=targetRatio||bitmap.width/bitmap.height
  const w=Math.min(bitmap.width,bitmap.height*ratio),h=w/ratio
  const scale=Math.min(1,1536/Math.max(w,h))
  canvas.width=Math.max(1,Math.round(w*scale))
  canvas.height=Math.max(1,Math.round(h*scale))
  canvas.getContext('2d').drawImage(bitmap,(bitmap.width-w)/2,(bitmap.height-h)/2,w,h,0,0,canvas.width,canvas.height)
  const data=await new Promise(ok=>canvas.toBlob(ok,'image/jpeg',.94))
  if(!data?.size||data.size>8*1024**2)throw Error('Cannot prepare this still.')
  return new File([data],'storyboard.jpg',{type:data.type})
 }finally{bitmap.close()}
}
