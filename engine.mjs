function request(j,i){
 const groups=new Map(),defs=[],retain=[],map={},images=[],videos=[]
 for(const a of j.refs){
 if(a.kind==='video'){
 const v='<Video '+videos.push(a)+'>'
 map[a.tag]=v
 defs.push(v+' guides '+a.role.toLowerCase()+'.')
 retain.push(v+' ('+a.role+'): '+(a.role==='Character and action'?'partially_preserved':'weak_reference')+' - use the indicated visual cue.')
 }else{
 const k=a.role.startsWith('Character')?a.role:a.tag
 if(!groups.has(k))groups.set(k,{label:'<Subject '+(groups.size+1)+'>',role:a.role,pics:[]})
 const g=groups.get(k)
 g.pics.push('<Picture '+images.push(a)+'>');map[a.tag]=g.label
 }
 }
 for(const g of groups.values()){
 defs.push(g.label+' is the '+g.role+' reference from '+g.pics.join(' and ')+'.')
 retain.push(g.label+' (appears in [Shot 1]): fully_preserved - keep '+g.role+' consistent.')
 }
 const pin=j.pin&&i>0,pic='<Picture '+(images.length+1)+'>'
 if(pin){defs.push(pic+' is the keyframe of [Shot 1], showing the previous closing pose.');retain.push(pic+' ([Shot 1] keyframe): fully_preserved - match framing.')}
 const replace=s=>s.replace(/@[\w-]+/g,t=>map[t])
 const action=replace(j.shots[i]||'Continue the previous action naturally. '+j.shots.slice(0,i).filter(Boolean).at(-1))
 const positivePrompt=`subject_definitions:
${defs.join('\n')}

summary:
[reference generation${pin?' + keyframe completion':''}] ${action}

retention_analysis:
${retain.join('\n')}

detailed_description:
[Shot 1] ${replace(j.identity)} ${pin?"The shot's keyframe corresponds to "+pic+" at 0.04 seconds. Continue from this pose.":''} ${action}

overall_soundscape:
Keep ambient sound consistent with the described scene.

non_diegetic_music:
None unless requested.`
 return {type:'video',numberOfMedia:1,network:'fast',billingMode:'subscription',tokenType:'spark',modelId:j.model,positivePrompt,frames:362,width:j.portrait?768:1344,height:j.portrait?1344:768,
 ...(images.length?{referenceImage:images[0].file}:{}),...(images.length>1?{contextImages:images.slice(1).map(a=>a.file)}:{}),
 ...(videos.length?{referenceVideo:videos[0].file,referenceVideoDurations:videos.map(a=>a.seconds)}:{}),...(videos.length>1?{referenceVideos:videos.slice(1).map(a=>a.file)}:{})}
}
export const wait=ms=>new Promise(ok=>setTimeout(ok,ms))
function expand(x,refs){
 if(typeof x==='string'&&/^@(image|video|audio)\d+$/.test(x)){
 const a=refs.find(a=>a.tag===x);if(!a)throw Error('Missing '+x);return a.file
 }
 if(Array.isArray(x))return x.map(v=>expand(v,refs))
 if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,expand(v,refs)]))
 return x
}
 
export async function render(j,i,client,frame,checkpoint,apiKey){
 if(j.media==='text'){
 const r=await fetch('https://api.sogni.ai/v1/chat/completions',{method:'POST',headers:{...(typeof window==='undefined'?{Authorization:'Bearer '+apiKey}:{'api-key':apiKey}),'Content-Type':'application/json'},body:JSON.stringify({model:j.model,messages:[{role:'user',content:j.shots[0]}],billing_mode:'subscription',token_type:'spark',sogni_tools:false,stream:false})})
 const d=await r.json()
 if(!r.ok||!d.choices?.length)throw Error(d.error?.message||'Chat failed')
 return new Blob([d.choices[0].message.content],{type:'text/plain'})
 }
 if(j.mode==='workflow'){
 const api=client.workflows
 if(!j.remote){
 const plan=j.params
 const w=await api.start({input:plan.input,workflowId:plan.workflowId,inputs:plan.inputs,mediaReferences:plan.mediaReferences,tokenType:'spark',billingMode:'subscription',idempotencyKey:j.uid,confirmCost:true})
 if(!w.workflowId)throw Error('No workflow ID returned')
 j.remote=w.workflowId;await checkpoint()
 }
 for(;;){
 const w=await api.get(j.remote)
 j.approval=null
 if(w.waitingReason==='cost_approval_required'||w.awaitingCostApproval){
 const v=w.billingPreview||w.preview||w.billingPreviews?.at(-1)
 if(v?.totalEstimatedCapacityUnits!=null){j.approval={totalEstimatedCapacityUnits:v.totalEstimatedCapacityUnits,tokenType:v.tokenType,validityUntil:v.validityUntil};await checkpoint()}
 }
 if(w.status==='completed'){
 const files=(w.artifacts||[]).filter(f=>f.url?.startsWith('https://'))
 if(!files.length)return new Blob([JSON.stringify(w,null,2)],{type:'application/json'})
 const f=files.findLast(x=>/video|mp4/i.test([x.type,x.mimeType,x.mediaType,x.url].join(' ')))||files.at(-1)
 const r=await fetch(f.url);if(!r.ok)throw Error('Artifact download failed')
 const b=await r.blob()
 return f.mimeType?new Blob([b],{type:f.mimeType}):b
 }
 if(!['queued','running','pending','processing'].includes(w.status))throw Error('Workflow '+j.remote+' · '+(w.waitingReason||w.status)+' · check Sogni before resuming.')
 await wait(6500)
 }
 }
 const p=j.mode==='single'?{...expand(j.params,j.refs),positivePrompt:j.shots[0],modelId:j.model,type:j.media==='model'?'image':j.media,network:j.params.network||'fast',numberOfMedia:1,tokenType:'spark',billingMode:j.paid?'tokens':'subscription'}:request(j,i)
 if(i&&j.pin)p.keyframes=[{image:await frame(),frameIndex:1}]
 const project=await client.projects.create(p)
 j.projectId=project.id;await checkpoint()
 await project.waitForCompletion()
 const blob=await project.jobs[0].getResultData()
 if(!blob?.size)throw Error('Empty result')
 return blob
}
export function extension(type,media){
 return {'text/plain':'txt','image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/webm':'webm','audio/mpeg':'mp3','audio/wav':'wav','application/json':'json','model/gltf-binary':'glb'}[type]||({image:'png',video:'mp4',audio:'mp3',model:'glb'}[media]||'bin')
}
