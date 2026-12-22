// Resolve an exact Sogni render in the backup index. There may be many
// outputs for one project and several source IDs for the same physical file.
const valid=id=>typeof id==='string'&&/^[\w-]{1,160}$/.test(id)
async function digest(input){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
}
export async function getArchivedResult(projectId,jobId,signal,wallet,workflow=false,kind){
 if(!valid(projectId)||(!valid(jobId)&&!(workflow&&/^#\d+$/.test(jobId)))||signal?.aborted)return
 const android=!!globalThis.Takechain
 if(android&&!valid(wallet))return
 try{
  // Match the two existing on-disk source formats, including older backups.
  const source=android
   ?await digest(await digest(wallet.toLowerCase())+(workflow?':workflow:':':project:')+projectId+':'+jobId)
   :await digest((workflow?'artifact/':'render/')+projectId+'/'+jobId)
  if(kind==='video'){
   const reply=await fetch('/archive-playback/'+source,{
    signal,cache:'no-store',credentials:'omit',redirect:'error',headers:{'x-takechain':'1'}
   })
   if(!reply.ok)return
   const path=(await reply.json()).path
   const allowed=android?/^\/archive-stream\/[0-9a-f]{32}\/[0-9a-f]{64}$/:/^\/gallery\/Takechain-[\w-]+\.(mp4|webm|mov)$/i
   if(typeof path==='string'&&allowed.test(path)&&!signal?.aborted)return path
   return
  }
  const response=await fetch('/archive-result/'+source,{
   signal,cache:'no-store',credentials:'omit',redirect:'error',headers:{'x-takechain':'1'}
  })
  const size=Number(response.headers.get('content-length'))
  if(response.status!==200||!Number.isSafeInteger(size)||size<=0||size>96*1024**2){
   await response.body?.cancel()
   return
  }
  const reader=response.body.getReader(),parts=[]
  let received=0
  for(;;){
   const {done,value}=await reader.read()
   if(done)break
   received+=value.byteLength
   if(received>size){await reader.cancel();return}
   parts.push(value)
  }
  if(received===size&&!signal?.aborted)return new Blob(parts,{type:response.headers.get('content-type')||''})
 }catch{} // No usable local result. The caller can still request a signed URL.
}
