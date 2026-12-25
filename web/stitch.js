// Docker and the WebView use the same frame grid for both conditioning and
// export. A timestamp seek alone can return a different picture on VFR clips.
const pictureGrid='setpts=PTS-STARTPTS,fps=24,format=yuv420p,setsar=1,tpad=stop_mode=clone:stop=3'
const movieInput=['-threads','1','-protocol_whitelist','file','-f','mov','-enable_drefs','0','-use_absolute_path','0']
function closingFrame(input,end,output){
 const count=Math.round(end*24)
 if(!Number.isFinite(end)||count<120||count>362||Math.abs(end*24-count)>.0001)
  throw Error('Invalid closing frame.')
 // Count in presentation order, including the opening frames skipped at export.
 return ['-loglevel','error','-filter_threads','1',...movieInput,'-i',input,
  '-map','0:V:0','-map_metadata','-1','-an','-vf',pictureGrid+',trim=start_frame='+(count-1),
  '-threads','1','-c:v','png','-fps_mode','passthrough','-frames:v','1','-f','image2','-update','1',output]
}

// Normalize one shot at a time. Keep PCM until the final join so AAC encoder
// delay is paid only once. Match the first part's actual encoded dimensions.
function prepareShot(input,seconds,output,{mobile=false,silent=false,previous,previousSeconds,offset=0,continuous=false,canvas}={}){
 const frames=Math.round(seconds*24)
 if(![0,1,2].includes(offset)||!Number.isFinite(seconds)||seconds<.25||seconds>600||Math.abs(seconds*24-frames)>.0001)throw Error('Invalid shot window.')
 const audio=silent?['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']:[]
 const fade=(seconds-.008).toFixed(3)
 let normalize=pictureGrid+',trim=start_frame='+offset+':end_frame='+(offset+frames)+',setpts=PTS-STARTPTS'
 if(canvas){
  const {width,height}=canvas
  if(![width,height].every(x=>Number.isInteger(x)&&x>0&&x<=8192&&x%2===0))throw Error('Invalid export size.')
  const box=width+':'+height
  normalize+=',scale='+box+':force_original_aspect_ratio=decrease:force_divisible_by=2,pad='+box+':(ow-iw)/2:(oh-ih)/2,setsar=1'
 }
 // Only dissolve standalone shots. A frozen dissolve on a matched action
 // doubles fast-moving edges. Read just the last frame of the preceding MOV.
 const tail=previous?['-threads','1','-ss',String(previousSeconds-.05),'-i',previous]:[]
 const sound=silent?'1:a:0':'0:a:0'
 const gain='aresample=48000:async=1:first_pts=0,aformat=sample_fmts=fltp:channel_layouts=stereo,'+
  'atrim=start_sample='+offset*2000+',asetpts=PTS-STARTPTS,apad,atrim=end_sample='+frames*2000
 const mix=continuous&&previous
 // Reflect only 12 ms to bridge the waveform without borrowing time from
 // the next line. Complementary fades avoid a gain spike on correlated audio.
 const video=mix?['-filter_complex_threads','1','-filter_complex',
  '[0:V:0]'+normalize+'[v];['+(silent?2:1)+':a:0]aresample=48000,asetpts=PTS-STARTPTS,areverse,atrim=end_sample=576[edge];'+
  '['+sound+']'+gain+'[in];[edge][in]acrossfade=ns=576:c1=hsin:c2=hsin[a]','-map','[v]']:
  previous?['-filter_complex_threads','1','-filter_complex',
  '[0:V:0]'+normalize+'[next];['+(silent?2:1)+':v:0]setpts=PTS-STARTPTS[tail];'+
  "[next][tail]blend=all_expr='A*N/5+B*(1-N/5)':enable='lt(n,4)'[v]",'-map','[v]']:
  ['-map','0:V:0','-vf',normalize]
 return ['-loglevel','error','-filter_threads','1',...movieInput,'-i',input,...audio,...tail,
  ...video,'-map',mix?'[a]':sound,'-map_metadata','-1','-map_chapters','-1','-t',String(seconds),
  '-r','24','-c:v','libx264','-threads',mobile?'1':'2','-preset',mobile?'ultrafast':'veryfast',
  '-crf','18','-maxrate','12M','-bufsize','24M','-bf','0',
  ...(mix?[]:['-af',gain+',afade=t=in:d=0.008'+(continuous?'':',afade=t=out:st='+fade+':d=0.008')]),
  '-ac','2','-c:a','pcm_s16le',output]
}
function needsSilence(message){
 return /matches no streams|does not match any streams/i.test(message)
}

// Inspect only the small MOV index produced by prepareShot. FFmpeg can exit
// successfully with a short video track and full-length padded audio. Never
// let a concat duration directive conceal that gap or shift later shots.
async function checkPart(blob,seconds,index,canvas){
 const invalid=()=>{throw Error('Shot '+(index+1)+' has incomplete video or audio. Check the source clip before joining.')}
 const read=async(at,size)=>new DataView(await blob.slice(at,at+size).arrayBuffer())
 const type=(d,i)=>String.fromCharCode(...new Uint8Array(d.buffer,i+4,4))
 for(let pos=0;pos+8<=blob.size;){
  const head=await read(pos,8),size=head.getUint32(0)
  if(size<8||pos+size>blob.size)invalid()
  if(type(head,0)!=='moov'){pos+=size;continue}
  if(size>1024*1024)invalid()
  const data=await read(pos,size)
  function boxes(parent,name){
   const found=[]
   for(let i=parent.start;i+8<=parent.end;){
    const end=i+data.getUint32(i)
    if(end<=i+7||end>parent.end)invalid()
    if(type(data,i)===name)found.push({start:i+8,end})
    i=end
   }
   return found
  }
  function one(parent,name,min=0){
   const [box]=boxes(parent,name)
   if(!box||box.end-box.start<min)invalid()
   return box
  }
  const frames=Math.round(seconds*24)
  const tracks=boxes({start:8,end:size},'trak')
  if(tracks.length!==2)invalid()
  for(const [i,track] of tracks.entries()){
   const mdia=one(track,'mdia'),mdhd=one(mdia,'mdhd',20).start
   const table=one(one(mdia,'minf'),'stbl')
   const count=data.getUint32(one(table,'stsz',12).start+8)
   if(data.getUint8(mdhd)!==0||data.getUint32(mdhd+16)*24!==frames*data.getUint32(mdhd+12)||
      count!==frames*(i?2000:1))invalid()
  }
  const end=one(tracks[0],'tkhd',84).end
  const width=data.getUint32(end-8)/65536,height=data.getUint32(end-4)/65536
  if(!width||!height||canvas&&(canvas.width!==width||canvas.height!==height))invalid()
  return {width,height}
 }
 invalid()
}
// Keep custom local edits in whole frames, including fractional seconds.
// Snap each input to its own frame count, then add those counts for concat.
function localPlan(durations){
 if(!Array.isArray(durations)||!durations.length||durations.length>40||
    durations.some(s=>!Number.isFinite(s)||s<.25||s>600.02))
  throw Error('Choose 1–40 MP4s, each between 0.25 seconds and 10 minutes.')
 const frames=durations.map(s=>Math.round(s*24))
 if(frames.reduce((a,b)=>a+b,0)>1200*24)throw Error('Choose up to 20 minutes of clips per export.')
 return frames.map(n=>n/24)
}
function finishMovie(list,seconds,output,mobile=false){
 return ['-loglevel','error','-f','concat','-safe','0','-i',list,
  '-c:v','copy','-c:a','aac','-b:a','160k','-t',String(seconds),
  ...(mobile?[]:['-movflags','+faststart']),output]
}
if(typeof module!=='undefined')module.exports={prepareShot,needsSilence,finishMovie,closingFrame,checkPart,localPlan}
