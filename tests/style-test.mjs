// Isolated model and HTTP tests use the actual bundled comparison asset.
// The SDK is always injected. Nothing reaches the Sogni service.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {createStyleTest} from '../style-test.mjs'
import {styleSnapshot} from '../styles.js'
import {serveStyleTest} from '../style-test-server.cjs'

const sample=await readFile(new URL('../web/style-stock.webp',import.meta.url))
const stock=new Blob([sample],{type:'image/webp'})
const notes='Dense indigo stippling, ochre highlights.\nSoft edges on a linen texture.'
const output=new Blob(['test result'],{type:'image/png'})
function session(result=output){
 const calls=[],keys=[]
 let disposed=0
 const Client={async createInstance({apiKey}){
  keys.push(apiKey)
  return {
   dispose(){disposed++},
   projects:{async create(params){
    calls.push(params)
    if(result instanceof Error)throw result
    return {async waitForCompletion(){},jobs:[{getResultData:async()=>result}]}
   }}
  }
 }}
 return {Client,calls,keys,disposed:()=>disposed}
}

test('One stock-only Qwen edit per attempt with a fixed comparison seed and exact custom style',async()=>{
 const mock=session()
 for(const input of [stock,sample]){
  const out=await createStyleTest(mock.Client,'demo',notes,input)
  assert.equal(out,output)
  const p=mock.calls.at(-1)
  assert.equal(p.contextImages.length,1)
  assert.equal(p.contextImages[0],input)
  assert.ok(p.positivePrompt.endsWith(styleSnapshot({notes,preset:'none',strength:'Balanced'}).direction))
  assert.equal(p.type,'image')
  assert.equal(p.modelId,'qwen_image_edit_2511_fp8')
  assert.equal(p.numberOfMedia,1)
  assert.deepEqual([p.width,p.height,p.steps,p.billingMode,p.tokenType],[1024,1024,20,'subscription','spark'])
 }
 assert.equal(mock.calls.length,2)
 assert.equal(mock.calls[0].seed,mock.calls[1].seed)
 assert.equal(mock.disposed(),2)
})

test('Invalid inputs never spend a request and stale sessions do not start an edit',async()=>{
 const mock=session()
 for(const text of ['','   ',null,{},'x'.repeat(601),'@persona','<b>text</b>','https://remote.invalid','blob:private']){
  await assert.rejects(createStyleTest(mock.Client,'demo',text,stock))
 }
 for(const file of [undefined,new Blob(),'/another.file',{}]){
  await assert.rejects(createStyleTest(mock.Client,'demo',notes,file))
 }
 await assert.rejects(createStyleTest(mock.Client,' ',notes,stock))
 await assert.rejects(createStyleTest(mock.Client,'demo',notes,stock,()=>false),{name:'AbortError'})
 assert.equal(mock.keys.length,0)
 let active=true
 const stale={async createInstance(args){
  active=false
  return mock.Client.createInstance(args)
 }}
 await assert.rejects(createStyleTest(stale,'demo',notes,stock,()=>active),{name:'AbortError'})
 assert.equal(mock.calls.length,0)
 assert.equal(mock.disposed(),1)
})

test('Failures and cancellations dispose clients and never auto-retry or relay signed links',async()=>{
 for(const result of [new Blob(),new Error('private URL https://remote.invalid/?signature=secret'),null]){
  const mock=session(result)
  await assert.rejects(createStyleTest(mock.Client,'demo',notes,stock),{message:'Could not finish the style test. Check Sogni History before trying again.'})
  assert.equal(mock.calls.length,1)
  assert.equal(mock.disposed(),1)
 }
 const mock=session(new Promise(()=>{}))
 await assert.rejects(createStyleTest(mock.Client,'demo',notes,stock,()=>mock.calls.length===0),{name:'AbortError'})
 assert.equal(mock.calls.length,1)
 assert.equal(mock.disposed(),1)
})

test('The preview endpoint accepts style text only, renders the local asset and strips errors',async()=>{
 let mock=session()
 const server=createServer((req,res)=>serveStyleTest(req,res,req.headers['api-key'],mock.Client))
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 try{
  const url='http://127.0.0.1:'+server.address().port+'/style-test'
  const request=(body,headers={})=>fetch(url,{method:'POST',
   headers:{'Content-Type':'application/json','api-key':'demo',...headers},body})
  for(const data of [{notes,model:'other'},{notes,stock:'person.jpg'},{notes,numberOfMedia:10},
   {notes:'@photo'},{direction:'anything'},{direction:'Use this visual style — @secret'},
   {direction:'Use this visual style — dots',model:'other'},{notes:{direction:'Use this visual style — dots'}},[],{},null,{notes:'x'.repeat(4200)}]){
   assert.equal((await request(JSON.stringify(data))).status,400)
  }
  const body=JSON.stringify({notes})
  assert.equal((await request(body,{'api-key':''})).status,400)
  assert.equal((await request(body,{'Content-Type':'text/plain'})).status,400)
  assert.equal((await request('{')).status,400)
  assert.equal(mock.calls.length,0)
  const response=await request(body)
  assert.equal(response.status,200)
  assert.equal(await response.text(),'test result')
  assert.deepEqual(mock.keys,['demo'])
  assert.deepEqual(mock.calls[0].contextImages,[sample])
  mock=session(new Error('private signed URL'))
  const failure=await request(body)
  assert.equal(failure.status,502)
  assert.equal(await failure.text(),'')
 }finally{server.close()}
})
