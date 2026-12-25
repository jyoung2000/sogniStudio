// Decode real pictures. Test the same operations used by the native worker.
const {test}=require('node:test')
const fs=require('node:fs'),os=require('node:os'),path=require('node:path')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const {prepareShot,checkPart,closingFrame,finishMovie,localPlan}=require('../web/stitch.js')
const ff=process.env.FFMPEG||'ffmpeg'
function fixture(t){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'takechain-grid-'))
 t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
 const run=args=>execFileSync(ff,args,{cwd})
 const blob=file=>new Blob([fs.readFileSync(path.join(cwd,file))])
 const create=(src,file,duration)=>run(['-v','error','-f','lavfi','-i',src,'-t',duration,'-c:v','libx264','-threads','1',file])
 return {cwd,run,blob,create}
}

test('condition on the exact exported closing frame, even when a pre-roll was trimmed',async t=>{
 const {run,blob,create}=fixture(t)
 create("color=red:s=96x64:r=24,drawbox=color=lime:t=fill:enable='eq(n,120)',drawbox=color=blue:t=fill:enable='eq(n,121)'",'motion.mp4','5.15')
 const color=(file,n)=>run(['-v','error','-i',file,'-vf','trim=start_frame='+n+',scale=1:1','-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
 for(const offset of [0,1,2]){
  const part=offset+'.mov',guide=offset+'.png'
  run(prepareShot('motion.mp4',5,part,{offset,silent:true}))
  assert.deepEqual(await checkPart(blob(part),5,offset),{width:96,height:64})
  run(closingFrame('motion.mp4',5+offset/24,guide))
  for(const pixel of [color(guide,0),color(part,119)])assert(pixel[offset]>220,JSON.stringify(pixel))
 }
 assert.throws(()=>closingFrame('motion.mp4',16,'bad.png'))
})

test('mixed sizes, fractional lengths and missing audio retain every frame and aligned PCM',async t=>{
 const {run,blob,create,cwd}=fixture(t)
 create('color=red:s=144x96:r=24','a.mp4','1.292')
 create('color=lime:s=96x144:r=30','b.mp4','1.5')
 const plan=localPlan([1.292,1.5])
 run(prepareShot('a.mp4',plan[0],'a.mov',{silent:true}))
 const canvas=await checkPart(blob('a.mov'),plan[0],0)
 run(prepareShot('b.mp4',plan[1],'b.mov',{previous:'a.mov',previousSeconds:plan[0],canvas,silent:true}))
 await checkPart(blob('b.mov'),plan[1],1,canvas)
 fs.writeFileSync(path.join(cwd,'list.txt'),'file a.mov\nduration 1.291667\nfile b.mov\nduration 1.5\n')
 run(finishMovie('list.txt',67/24,'final.mp4'))
 const {streams}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json','-show_streams','final.mp4'],{cwd}))
 assert.equal(+streams[0].nb_frames,67)
 assert(streams.every(s=>Math.abs(+s.duration-67/24)<.03))
 run(prepareShot('a.mp4',5,'short.mov',{silent:true}))
 await assert.rejects(()=>checkPart(blob('short.mov'),5,1),/Shot 2/)
 await assert.rejects(()=>checkPart(new Blob(['broken']),5,3),/Shot 4/)
})

test('two complete ten-minute exports fit without increasing the render budget',()=>{
 assert.deepEqual(localPlan([600,600]),[600,600])
 assert.deepEqual(localPlan([1.041,8.21]),[25/24,197/24])
 for(const invalid of [[600,600,1],[601],[Infinity],[.01],[],Array(41).fill(1)])assert.throws(()=>localPlan(invalid))
})
