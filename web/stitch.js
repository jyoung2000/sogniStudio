// Shared by the Docker worker and Android's FFmpeg Web Worker.
// Normalize one shot at a time. Keeping the intermediate audio as PCM means
// one AAC encoder delay for the whole export instead of one per cut.
function prepareShot(input,seconds,output,{mobile=false,silent=false,previous,previousSeconds,offset=0,continuous=false}={}){
 const audio=silent?['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']:[]
 const fade=(seconds-.008).toFixed(3)
 if(![0,1,2].includes(offset))throw Error('Invalid shot offset.')
 const normalize='setpts=PTS-STARTPTS,fps=24,'+(offset?'trim=start_frame='+offset+',setpts=PTS-STARTPTS,':'')+'format=yuv420p,setsar=1,tpad=stop_mode=clone:stop_duration=0.125'
 // Blend the last displayed frame into the next four incoming frames.
 // An overlapping crossfade would shorten the movie at every boundary.
 // Read only the tail of the prior normalized part, never the entire timeline.
 const tail=previous?['-threads','1','-ss',String(previousSeconds-.05),'-i',previous]:[]
 // Matched frames already meet at the boundary. A frozen dissolve here
 // doubles fast-moving edges. Feather only the waveform, reflecting the
 // outgoing 40 ms about its last sample so the new clip stays in sync.
 const sound=silent?'1:a:0':'0:a:0'
 const gain='aresample=48000,'+(offset?'atrim=start_sample='+offset*2000+',':'')+'asetpts=PTS-STARTPTS,apad'
 const mix=continuous&&previous
 const video=mix?['-filter_complex_threads','1','-filter_complex',
  '[0:v:0]'+normalize+'[v];['+(silent?2:1)+':a:0]aresample=48000,asetpts=PTS-STARTPTS,areverse,atrim=end_sample=1920[edge];'+
  '['+sound+']'+gain+',atrim=duration='+seconds+'[in];[edge][in]acrossfade=ns=1920:c1=qsin:c2=qsin[a]','-map','[v]']:
  previous?['-filter_complex_threads','1','-filter_complex',
  '[0:v:0]'+normalize+'[next];['+(silent?2:1)+':v:0]setpts=PTS-STARTPTS[tail];'+
  "[next][tail]blend=all_expr='A*N/5+B*(1-N/5)':enable='lt(n,4)'[v]",'-map','[v]']:
  ['-map','0:v:0','-vf',normalize]
 return ['-loglevel','error','-threads','1','-i',input,...audio,...tail,
  ...video,'-map',mix?'[a]':sound,'-t',String(seconds),
  '-r','24','-c:v','libx264','-threads',mobile?'1':'2','-preset',mobile?'ultrafast':'veryfast',
  '-crf','18','-maxrate','12M','-bufsize','24M','-bf','0',
  ...(mix?[]:['-af',gain+',afade=t=in:d=0.008'+(continuous?'':',afade=t=out:st='+fade+':d=0.008')]),
  '-ac','2','-c:a','pcm_s16le',output]
}
function needsSilence(message){
 return /matches no streams|does not match any streams/i.test(message)
}
function finishMovie(list,seconds,output,mobile=false){
 return ['-loglevel','error','-f','concat','-safe','0','-i',list,
  '-c:v','copy','-c:a','aac','-b:a','160k','-t',String(seconds),
  ...(mobile?[]:['-movflags','+faststart']),output]
}
if(typeof module!=='undefined')module.exports={prepareShot,needsSilence,finishMovie}
