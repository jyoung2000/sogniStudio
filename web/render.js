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
async function prepare(wasm,file,duration,last,previousSeconds,offset,continuous){
 const inputs=[{name:'input.mp4',data:file}]
 if(last)inputs.push({name:'previous.mov',data:last.data})
 const options={mobile:true,continuous,offset,previous:last&&'/raw/previous.mov',previousSeconds}
 const {fs,run}=await encoder(wasm,'/raw',inputs)
 const input='/raw/input.mp4',name='part.mov',output=blobOutput(fs,name)
 try{run(prepareShot(input,duration,name,options))}catch(e){
  if(!needsSilence(e.message))throw e
  run(prepareShot(input,duration,name,{...options,silent:true}))
 }
 return output()
}
onmessage=async ({data})=>{
 try{
  if(data.lastFrame){
   // Decode independently of the activity, screen visibility or video controls.
   const core=await createFFmpegCore({wasmBinary:await (await fetch('ffmpeg-core.wasm')).arrayBuffer()})
   const fs=core.FS
   fs.mkdir('/raw')
   fs.mount(fs.filesystems.WORKERFS,{blobs:[{name:'input.mp4',data:data.lastFrame}]},'/raw')
   if(!Number.isFinite(data.seconds)||data.seconds<5||data.seconds>15.09)throw Error('Invalid shot duration.')
   if(core.exec('-loglevel','error','-threads','1','-filter_threads','1','-protocol_whitelist','file','-f','mov',
    '-enable_drefs','0','-use_absolute_path','0','-ss',String(data.seconds-1/24),
    '-i','/raw/input.mp4','-map','0:V:0','-map_metadata','-1','-an',
    '-threads','1','-c:v','png','-fps_mode','passthrough','-frames:v','1','-f','image2','frame%04d.png'))throw Error('Closing frame extraction failed.')
   const bytes=fs.readFile('frame0001.png')
   if(!bytes.length)throw Error('No closing frame available.')
   postMessage({frame:new Blob([bytes],{type:'image/png'})})
   return
  }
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
   parts.push({name,data:await prepare(wasm,files[i],duration,data.smooth===false?null:parts[i-1],durations[i-1],data.offsets?.[i],data.continuous===true&&data.smooth!==false)})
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
