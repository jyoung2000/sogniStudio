import assert from 'node:assert/strict'
import {test} from 'node:test'
import {uploadCloudFile,needsCloudRefresh,refreshCloudSource} from '../cloud-upload.mjs'

const key='offline-test-key'
const upload='https://new-store.example/bucket/a%2Fb?sig=opaque%3D&time=1'
const download='https://another-store.example/exact%2fpath?sig=opaque%2F%3D&time=2'
const signed=data=>Response.json({status:'success',data})
const file=type=>new Blob([Uint8Array.of(0,1,254,255)],{type})

test('unique per-file slots, MIME and key isolation for Sogni image, video and audio uploads',async t=>{
 const calls=[],ids=new Set()
 t.mock.method(globalThis,'fetch',async (url,init)=>{
  calls.push({url,init})
  return init.method==='PUT'?new Response(null,{status:200}):
   url.includes('uploadUrl?')?signed({uploadUrl:upload}):signed({downloadUrl:download})
 })
 for(const [kind,mime,path,type,contentType=mime] of [
  ['image','image/png','image','referenceImage'],
  ['image','image/webp','image','referenceImage'],
  ['video','video/mp4','media','referenceVideo'],
  ['audio','audio/wav','media','referenceAudio'],
  ['audio','audio/x-m4a','media','referenceAudio','audio/mp4']
 ]){
  calls.length=0
  const source=file(mime)
  assert.equal(await uploadCloudFile(source,kind,key),download)
  assert.deepEqual(calls.map(c=>c.init.method),['GET','PUT','GET'])
  for(const {url,init} of calls){
   assert.equal(init.redirect,'error')
   assert.equal(init.credentials,'omit')
   assert.equal(init.referrerPolicy,'no-referrer')
   assert(!url.includes(key))
  }
  const jobId=new URL(calls[0].url).searchParams.get('jobId')
  assert.match(jobId,/^[a-f0-9-]{36}$/)
  assert(!ids.has(jobId))
  ids.add(jobId)
  for(const [call,field] of [[calls[0],'uploadUrl'],[calls[2],'downloadUrl']]){
   const url=new URL(call.url)
   assert.equal(url.origin,'https://api.sogni.ai')
   assert.equal(url.pathname,'/v1/'+path+'/'+field)
   assert.deepEqual(Object.fromEntries(url.searchParams),{type,contentType,jobId})
   assert.deepEqual(call.init.headers,{'api-key':key})
   assert.equal(call.init.cache,'no-store')
  }
  assert.equal(calls[1].url,upload)
  assert.equal(calls[1].init.body,source)
  assert.deepEqual(calls[1].init.headers,{'Content-Type':contentType})
 }
})

test('reject local validation errors without making any requests',async t=>{
 const network=t.mock.method(globalThis,'fetch',()=>assert.fail('unexpected request'))
 await assert.rejects(uploadCloudFile(file('video/mp4'),'image',key),/Unsupported/)
 await assert.rejects(uploadCloudFile(file('image/svg+xml'),'image',key),/Unsupported/)
 await assert.rejects(uploadCloudFile(file('image/png'),'complete',key),/reference file/)
 await assert.rejects(uploadCloudFile(new Blob(),'image',key),/non-empty/)
 await assert.rejects(uploadCloudFile(file('image/png'),'image','  '),/API key/)
 assert.equal(network.mock.callCount(),0)
})

test('fail closed on errors and insecure or redirected links without exposing secrets',async t=>{
 let responses
 const network=t.mock.method(globalThis,'fetch',async()=>{
  const response=responses.shift()
  if(response instanceof Error)throw response
  return response
 })
 for(const sequence of [
  [new Response(key,{status:403})],
  [new Response('not JSON '+key)],
  [new Error(key)],
  [Response.redirect(upload,307)],
  [signed({uploadUrl:'http://store.example/file'})],
  [signed({uploadUrl:'https://user:password@store.example/file'})],
  [signed({uploadUrl:upload}),new Error(upload)],
  [signed({uploadUrl:upload}),new Response(upload,{status:503})],
  [signed({uploadUrl:upload}),Response.redirect(download,307)],
  [signed({uploadUrl:upload}),new Response(),signed({downloadUrl:'data:text/plain,xyz'})],
  [signed({uploadUrl:upload}),new Response(),signed({})]
 ]){
  const previous=network.mock.callCount()
  responses=[...sequence]
  await assert.rejects(uploadCloudFile(file('image/jpeg'),'image',key),error=>{
   assert.doesNotMatch(error.message,/offline-test-key|https:|opaque|password/)
   return true
  })
  assert.equal(network.mock.callCount()-previous,sequence.length)
 }
})

test('refresh only a known expired binding, never send an API key to a pasted URL',async t=>{
 const cloudJobId=crypto.randomUUID()
 const ref={cloudUrl:download,cloudJobId,kind:'image',mimeType:'image/png',cloudLinkedAt:Date.now()}
 const network=t.mock.method(globalThis,'fetch',async (url,options)=>{
  assert.equal(options.method,'GET')
  assert.equal(options.headers['api-key'],key)
  const path=new URL(url)
  assert.equal(path.origin,'https://api.sogni.ai')
  assert.equal(path.pathname,'/v1/image/downloadUrl')
  assert.equal(path.searchParams.get('type'),'referenceImage')
  assert.equal(path.searchParams.get('jobId'),cloudJobId)
  return signed({downloadUrl:'https://storage.test/fresh'})
 })
 assert.equal(needsCloudRefresh(ref),false)
 assert.equal(await refreshCloudSource(ref,key),ref)
 const old={...ref,cloudLinkedAt:1}
 assert.equal(needsCloudRefresh(old),true)
 await assert.rejects(refreshCloudSource({...old,cloudJobId:undefined},key),/original/)
 assert.equal(network.mock.callCount(),0)
 assert.equal((await refreshCloudSource(old,key)).cloudUrl,'https://storage.test/fresh')
 assert.equal(network.mock.callCount(),1)
 assert.equal(old.cloudUrl,download)
})
