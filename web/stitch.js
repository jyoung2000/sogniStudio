// Shared by the Docker worker and Android's FFmpeg Web Worker.
// Normalize one shot at a time. Keeping the intermediate audio as PCM means
// one AAC encoder delay for the whole export instead of one per cut.
function prepareShot(input,seconds,output,{mobile=false,silent=false}={}){
 const audio=silent?['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']:[]
 const fade=(seconds-.04).toFixed(2)
 return ['-loglevel','error','-threads','1','-i',input,...audio,
  '-map','0:v:0','-map',silent?'1:a:0':'0:a:0','-t',String(seconds),
  '-vf','setpts=PTS-STARTPTS,fps=24,format=yuv420p',
  '-c:v','libx264','-threads',mobile?'1':'2','-preset',mobile?'ultrafast':'veryfast',
  '-crf','18','-maxrate','12M','-bufsize','24M','-bf','0',
  '-af','aresample=48000,asetpts=PTS-STARTPTS,apad,afade=t=in:d=0.04,afade=t=out:st='+fade+':d=0.04',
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
