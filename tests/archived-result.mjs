import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createHash} from 'node:crypto'
import {createArchive} from '../archive.cjs'
import {getArchivedResult} from '../archived-result.js'

const sha=s=>createHash('sha256').update(s).digest('hex')
const reply=(text,size=text.length)=>new Response(text,{headers:{'content-length':String(size)}})

test('Docker resolves the exact backed-up render and deduplicated aliases after restart',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tc-results-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(dir+'/gallery')
 const ids={},files={}
 for(const id of ['first','second']){
  const file=ids[sha('render/project/'+id)]='Takechain-archive-'+sha(id)+'.png'
  const location=dir+'/gallery/'+file
  fs.writeFileSync(location,id)
  const {size,mtimeMs}=fs.statSync(location)
  files[file]={hash:sha(id),size,mtimeMs,projectId:'project',media:'image'}
 }
 ids[sha('render/elsewhere/duplicate')]=ids[sha('render/project/second')]
 ids[sha('render/project/deleted')]=null
 ids[sha('render/project/traversal')]='../other.png'
 fs.writeFileSync(dir+'/archive.json',JSON.stringify({ids,files,groups:{}}))
 const archive=createArchive({dir}),requests=[]
 t.mock.method(globalThis,'fetch',async (url,options)=>{
  requests.push([url,options])
  const name=archive.result(url.split('/').at(-1))
  return name?reply(fs.readFileSync(dir+'/gallery/'+name,'utf8')):new Response(null,{status:404})
 })
 assert.equal(await (await getArchivedResult('project','second')).text(),'second')
 assert.equal(await (await getArchivedResult('elsewhere','duplicate')).text(),'second')
 assert.equal(await getArchivedResult('project','deleted'),undefined)
 assert.equal(await getArchivedResult('project','traversal'),undefined)
 assert.equal(await getArchivedResult('missing','first'),undefined)
 assert.equal(requests[0][0],'/archive-result/'+sha('render/project/second'))
 assert.deepEqual(requests[0][1].headers,{'x-takechain':'1'})
 assert.equal(requests[0][1].credentials,'omit')
 assert.equal(requests[0][1].redirect,'error')
 const location=dir+'/gallery/'+ids[sha('render/project/first')]
 fs.renameSync(location,dir+'/outside')
 fs.symlinkSync(dir+'/outside',location)
 assert.equal(await getArchivedResult('project','first'),undefined)
})

test('Android uses the account-scoped source hash and rejects missing, aborted or oversized bodies',async t=>{
 const wallet='0x'+'Ab'.repeat(20),calls=[]
 const responses=[reply('image'),reply('image',96*1024**2+1),reply('image',30),reply('image',3),new Response('unsized')]
 globalThis.Takechain={}
 t.after(()=>{delete globalThis.Takechain})
 t.mock.method(globalThis,'fetch',async url=>{calls.push(url);return responses.shift()})
 const get=(signal)=>getArchivedResult('project','job',signal,wallet)
 assert.equal(await getArchivedResult('project','job'),undefined)
 assert.equal(await getArchivedResult('project','../file',undefined,wallet),undefined)
 assert.equal(await get(AbortSignal.abort()),undefined)
 assert.equal(calls.length,0)
 assert.equal(await (await get()).text(),'image')
 assert.equal(calls[0],'/archive-result/'+sha(sha(wallet.toLowerCase())+':project:project:job'))
 for(let i=0;i<4;i++)assert.equal(await get(),undefined)
})

test('large videos stream from the gallery while buffered reads and path traversal stay blocked',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tc-stream-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(dir+'/gallery')
 const src=sha('render/large/clip'),name='Takechain-archive-'+sha('clip')+'.mp4'
 const location=dir+'/gallery/'+name
 fs.writeFileSync(location,'ftyp')
 fs.truncateSync(location,150*1024**2)
 const {size,mtimeMs}=fs.statSync(location)
 fs.writeFileSync(dir+'/archive.json',JSON.stringify({ids:{[src]:name},files:{[name]:{size,mtimeMs,media:'video',hash:sha('clip')}},groups:{}}))
 const service=createArchive({dir})
 assert.equal(service.result(src),undefined)
 assert.equal(service.result(src,true),name)
 let playbackPath='/gallery/'+name
 t.mock.method(globalThis,'fetch',async (url,opts)=>{
  assert.equal(url,'/archive-playback/'+src)
  assert.deepEqual(opts.headers,{'x-takechain':'1'})
  return Response.json({path:playbackPath})
 })
 const play=()=>getArchivedResult('large','clip',undefined,undefined,false,'video')
 assert.equal(await play(),playbackPath)
 for(playbackPath of ['/gallery/../bad.mp4','https://example.invalid/movie','/gallery/Takechain-x.png']){
  assert.equal(await play(),undefined)
 }
 fs.truncateSync(location,1)
 assert.equal(service.result(src,true),undefined)
})
