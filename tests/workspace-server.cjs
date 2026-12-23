const test=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),os=require('node:os'),http=require('node:http')
const {createWorkspace}=require('../workspace-server.cjs')
const {createSyncHub}=require('../sync-server.cjs')
const {sanitizeJob,sanitizeHistory}=require('../workspace-codec.cjs')
const {dockerArchive}=require('../workspace-archive.cjs')
const uid=()=>crypto.randomUUID()
const secret=()=>Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url')
const recipe=()=>({uid:uid(),mode:'single',media:'image',state:'Waiting',shots:['River'],refs:[],completed:0,model:'test',id:23})
function setup(t){
 const dir=fs.mkdtempSync(os.tmpdir()+'/studio-sync-')
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(dir+'/gallery')
 const jobs=[]
 const create=()=>createWorkspace({dir,jobs:()=>jobs,locationOf:j=>dir+'/'+j.uid})
 const workspace=create()
 const sync=(op,input={})=>workspace.sync('/library/workspace-'+op,input)
 return {create,workspace,dir,jobs,sync}
}

test('shared recipes preserve references and settings without granting saved credentials or signed links',()=>{
 const cloudUrl='https://cloud.example.invalid/user?sig=secret'
 const j={...recipe(),mode:'workflow',apiKey:'secret',error:'stack secret',file:'secret',
  refs:[{tag:'@image1',kind:'image',name:'hero.jpg',cloudUrl,inputSize:281,file:Buffer.from('secret')}],
  params:{input:{steps:[{arguments:{prompt:'My prompt',api_key:'secret',seed:9,authorization:'secret'}}]},
   mediaReferences:[{kind:'image',url:cloudUrl}],token:'secret',nested:{authorization:'secret',link:cloudUrl},
   extras:JSON.parse('{"__proto__":{"bad":"secret"}}')},
  shots:['See '+cloudUrl],artifacts:[{url:cloudUrl}],seeds:[999],phase:'Generating',percent:52}
 const safe=sanitizeJob(j)
 assert.equal(JSON.stringify(safe),JSON.stringify(sanitizeJob(safe)))
 assert.ok(!JSON.stringify(safe).includes('secret'))
 assert.equal(safe.refs[0].cloudUrl,safe.params.mediaReferences[0].url)
 assert.match(safe.refs[0].cloudUrl,/^https:\/\/takechain\.invalid\//)
 assert.deepEqual(safe.params.input.steps[0].arguments,{seed:9,prompt:'My prompt'})
 assert.deepEqual(safe.seeds,[999])
 assert.equal(safe.percent,52)
 assert.equal(safe.refs[0].inputSize,281)
 assert.equal(sanitizeHistory({id:'../path'}),null)
 assert.throws(()=>sanitizeJob({...j,uid:'../path'}))
})

test('Docker outputs, saved backups, inputs, storyboard and completed shots are readable by slot only',t=>{
 const {dir,jobs,sync}=setup(t)
 const j={...recipe(),shots:['a','b'],state:'Done',completed:2,mode:'sequence',media:'video',ext:'mp4',
  refs:[{kind:'image',name:'ref.jpg'}],board:[{clip:1,caption:'End',frameIndex:12,name:'frame.jpg'}],output:'Takechain-1-abcdef.mp4'}
 const bytes=Buffer.alloc(550000,5)
 fs.mkdirSync(dir+'/'+j.uid)
 fs.writeFileSync(dir+'/gallery/'+j.output,bytes)
 for(const slot of ['asset0','asset1','0.mp4','1.mp4'])fs.writeFileSync(dir+'/'+j.uid+'/'+slot,slot)
 const name='Takechain-archive-'+'a'.repeat(64)+'.jpg'
 fs.writeFileSync(dir+'/gallery/'+name,'photo')
 jobs.push(j,...dockerArchive({status:()=>({items:[{file:name,time:22,size:5,media:'image',projectId:'external'}]})}))
 const {items,more}=sync('index')
 assert.equal(more,false)
 assert.equal(items.length,2)
 assert.equal(items[0].owner,'docker')
 assert.equal(items[0].job.output,undefined)
 assert.deepEqual(items[0].available,['output','ref0','board0','shot0','shot1'])
 assert.equal(items[1].job.archiveCopy,true)
 assert.deepEqual(items[1].job.projectIds,['external'])
 const get=(slot,offset=0,job=j.uid)=>Buffer.from(sync('read',{owner:'docker',uid:job,slot,offset}).data,'base64')
 assert.equal(get('output',0,items[1].uid).toString(),'photo')
 assert.deepEqual(Buffer.concat([get('output'),get('output',384*1024)]),bytes)
 assert.equal(get('ref0').toString(),'asset0')
 assert.equal(get('board0').toString(),'asset1')
 assert.equal(get('shot1').toString(),'1.mp4')
 assert.throws(()=>get('../queue.json'),{workspaceStatus:410})
 assert.throws(()=>get('output',-1),{workspaceStatus:400})
 assert.throws(()=>get('output',0,'../'),{workspaceStatus:400})
 fs.unlinkSync(dir+'/gallery/'+j.output)
 fs.symlinkSync(dir+'/'+j.uid+'/asset0',dir+'/gallery/'+j.output)
 assert.throws(()=>get('output'),{workspaceStatus:410})
 assert.ok(!sync('index').items[0].available.includes('output'))
 j.output='../queue.json'
 assert.throws(()=>get('output'),{workspaceStatus:410})
 jobs.length=0
 assert.deepEqual(sync('index').items,[])
})

test('phone jobs are read-only replicas with per-device ownership, resumable uploads, restart and deletion',t=>{
 const {dir,jobs,create,sync}=setup(t)
 const owner=uid(),ownerKey=secret(),job=recipe(),other=secret()
 const bytes=Buffer.alloc(500000,4)
 const file={slot:'output',size:bytes.length,type:'image/png'}
 const item={owner,uid:job.uid,job,files:[],updated:10}
 const put=(changes={},key=ownerKey)=>sync('put',{item:{...item,...changes},ownerKey:key})
 put()
 assert.deepEqual(jobs,[])
 assert.equal(sync('index').items[0].job.state,'Waiting')
 assert.throws(()=>put({owner:'docker'}),{workspaceStatus:400})
 assert.throws(()=>put({updated:20},other),{workspaceStatus:403})
 assert.throws(()=>put({updated:8}),{workspaceStatus:409})
 for(const f of [{slot:'../'}, {slot:'board0'}, {type:'text/html'}, {size:4*1024**3+1}])
  assert.throws(()=>put({files:[{...file,...f}]}),{workspaceStatus:400})
 assert.throws(()=>put({files:[file,file]}),{workspaceStatus:400})
 const complete={job:{...job,state:'Done',ext:'png',completed:1,finished:12},files:[file],updated:12}
 put(complete)
 const key={owner,uid:item.uid,slot:'output'}
 const block={...key,offset:0,data:bytes.subarray(0,384*1024).toString('base64'),size:bytes.length,ownerKey}
 const upload=(change={})=>sync('upload',{...block,...change})
 assert.throws(()=>upload({ownerKey:other}),{workspaceStatus:403})
 assert.throws(()=>upload({slot:'../queue.json'}),{workspaceStatus:400})
 assert.throws(()=>upload({data:'bad!'}),{workspaceStatus:400})
 assert.throws(()=>upload({data:'a'.repeat(530000)}),{workspaceStatus:400})
 assert.throws(()=>upload({offset:0.5}),{workspaceStatus:400})
 assert.deepEqual(upload(),{offset:384*1024})
 const restarted=create()
 assert.deepEqual(restarted.sync('/library/workspace-upload',block),{offset:384*1024})
 assert.deepEqual(sync('index').items[0].available,[])
 assert.throws(()=>sync('read',key),{workspaceStatus:410})
 assert.throws(()=>upload({data:'QUJD'}),{workspaceStatus:409})
 const tail={offset:384*1024,data:bytes.subarray(384*1024).toString('base64')}
 assert.deepEqual(upload(tail),{offset:bytes.length})
 assert.deepEqual(upload(),{offset:bytes.length})
 assert.deepEqual(upload(tail),{offset:bytes.length})
 const list=sync('index').items
 assert.deepEqual(list[0].available,['output'])
 assert.deepEqual(Buffer.from(sync('read',{...key,offset:384*1024}).data,'base64'),bytes.subarray(384*1024))
 assert.ok(!JSON.stringify(list).includes(ownerKey))
 assert.ok(!fs.readFileSync(dir+'/library/workspace/'+owner+'/owner.json','utf8').includes(ownerKey))
 assert.deepEqual(jobs,[])
 assert.ok(!fs.existsSync(dir+'/queue.json'))
 assert.throws(()=>put({deleted:true,updated:13},other),{workspaceStatus:403})
 put({deleted:true,updated:13})
 assert.deepEqual(sync('index').items,[])
 assert.throws(()=>upload(),{workspaceStatus:410})
 assert.throws(()=>put({...complete,updated:14}),{workspaceStatus:409})
 assert.throws(()=>sync('read',key),{workspaceStatus:410})
})

test('wallet-scoped history preserves all known render IDs while rejecting raw provider data',t=>{
 const {sync,create}=setup(t)
 const a='a'.repeat(64),b='b'.repeat(64)
 const rows=Array.from({length:100},(_,i)=>({id:'proj-'+i,finishedAt:10,mediaType:'image',renderIds:['render-'+i],apiKey:'secret',prompt:'secret'}))
 sync('history',{scope:a,rows})
 const result=sync('history',{scope:a,rows:[{id:'proj-1',finishedAt:20,renderIds:['render-b']},{id:'proj-100'}]})
 assert.equal(result.next,100)
 assert.equal(result.more,true)
 assert.deepEqual(result.rows[1].renderIds,['render-1','render-b'])
 assert.equal(result.rows[1].mediaType,'image')
 assert.ok(!JSON.stringify(result).includes('secret'))
 assert.deepEqual(sync('history',{scope:b}).rows,[])
 assert.equal(create().sync('/library/workspace-history',{scope:a,offset:result.next}).rows[0].id,'proj-100')
 assert.throws(()=>sync('history',{scope:'../'}),{workspaceStatus:400})
 assert.throws(()=>sync('history',{scope:a,rows:[{id:'bad/path'}]}),{workspaceStatus:400})
})

test('typed index pages respect the Android bridge limit',t=>{
 const {jobs,sync}=setup(t)
 for(let i=0;i<44;i++)jobs.push({...recipe(),shots:['x'.repeat(30000)]})
 let offset=0
 do{
  const page=sync('index',{offset})
  assert.ok(Buffer.byteLength(JSON.stringify(page))<600*1024)
  offset+=page.items.length
  if(!page.more)break
 }while(true)
 assert.equal(offset,jobs.length)
})

test('workspace requires an active paired credential on the native API and remains unavailable after rotation',async t=>{
 const {dir,workspace,jobs}=setup(t)
 jobs.push(recipe())
 const hub=createSyncHub({dir,workspace,port:0})
 const server=http.createServer((req,res)=>req.url==='/library/config'?hub.handle(req,res):hub.localPhone(req,res))
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 t.after(async()=>{server.close();await hub.close()})
 const post=(name,body={},key='')=>fetch('http://127.0.0.1:'+server.address().port+'/library/'+name,
  {method:'POST',headers:{authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify(body)})
 assert.equal((await post('workspace-index')).status,401)
 const {hub:id}=await (await post('config',{action:'enable'})).json()
 const {device}=await (await post('pair',{},hub.invite('lan').split('.')[1])).json()
 const data=await (await post('workspace-index',{},device)).json()
 assert.equal(data.hub,id)
 assert.equal(data.items[0].uid,jobs[0].uid)
 assert.equal((await post('workspace-index',{hub:uid()},device)).status,409)
 assert.equal((await post('workspace-put',{item:{}},device)).status,400)
 assert.equal((await post('workspace-put',{payload:'x'.repeat(600*1024)},device)).status,413)
 assert.equal((await post('config',{action:'rotate'})).status,200)
 assert.equal((await post('workspace-index',{},device)).status,401)
})

test('verified phone handoff persists exactly-once receipts and prevents delayed or revoked delivery',async t=>{
 const {dir,jobs}=setup(t)
 let resume,started,submissions=0,checks=0
 const key='TEST-HANDOFF-CREDENTIAL'
 const adopt=async(entries,apiKey,authorize)=>{
  checks++
  assert.equal(apiKey,key)
  assert.equal(entries.length,1)
  const [{owner,uid:jobId,job,path}]=entries
  assert.equal(fs.readFileSync(path('ref0'),'utf8'),'abc')
  await new Promise(done=>{resume=done;started()})
  authorize()
  submissions++
  jobs.push({...job,handoffOwner:owner})
  return {accepted:true,uids:[jobId]}
 }
 const build=()=>createWorkspace({dir,jobs:()=>jobs,adopt})
 let hub=createSyncHub({dir,workspace:build(),port:0})
 const server=http.createServer((req,res)=>{
  if(req.url.startsWith('/lan/')){req.url=req.url.slice(4);return hub.localPhone(req,res)}
  if(req.url.startsWith('/tunnel/')){req.url=req.url.slice(7);return hub.tunnel(req,res)}
  return hub.handle(req,res)
 })
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok))
 t.after(async()=>{server.close();await hub.close()})
 const post=(path,body,credential='',lane='')=>fetch('http://127.0.0.1:'+server.address().port+lane+'/library/'+path,
  {method:'POST',headers:{authorization:'Bearer '+credential,'Content-Type':'application/json'},body:JSON.stringify(body)})
 const admin=action=>post('config',{action})
 const {code}=await (await admin('enable')).json()
 const {device}=await (await post('pair',{},hub.invite('lan').split('.')[1],'/lan')).json()
 const call=(op,body)=>post('workspace-'+op,body,device,'/lan')
 const owner=uid(),ownerKey=secret()
 const add=async(job,upload=true)=>{
  const item={job,owner,uid:job.uid,updated:12,files:[{slot:'ref0',size:3,type:'image/png'}]}
  const input={owner,ownerKey,uid:job.uid,slot:'ref0',size:3,offset:0,data:'YWJj'}
  assert.equal((await call('put',{item,ownerKey})).status,200)
  if(upload)assert.equal((await call('upload',input)).status,200)
  return {owner,ownerKey,uids:[job.uid],requestId:uid(),apiKey:key}
 }
 const pending=()=>({...recipe(),refs:[{tag:'@image1',kind:'image',name:'a.png'}]})
 const fresh=await add(pending())
 const inspect=({apiKey,...input})=>call('check',input).then(r=>r.json())
 assert.equal((await post('workspace-run',fresh)).status,403)
 const legacy=await post('workspace-run',fresh,code.split('.')[1],'/tunnel')
 assert.equal(legacy.status,403)
 assert.match((await legacy.json()).error,/one-code link/)
 assert.equal((await call('run',{...fresh,ownerKey:secret()})).status,403)
 assert.equal((await call('run',{...fresh,requestId:'bad'})).status,400)
 assert.equal((await call('run',{...fresh,uids:[...fresh.uids,...fresh.uids]})).status,400)
 const missing=await add(pending(),false)
 assert.equal((await call('run',missing)).status,409)
 for(const patch of [{mode:'workflow'},{paid:true},{state:'Paused'},{archiveCopy:true},{projectId:'prior'},{pendingSubmission:true},{completed:1}]){
  const blocked=await add({...pending(),...patch})
  assert.equal((await call('run',blocked)).status,422)
 }
 assert.equal(checks,0)
 const refused=await inspect(fresh)
 assert.deepEqual(refused.pending,[])
 assert.equal(refused.accepted,false)
 assert.equal((await call('run',fresh)).status,409)
 const attempt={...fresh,requestId:uid()}
 const flight=new Promise(done=>{started=done})
 const result=call('run',attempt)
 await flight
 assert.equal(checks,1)
 assert.deepEqual((await inspect(attempt)).pending,attempt.uids)
 assert.equal((await call('run',attempt)).status,409)
 const bump={item:{owner,uid:fresh.uids[0],updated:20,deleted:true},ownerKey}
 assert.equal((await call('put',bump)).status,409)
 resume()
 const accepted=await result
 assert.equal(accepted.status,200)
 assert.equal((await accepted.json()).accepted,true)
 assert.equal((await inspect(attempt)).accepted,true)
 const visible=(await (await call('index',{})).json()).items.filter(i=>i.uid===fresh.uids[0])
 assert.equal(visible.length,1)
 assert.equal(visible[0].owner,'docker')
 assert.equal(submissions,1)
 // Docker removes its own queue entry. The receipt must still block retries.
 jobs.length=0
 await hub.close()
 hub=createSyncHub({dir,workspace:build(),port:0})
 await admin('status')
 assert.equal((await inspect(attempt)).accepted,true)
 assert.equal((await (await call('run',attempt)).json()).accepted,true)
 assert.equal((await call('put',bump)).status,409)
 assert.equal(checks,1)
 const other=await add(pending())
 assert.equal((await call('run',{...other,requestId:attempt.requestId})).status,409)
 const late=new Promise(done=>{started=done})
 const stopped=call('run',other)
 await late
 await admin('rotate')
 resume()
 assert.equal((await stopped).status,401)
 assert.equal(submissions,1)
 const home=dir+'/library/workspace/'+owner
 for(const filename of fs.readdirSync(home).filter(f=>f.endsWith('.json'))){
  const content=fs.readFileSync(home+'/'+filename,'utf8')
  for(const value of [ownerKey,device,key])assert.ok(!content.includes(value))
 }
})
