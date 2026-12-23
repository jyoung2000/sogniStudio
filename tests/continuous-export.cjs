// Run against the packaged FFmpeg as well as the system build. FFmpeg 7
// can infer 25 fps after trim + setpts and mix time bases at concat.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const {prepareShot,finishMovie}=require('../web/stitch.js')
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'takechain-clock-'))
const run=args=>execFileSync(process.env.FFMPEG||'ffmpeg',args,{cwd})
try{
 run(['-v','error','-f','lavfi','-i','testsrc2=s=160x96:r=24','-f','lavfi','-i',
  'sine=frequency=440:r=48000','-t','15.083','-c:v','libx264','-threads','1','-c:a','aac','clip.mp4'])
 let list=''
 for(let i=0;i<4;i++){
  run(prepareShot('clip.mp4',15,i+'.mov',{previous:i?(i-1)+'.mov':null,
   previousSeconds:15,offset:[0,2,1,2][i],continuous:true}))
  list+='file '+i+'.mov\nduration 15\n'
 }
 fs.writeFileSync(path.join(cwd,'list.txt'),list)
 run(finishMovie('list.txt',60,'final.mp4'))
 const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',
  '-show_entries','stream=codec_name,index,duration:packet=stream_index,pts_time','final.mp4'],{cwd}))
 const video=streams.find(s=>s.codec_name==='h264')
 assert(streams.some(s=>s.codec_name==='aac'))
 for(const stream of streams)assert(Math.abs(+stream.duration-60)<.05)
 const frames=packets.filter(p=>p.stream_index===video.index)
 assert.equal(frames.length,1440)
 frames.forEach(({pts_time},i)=>assert(Math.abs(+pts_time-i/24)<.00001,'frame '+i+' at '+pts_time))
 console.log('PASS · native FFmpeg, 1440 continuous frames at 24 fps with aligned audio')
}finally{fs.rmSync(cwd,{recursive:true,force:true})}
