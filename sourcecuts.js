// Worker lifetime is deliberately scoped to one clip so decoding a long
// timeline does not accumulate FFmpeg heaps or decoded source frames.
export async function cutReference(file,start,seconds){
 if(!(file instanceof Blob)||!file.size)throw Error('Reattach the original reference video.')
 const worker=new Worker('slice.js')
 try{
  const bytes=await new Promise((ok,no)=>{
   worker.onerror=e=>no(Error(e.message||'The reference encoder could not start.'))
   worker.onmessageerror=()=>no(Error('The reference clip could not be read.'))
   worker.onmessage=({data})=>data.error?no(Error(data.error)):ok(data.bytes)
   worker.postMessage({file,start,seconds})
  })
  if(!bytes?.length)throw Error('The reference clip is empty.')
  return new File([bytes],'reference-'+start+'.mp4',{type:'video/mp4'})
 }finally{worker.terminate()}
}
