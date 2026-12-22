// Deterministic provider exercises the actual SDK request builder. No account access.
module.exports=class Takechain {
 id(){return 'takechain-offline'}
 async callApi(scene,{vars}){
  const {sequenceRequest}=await import('../engine.mjs')
  const refs=['Character A','Character B'].map((role,i)=>({role,kind:'image',tag:'@image'+(i+1),file:Buffer.of(i)}))
  const job={model:'minimax-h3-ref2va-fp8_r2v',mode:'sequence',refs,duration:vars.seconds,shots:[scene],
   board:[{clip:0,frameIndex:vars.frame,caption:'@image1 holds position',cut:vars.pin,file:Buffer.of(3)}]}
  const p=await sequenceRequest(job,0)
  return {output:JSON.stringify({prompt:p.positivePrompt,frame:p.keyframes[0].frameIndex,frames:p.frames})}
 }
}
