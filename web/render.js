importScripts('ffmpeg-core.js')
onmessage=async ({data:files})=>{
 try{
 const f=await createFFmpegCore({wasmBinary:await (await fetch('ffmpeg-core.wasm')).arrayBuffer()})
 let log=''
 f.setLogger(({message})=>log=(log+' '+message).slice(-500))
 let list=''
 for(let i=0;i<files.length;i++){
 postMessage({status:'Preparing shot '+(i+1)+' of '+files.length})
 f.FS.writeFile('input.mp4',new Uint8Array(await files[i].arrayBuffer()))
 const name='part'+i+'.mp4'
 if(f.exec('-i','input.mp4','-map','0:v:0','-map','0:a:0','-t','15','-vf','fps=24,format=yuv420p','-c:v','libx264','-threads','1','-preset','ultrafast','-crf','17','-af','aresample=48000,apad,afade=t=in:d=0.035,afade=t=out:st=14.96:d=0.04','-ac','2','-c:a','aac',name))throw Error(log)
 f.reset();f.FS.unlink('input.mp4');list+='file '+name+'\nduration 15\n'
 }
 f.FS.writeFile('list.txt',list)
 if(f.exec('-f','concat','-safe','0','-i','list.txt','-c','copy','-t',String(files.length*15),'-movflags','+faststart','final.mp4'))throw Error(log)
 let data=f.FS.readFile('final.mp4');postMessage({data},[data.buffer])
 }catch(e){postMessage({error:String(e)})}
}
