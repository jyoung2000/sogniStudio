const test=require('node:test')
const assert=require('node:assert/strict')
const {writerJobs}=require('../writer-server.cjs')
const {setImmediate:tick}=require('node:timers/promises')

function fixture(){
 const req={headers:{'x-writer-id':crypto.randomUUID(),'x-writer-review':'1'}}
 const chat={
  response_format:{json_schema:{name:'takechain_shots'}},stream:false,billing_mode:'subscription',
  messages:[{role:'system',content:'Original instruction'},{role:'user',content:[
   {type:'text',text:JSON.stringify({shots:['Brief']})},{type:'image_url',image_url:{url:'sample'}}
  ]}]
 }
 return {req,chat}
}
function sink(){
 return {writeHead(code){this.code=code},end(text){this.body=JSON.parse(text)}}
}
const answer=shots=>Response.json({choices:[{message:{content:JSON.stringify({shots})}}]})

test('a Docker ticket stays bound to its key across both passes and reconnects',async()=>{
 const {req,chat}=fixture(),res=sink()
 const calls=[]
 let verified=0
 const jobs=writerJobs(async(url,init)=>{
  assert.equal(url,'https://api.sogni.ai/v1/chat/completions')
  assert.equal(init.headers.Authorization,'Bearer client-key')
  calls.push(JSON.parse(init.body))
  return answer([calls.length===1?'Proposal':'Final'])
 })
 jobs.start(req,res,'client-key',chat,async()=>verified++)
 assert.equal(res.code,202)
 assert.ok(jobs.active())
 jobs.result(req,res,'wrong-key')
 assert.equal(res.code,404)
 jobs.start(req,res,'client-key',chat)
 assert.equal(res.code,202)
 await tick()
 assert.equal(calls.length,2)
 assert.equal(verified,1)
 assert.match(calls[1].messages[0].content,/script critic/)
 const parts=calls[1].messages[1].content
 assert.deepEqual(JSON.parse(parts[0].text),{shots:['Brief'],proposal:['Proposal']})
 assert.deepEqual(parts[1],calls[0].messages[1].content[1])
 jobs.result(req,res,'client-key')
 assert.equal(res.code,200)
 assert.deepEqual(res.body,{shots:['Final']})
 assert.equal(jobs.active(),false)
 jobs.result(req,res,'wrong-key')
 assert.equal(res.code,404)
 assert.equal(calls.length,2)
})

test('an expired subscription prevents the Studio review and hides private errors',async()=>{
 const {req,chat}=fixture(),res=sink()
 let count=0
 const jobs=writerJobs(async()=>{count++;return answer(['First draft'])})
 jobs.start(req,res,'private-key',chat,async()=>{throw Error('private-key')})
 await tick()
 jobs.result(req,res,'private-key')
 assert.equal(count,1)
 assert.equal(res.code,502)
 assert.doesNotMatch(JSON.stringify(res.body),/private-key|First draft/)
 assert.equal(jobs.active(),false)
})
