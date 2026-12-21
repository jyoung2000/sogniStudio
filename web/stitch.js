// Shared by the Docker worker and Android's FFmpeg Web Worker.
// Normalize one shot at a time. Keeping the intermediate audio as PCM means
// one AAC encoder delay for the whole export instead of one per cut.
function prepareShot(input,seconds,output,{mobile=false,silent=false,previous,previousSeconds}={}){
 const audio=silent?['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']:[]
 const fade=(seconds-.008).toFixed(3)
 const normalize='setpts=PTS-STARTPTS,fps=24,format=yuv420p,setsar=1,tpad=stop_mode=clone:stop_duration=0.125'
 // Blend the last displayed frame into the next four incoming frames.
 // An overlapping crossfade would shorten the movie at every boundary.
 // Read only the tail of the prior normalized part, never the entire timeline.
 const tail=previous?['-threads','1','-ss',String(previousSeconds-.05),'-i',previous]:[]
 const video=previous?['-filter_complex_threads','1','-filter_complex',
  '[0:v:0]'+normalize+'[next];['+(silent?2:1)+':v:0]setpts=PTS-STARTPTS[tail];'+
  "[next][tail]blend=all_expr='A*N/5+B*(1-N/5)':enable='lt(n,4)'[v]",'-map','[v]']:
  ['-map','0:v:0','-vf',normalize]
 return ['-loglevel','error','-threads','1','-i',input,...audio,...tail,
  ...video,'-map',silent?'1:a:0':'0:a:0','-t',String(seconds),
  '-c:v','libx264','-threads',mobile?'1':'2','-preset',mobile?'ultrafast':'veryfast',
  '-crf','18','-maxrate','12M','-bufsize','24M','-bf','0',
  '-af','aresample=48000,asetpts=PTS-STARTPTS,apad,afade=t=in:d=0.008,afade=t=out:st='+fade+':d=0.008',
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
