importScripts('ffmpeg-core.js','stitch.js')

// Keep encoded data in browser-managed Blobs. A regular in-memory file would
// make several copies of a long movie while it grows and is read back.
// The MOV/MP4 muxer appends media, then seeks back to patch its length header.
function blobOutput(fs,name){
 const node=fs.create(name)
 let chunks=[],pending=[],size=0
 function flush(){
  if(!size)return
  chunks.push(new Blob(pending));pending=[];size=0
 }
 node.stream_ops={...node.stream_ops,write(stream,bytes,offset,length,position){
  if(position===node.usedBytes){
   pending.push(bytes.slice(offset,offset+length));size+=length
   if(size>=1024*1024)flush()
  }else{
   flush()
   const old=new Blob(chunks)
   if(position>old.size)throw Error('Unexpected sparse video output.')
   chunks=[old.slice(0,position),new Blob([bytes.subarray(offset,offset+length)]),old.slice(position+length)]
  }
  node.usedBytes=Math.max(node.usedBytes,position+length)
  return length
 }}
 return ()=>{
  flush()
  fs.unlink(name)
  return new Blob(chunks,{type:'video/mp4'})
 }
}

// A reset clears CLI flags but leaves FFmpeg's native allocations behind.
// Compile once per export and create a clean heap for every shot and join.
async function encoder(wasm,path,blobs){
 const f=await createFFmpegCore({instantiateWasm(imports,ready){
  const instance=new WebAssembly.Instance(wasm,imports)
  ready(instance,wasm)
  return instance.exports
 }})
 const fs=f.FS
 fs.mkdir(path);fs.mount(fs.filesystems.WORKERFS,{blobs},path)
 let log=''
 f.setLogger(({message})=>log=(log+' '+message).slice(-500))
 function run(args){
  log='';f.reset()
  if(f.exec(...args))throw Error(log||'Encoding failed. Check the source clips and free storage.')
 }
 return {fs,run}
}
async function prepare(wasm,file,duration){
 const {fs,run}=await encoder(wasm,'/raw',[{name:'input.mp4',data:file}])
 const input='/raw/input.mp4',name='part.mov',output=blobOutput(fs,name)
 try{run(prepareShot(input,duration,name,{mobile:true}))}catch(e){
  if(!needsSilence(e.message))throw e
  run(prepareShot(input,duration,name,{mobile:true,silent:true}))
 }
 return output()
}
onmessage=async ({data})=>{
 try{
  const files=data.files||data
  const durations=data.durations||files.map(()=>15)
  if(files.length<1||files.length>40||files.length!==durations.length||
     durations.some(s=>!Number.isInteger(s)||s<5||s>15))throw Error('Invalid shot durations.')
  const wasm=await WebAssembly.compile(await (await fetch('ffmpeg-core.wasm')).arrayBuffer())
  const parts=[]
  let list=''
  for(const [i,duration] of durations.entries()){
   postMessage({status:'Preparing shot '+(i+1)+' of '+files.length})
   const name='part'+i+'.mov'
   parts.push({name,data:await prepare(wasm,files[i],duration)})
   files[i]=null // Drop the worker's input reference once its part is ready.
   list+='file /parts/'+name+'\nduration '+duration+'\n'
  }
  postMessage({status:'Joining '+files.length+' shot(s)'})
  const {fs,run}=await encoder(wasm,'/parts',parts)
  fs.writeFile('list.txt',list)
  const movie=blobOutput(fs,'final.mp4')
  run(finishMovie('list.txt',durations.reduce((a,b)=>a+b,0),'final.mp4',true))
  postMessage({data:movie()})
 }catch(e){postMessage({error:String(e)})}
}
