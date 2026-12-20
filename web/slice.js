// Shared by Android's FFmpeg worker and Docker's native FFmpeg. Seek before
// decoding, then discard the pre-roll from the nearest preceding keyframe.
// Keeping the original timestamps through fps/aresample also preserves offsets.
function sliceArgs(input,start,seconds,output){
 if(!Number.isInteger(start)||start<0||!Number.isInteger(seconds)||seconds<5||seconds>15||start+seconds>86400)
  throw Error('Choose a 5–15 second shot within the first 24 hours of the source.')
 const box="scale=w='min(iw,if(gte(iw,ih),1280,720))':h='min(ih,if(gte(iw,ih),720,1280))':force_original_aspect_ratio=decrease:force_divisible_by=2"
 // The timeline uses whole seconds. For a fractional last shot, hold the
 // last frame for at most a second and pad missing audio with silence.
 return ['-nostdin','-loglevel','error','-y','-threads','1','-filter_threads','1',
  '-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0',
  '-ss',String(start),'-i',input,
  '-map','0:V:0','-map','0:a:0?','-map_metadata','-1','-map_chapters','-1','-t',String(seconds),
  '-vf','fps=24:start_time=0,'+box+',setsar=1,format=yuv420p,tpad=stop_mode=clone:stop_duration=1',
  '-c:v','libx264','-threads','1','-preset','ultrafast','-crf','19','-maxrate','6M','-bufsize','8M',
  '-af','aresample=48000:async=1:first_pts=0,apad','-c:a','aac','-b:a','128k','-ac','2',
  '-f','mp4',output]
}
// FFmpeg can exit successfully on a truncated input. Inspect only our own
// short, non-fragmented MP4 output before submitting a billable generation.
function verifySlice(bytes,seconds){
 const invalid=()=>{throw Error('Incomplete reference clip. Check the selected time range and the source MP4.')}
 const data=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
 function box({at,end},name,min){
  while(at+8<=end){
   const length=data.getUint32(at)
   if(length<8||at+length>end)invalid()
   if(String.fromCharCode(...bytes.subarray(at+4,at+8))===name){
    if(length<8+min)invalid()
    return {at:at+8,end:at+length}
   }
   at+=length
  }
  invalid()
 }
 const movie=box({at:0,end:bytes.length},'moov',0)
 const head=box(movie,'mvhd',20).at
 const track=box(box(movie,'trak',0),'tkhd',84).at
 const scale=data.getUint32(head+12)
 // Our first track is always video. Reject audio-only or overlong output.
 if(data.getUint8(head)||data.getUint8(track)||!scale||!data.getUint32(track+76)||
    data.getUint32(head+16)!==scale*seconds||data.getUint32(track+20)!==scale*seconds)invalid()
 return bytes
}
if(typeof module!=='undefined')module.exports={sliceArgs,verifySlice}
else{
 importScripts('ffmpeg-core.js')
 self.onmessage=async({data:{file,start,seconds}})=>{
  try{
   const args=sliceArgs('/raw/input.mp4',start,seconds,'clip.mp4')
   const f=await createFFmpegCore({wasmBinary:await (await fetch('ffmpeg-core.wasm')).arrayBuffer()})
   const fs=f.FS
   // WORKERFS uses Blob slices on demand, never a copy of the entire source.
   fs.mkdir('/raw')
   fs.mount(fs.filesystems.WORKERFS,{blobs:[{name:'input.mp4',data:file}]},'/raw')
   let log=''
   f.setLogger(({message})=>log=(log+' '+message).slice(-400))
   if(f.exec(...args))throw Error(log||'Could not prepare the reference clip. Check the MP4 and available memory.')
   const bytes=verifySlice(fs.readFile('clip.mp4'),seconds)
   postMessage({bytes},[bytes.buffer])
  }catch(e){postMessage({error:e.message||'Unable to prepare this video.'})}
 }
}
