import {test} from 'node:test'
import assert from 'node:assert/strict'
import {renderIndex,projectMedia,showMedia,mediaKind} from '../history-media.js'

const j={id:'proj',record:{jobs:[
 {id:'worker',imgID:'out',status:'jobCompleted',resultUrl:'https://media.example.org/old.mp4?sig=demo'},
 {id:'more',status:'jobCompleted',outputFormat:'png'},
 {id:'unfinished',status:'assigned'},
 {id:'hidden',status:'jobCompleted',triggeredNSFWFilter:true}
]}}
const response={jobs:[{id:'out',status:'completed',url:'https://media.example.org/old.mp4?sig=demo'},
 {id:'hidden',status:'completed',urlUnavailable:'sensitiveContent'}]}
const client={projects:{getResult:async()=>response}}
const signal=new AbortController().signal
test('only delivered render IDs enter the cache, without links or keys',()=>{
 assert.deepEqual(renderIndex(j.record),['out','more'])
 assert.deepEqual(renderIndex({...j.record,mediaEncrypted:true}),[])
 assert.equal(mediaKind('not-media','VIDEO/MP4'), 'video')
})
test('keep the right media kind and include additional cached renders if the status is truncated',async()=>{
 const items=await projectMedia(client,j,signal)
 assert.deepEqual(items.map(x=>[x.id,x.kind]),[['out','video'],['more','image']])
 assert.deepEqual(await projectMedia(client,{...j,record:{...j.record,mediaEncrypted:true}},signal),[])
})
test('preview callbacks are attached only to the requested project render and fail closed on missing IDs',async t=>{
 const old=globalThis.document
 t.after(()=>{globalThis.document=old})
 globalThis.document={createElement:tag=>({tag})}
 const elements=[],rated=[]
 const panel={replaceChildren(){elements.length=0},append:el=>elements.push(el)}
 const rate=(container,file,index)=>{
  assert.equal(container,panel)
  rated.push([elements.at(-1).tag,file.id,index])
 }
 await showMedia(client,{...j,onlyRender:'out'},panel,signal,null,rate)
 assert.deepEqual(rated,[['video','out',0]])
 for(const onlyRender of ['hidden','absent']){
  await showMedia(client,{...j,onlyRender},panel,signal,null,rate)
  assert.deepEqual(elements,[])
  assert.match(panel.textContent,/No playable/)
 }
 assert.equal(rated.length,1)
 const sdk={projects:{getResult:async()=>({jobs:[...response.jobs,{id:'out',result:{mediaEncrypted:true}}]})}}
 assert.deepEqual((await projectMedia(sdk,j,signal)).map(f=>f.id),['more'])
})
test('workflow ratings use artifact IDs or the original slot, independent of expiring links',async t=>{
 const old=globalThis.document
 t.after(()=>{globalThis.document=old})
 globalThis.document={createElement:tag=>({tag})}
 const calls=[],elements=[]
 const panel={replaceChildren(){elements.length=0},append:el=>elements.push(el)}
 const url='https://media.example.org/movie.mp4?sig=123'
 const artifacts=[null,{id:'hidden',sensitiveContentWithheld:true,url},{id:'take',url},{url},{id:url,url}]
 await showMedia({}, {mode:'workflow',artifacts},panel,signal,null,(container,file,index)=>{
  assert.equal(container,panel)
  assert.equal(file.id,undefined)
  calls.push([elements.at(-1).tag,file.key,index])
 })
 assert.deepEqual(calls,[['video','take',0],['video','3',1],['video','4',2]])
})
test('an expired URL uses the matching backup or a single fresh signature, never a new generation',async t=>{
 const elements=[],messages=[],requested=[],backupCalls=[]
 const old=globalThis.document
 t.after(()=>{globalThis.document=old})
 globalThis.document={createElement:tag=>({tag,replaceWith:message=>messages.push(message)}),createTextNode:s=>s}
 const panel={replaceChildren(){},append:el=>elements.push(el)}
 const ctl=new AbortController()
 const sdk={projects:{...client.projects,async mediaDownloadUrl(args){requested.push(args);return 'https://media.example.org/fresh.mp4'}}}
 await showMedia(sdk,j,panel,ctl.signal,async id=>{
  backupCalls.push(id)
  if(id==='more')return new Blob(['saved'],{type:'image/png'})
 })
 assert.deepEqual(elements.map(el=>el.tag),['video','img'])
 assert.match(elements[1].src,/^blob:/)
 const saved=elements[1].src
 await elements[0].onerror()
 assert.equal(elements[0].src,'https://media.example.org/fresh.mp4')
 await elements[0].onerror()
 assert.deepEqual(requested,[{jobId:'proj',id:'out',type:'complete'}])
 assert.deepEqual(backupCalls,['more','out'])
 assert.equal(messages.length,1)
 ctl.abort()
 await assert.rejects(fetch(saved))
})
