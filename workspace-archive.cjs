// Turn *published* Takechain gallery backups into view-only entries. The
// original path and native MediaStore handle always stay on the source device.
const types={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/gif':'gif',
 'image/avif':'avif','video/mp4':'mp4','video/webm':'webm','video/quicktime':'mov'}
function archiveJob({hash,media,ext,size,time,output,projectId,workflowId}){
 if(!/^[a-f0-9]{64}$/.test(hash)||!['image','video'].includes(media)||!Object.values(types).includes(ext)||
   !Number.isSafeInteger(size)||size<=0||!output)return
 const uid=hash.slice(0,32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/,'$1-$2-$3-$4-$5')
 return {uid,id:hash.slice(0,8),archiveCopy:true,state:'Done',completed:1,mode:'single',model:'Sogni backup',
  created:time,finished:time,projectIds:projectId?[projectId]:[],remote:workflowId||undefined,
  shots:['Saved '+media],media,ext,output,refs:[]}
}
function dockerArchive(archive){
 const rows=[]
 for(const item of archive.status().items){
  const match=/^Takechain-archive-([a-f0-9]{64})\.(jpg|jpeg|png|webp|gif|avif|mp4|webm|mov)$/i.exec(item.file)
  if(!match)continue
  const job=archiveJob({...item,hash:match[1],ext:match[2].toLowerCase().replace('jpeg','jpg'),output:item.file})
  if(job)rows.push(job)
 }
 return rows
}
function phoneArchive(item){
 const {token,mime:type,size,hash}=item
 if(!/^[0-9a-f]{32}$/.test(token)||!Object.hasOwn(types,type))return
 const output={size,type,slice(start,end){
  return {async arrayBuffer(){
   const r=await fetch('/archive-gallery/'+token,{headers:{'Range':'bytes='+start+'-'+(end-1),'X-Takechain':'1'},
    redirect:'error',credentials:'omit',cache:'no-store'})
   if(!(r.status===206||r.status===200&&start===0&&end===size)||
      Number(r.headers.get('content-length'))!==end-start){
    await r.body?.cancel()
    throw Error('Cannot open a saved gallery file.')
   }
   return r.arrayBuffer()
  }}
 }}
 return archiveJob({...item,hash,media:type.split('/')[0],ext:types[type],time:item.created,output})
}
module.exports={dockerArchive,phoneArchive}
