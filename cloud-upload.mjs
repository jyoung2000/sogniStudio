// Durable workflows need a signed read URL instead of an SDK project file.
// https://docs.sogni.ai/api-reference/media/
const kinds=new Map([
 ['image',{path:'image',type:'referenceImage',mime:/^image\/(?:png|jpe?g|webp|gif)$/}],
 ['video',{path:'media',type:'referenceVideo',mime:/^video\/(?:mp4|quicktime|webm)$/}],
 ['audio',{path:'media',type:'referenceAudio',mime:/^audio\/(?:mp4|mpeg|flac|wav|x-wav|wave)$/}]
])
const request={redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'}

async function signedUrl(path,field,query,key){
 let response,data
 try{
  response=await fetch('https://api.sogni.ai/v1/'+path+'/'+field+'?'+query,{
   ...request,method:'GET',cache:'no-store',headers:{'api-key':key}
  })
  if(response.ok&&!response.redirected)data=await response.json()
 }catch{
  throw Error('Could not get a reference link from Sogni. Check your connection and API key.')
 }
 if(!response.ok||response.redirected||data?.status!=='success')
  throw Error('Sogni could not issue a reference link (HTTP '+response.status+').')
 const link=data.data?.[field]
 // Validate the scheme without rewriting the opaque storage URL or signature.
 if(typeof link!=='string'||!/^https:\/\/[^/?#@\s\\]+(?:[/?][^#\s\\]*)?$/i.test(link))
  throw Error('Sogni did not supply a secure reference link.')
 return link
}

export async function uploadCloudSource(file,kind,apiKey){
 const spec=kinds.get(kind)
 if(!spec||!(file instanceof Blob)||!file.size)throw Error('Choose a non-empty reference file.')
 if(typeof apiKey!=='string'||!apiKey.trim())throw Error('Enter a Sogni API key to upload a reference.')
 const contentType=file.type==='audio/x-m4a'||file.type==='audio/m4a'?'audio/mp4':
  file.type==='audio/mp3'?'audio/mpeg':file.type
 if(!spec.mime.test(contentType))throw Error('Unsupported '+kind+' format for Sogni cloud uploads.')
 const jobId=crypto.randomUUID()
 const query=new URLSearchParams({type:spec.type,jobId,contentType})
 const key=apiKey.trim()
 const upload=await signedUrl(spec.path,'uploadUrl',query,key)
 let response
 try{
  // Storage receives only the bytes and matching MIME type, never credentials.
  response=await fetch(upload,{...request,method:'PUT',headers:{'Content-Type':contentType},body:file})
 }catch{
  throw Error('Reference upload interrupted. Check your connection and try again.')
 }
 if(!response.ok||response.redirected)throw Error('Reference upload failed (HTTP '+response.status+').')
 const cloudUrl=await signedUrl(spec.path,'downloadUrl',query,key)
 return {cloudUrl,cloudJobId:jobId,cloudLinkedAt:Date.now(),mimeType:contentType}
}

export async function uploadCloudFile(file,kind,apiKey){
 return (await uploadCloudSource(file,kind,apiKey)).cloudUrl
}

// Sogni links expire in 48 hours. Leave a day for the queued run, and
// never parse a signature or infer a job identifier from a storage URL.
export function needsCloudRefresh(ref){
 const age=Date.now()-ref.cloudLinkedAt
 return !Number.isFinite(age)||age<0||age>=86400000
}
export async function refreshCloudSource(ref,apiKey){
 const {file,kind,cloudJobId:jobId,mimeType:contentType}=ref
 if(!needsCloudRefresh(ref))return ref
 if(file?.size)return {...ref,...await uploadCloudSource(file,kind,apiKey)}
 // If an old local copy was removed, ask Sogni for a fresh download
 // link for exactly the original upload. Never substitute another file.
 const spec=kinds.get(kind)
 if(!spec||!/^[a-f0-9-]{36}$/.test(jobId)||!apiKey)
  throw Error('This original is unavailable. Replace the Cloud input before submitting.')
 const query=new URLSearchParams({type:spec.type,jobId})
 if(spec.mime.test(contentType))query.set('contentType',contentType)
 const cloudUrl=await signedUrl(spec.path,'downloadUrl',query,apiKey)
 return {...ref,cloudUrl,cloudLinkedAt:Date.now()}
}
