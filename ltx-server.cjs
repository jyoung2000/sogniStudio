// Single-purpose adapter. Accept inline media only and never follow a
// redirect or retrieve a result URL on the user's server.
const endpoint='https://api.ltx.io/v2/video-shot-edit'
async function shotEdit(req,res,readJSON,limited){
 const send=(code,data={})=>{
  res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store'})
  res.end(JSON.stringify(data))
 }
 const key=req.headers['x-ltx-key'],token=req.headers['idempotency-key'],id=req.headers['x-ltx-job']
 if(!key||!/^[!-~]{1,512}$/.test(key))return send(401)
 if(id!==undefined&&!/^[a-zA-Z0-9_-]{1,128}$/.test(id))return send(400)
 const headers={Authorization:'Bearer '+key}
 const options={method:id?'GET':'POST',headers,redirect:'error',signal:AbortSignal.timeout(120000)}
 if(!id){
  if(limited())return send(403)
  if(!token||!/^[0-9a-f-]{36}$/.test(token))return send(400)
  let data
  try{data=await readJSON(req,32*1024*1024)}catch{return send(400)}
  const {video_uri,keyframes,prompt,edit_strength}=data||{}
  const inline=(v,prefix,limit)=>typeof v==='string'&&v.startsWith(prefix)&&v.length>prefix.length&&v.length<=limit
  if(!inline(video_uri,'data:video/mp4;base64,',15000000)||!Array.isArray(keyframes)||!keyframes.length||keyframes.length>5||
     typeof prompt!=='string'||!prompt.trim()||prompt.length>5000||!Number.isFinite(edit_strength)||edit_strength<.5||edit_strength>1.5||
     keyframes.some(k=>!inline(k?.image_uri,'data:image/jpeg;base64,',7000000)||!Number.isFinite(k.time)||k.time<0||k.time>=10)||
     new Set(keyframes.map(x=>Math.round(x.time*24))).size!==keyframes.length)return send(400)
  if(limited())return send(403)
  headers['Content-Type']='application/json'
  headers['Idempotency-Key']=token
  options.body=JSON.stringify({video_uri,keyframes:keyframes.map(({time,image_uri})=>({time,image_uri})),prompt,edit_strength})
 }
 try{
  const reply=await fetch(endpoint+(id?'/'+id:''),options)
  if(!reply.ok){await reply.body?.cancel();return send(reply.status>=400?reply.status:502)}
  const chunks=[]
  let size=0
  for await(const piece of reply.body){
   size+=piece.length
   if(size>131072)throw Error()
   chunks.push(piece)
  }
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  return send(id?200:202,{id:data.id,status:data.status,result:data.result&&{video_url:data.result.video_url}})
 }catch{return send(502)}
}
module.exports={shotEdit}
