// Only retain the response in this worker. No keys, pictures or prompts
// go into the Docker volume. A reconnect can read but never resubmit a job.
const {createHash}=require('node:crypto')
const {criticInstruction,readCompletion}=require('./screenwriter.js')
const fingerprint=k=>createHash('sha256').update(k).digest('hex')
function reply(res,status,body){
 res.writeHead(status,{'Content-Type':'application/json','X-Writer-Job':'1'})
 res.end(JSON.stringify(body))
}
function writerJobs(send=fetch){
 const jobs=new Map()
 function result(req,res,key){
  const job=jobs.get(req.headers['x-writer-id'])
  if(!key||!job||fingerprint(key)!==job.owner)return reply(res,404,{error:'Draft unavailable.'})
  return reply(res,job.status,job.data)
 }
 async function run(job,key,chat,studio,verify){
  const request=async()=>{
   const response=await send('https://api.sogni.ai/v1/chat/completions',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(600000),
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','X-Sogni-Nonstream-Keepalive':'true'},
    body:JSON.stringify(chat)
   })
   return readCompletion(response,key,'shots')
  }
  try{
   let shots=await request()
   if(studio){
    job.data={stage:'review'}
    const [system,user]=chat.messages
    const part=Array.isArray(user.content)?user.content[0]:user
    const field=part===user?'content':'text'
    part[field]=JSON.stringify({...JSON.parse(part[field]),proposal:shots})
    system.content+=criticInstruction
    chat.temperature=.12
    if(verify)await verify(key)
    shots=await request()
   }
   job.data={shots}
   job.status=200
  }catch(e){
   job.data={error:/^(Screenwriter|Sogni declined)/.test(e.message)?e.message.slice(0,340):'Screenwriter connection failed. Check your plan and connection.'}
   job.status=502
  }
 }
 function start(req,res,key,chat,verify){
  const id=req.headers['x-writer-id']
  if(!key||!/^[a-f0-9-]{36}$/.test(id)||chat?.response_format?.json_schema?.name!=='takechain_shots'||
     chat.stream!==false||chat.messages?.length!==2)throw Error('Invalid writer request.')
  if(jobs.has(id))return result(req,res,key)
  if(jobs.size>=64||[...jobs.values()].filter(j=>j.status===202).length>=4)throw Error('Writer busy. Try later.')
  const job={status:202,owner:fingerprint(key),data:{stage:'draft'}}
  jobs.set(id,job)
  void run(job,key,chat,req.headers['x-writer-review']==='1',verify).finally(()=>{
   setTimeout(()=>jobs.delete(id),3600000).unref()
  })
  result(req,res,key)
 }
 return {start,result,active:()=>[...jobs.values()].some(j=>j.status===202)}
}
module.exports={writerJobs}
