// Sogni's SDK gives duration precedence over frames, so reverse its timing
// calculation for display only. Keep the exact original frame count in the
// request until the user actually edits Seconds.
function positive(value){
 if(typeof value==='string'&&value.trim())value=Number(value)
 return Number.isFinite(value)&&value>0?value:undefined
}
export const timingFields={
 frames:['frameCount','numFrames','videoFrames','videoFrameCount'],
 fps:['frameRate','framesPerSecond','videoFps','videoFrameRate'],
 duration:['durationSeconds','videoDuration','videoDurationSeconds','lengthSeconds','seconds'],
 durationMs:['durationMilliseconds','videoDurationMs','videoDurationMilliseconds']
}
export function timingParams(get){
 const params={}
 for(const [key,aliases] of Object.entries(timingFields)){
  const n=positive(get(key,...aliases))
  if(n==null)continue
  if(key==='durationMs'){
   if(!params.frames)params.duration??=n/1000
  }else if(key!=='frames'||Number.isSafeInteger(n))params[key]=n
 }
 return params
}
const rounded=seconds=>Number(seconds.toFixed(3))
export function videoSeconds(model='',params={}){
 const {frames,fps,duration}=timingParams((...names)=>names.map(k=>params?.[k]).find(v=>v!=null))
 if(duration)return duration
 if(!frames)return
 // Project frame counts are pre-interpolation for Wan 2.2. LTX and
 // provider-backed models include a finishing frame in their requests.
 if(/^minimax-h3-/.test(model))return rounded(frames/24)
 if(frames>1){
  if(/^wan_v2\.2-/.test(model))return rounded((frames-1)/16)
  if(/^wan3\.0-/.test(model))return rounded((frames-1)/30)
  if(/^(happywan|happyhorse|seedance-)/.test(model))return rounded((frames-1)/24)
  if(/^ltx2[35]-/.test(model))return rounded((frames-1)/(fps||24))
 }
 if(fps)return rounded(frames/fps)
}

// A movie header can reveal the delivered duration even after the original
// recipe has disappeared. Ignore it when exact request timing is available.
export function restoreMovieSeconds(params,model,seconds){
 if(!positive(seconds)||params.frames||params.duration||/vsr|video_segment/.test(model))return
 if(/^minimax-h3-/.test(model)){
  const frames=124+17*Math.round((seconds*24-124)/17)
  if(frames>=124&&frames<=362&&Math.abs(seconds-frames/24)<=.08)params.frames=frames
  else if(seconds>=124/24&&seconds<=362/24)params.duration=rounded(seconds)
 }else{
  params.duration=rounded(seconds)
 }
}

const timedTools=new Set(['generate_video','animate_photo','sound_to_video','video_to_video','dance_montage','extend_video'])
export function timedStep(plan){
 const steps=plan?.input?.steps
 if(!Array.isArray(steps))return
 const timed=steps.filter(step=>timedTools.has(step?.toolName)&&step.arguments&&typeof step.arguments==='object')
 if(timed.length!==1)return
 const step=timed[0]
 // Do not replace a dependency expression with a scalar.
 if(step.arguments.duration!=null&&!positive(step.arguments.duration))return
 return step
}
