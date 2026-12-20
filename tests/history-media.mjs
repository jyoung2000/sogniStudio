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
