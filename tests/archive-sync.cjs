// No network or credentials. Exercise the actual scheduler and streaming paths.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {Readable} = require('node:stream')
const {setTimeout:sleep} = require('node:timers/promises')
const {createArchive,publicIP} = require('../archive.cjs')

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFgAI/CTq7XQAAAABJRU5ErkJggg==','base64')
const mp4 = Buffer.from('000000206674797069736f6d0000020069736f6d69736f32617663316d703431','hex')
const url = file => 'https://cdn.example/'+file+'?signature=do-not-persist'
function setup(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'tc-backup-'))
  fs.mkdirSync(dir+'/gallery')
  t.after(()=>fs.rmSync(dir,{force:true,recursive:true}))
  return dir
}
function response(bytes, mime='image/png', statusCode=200, headers={}) {
  const readable=Readable.from([bytes.subarray(0,3),bytes.subarray(3)])
  return Object.assign(readable,{headers:{'content-type':mime,...headers},statusCode})
}
async function waitFor(predicate) {
  for(let n=0;n<500;n++) {
    if (predicate()) return
    await sleep(5)
  }
  throw Error('Backup did not settle')
}
const finish = service => waitFor(()=>!service.status().running)
const account={walletAddress:'0x'+'a'.repeat(40)}
const empty = p => p==='/v1/account/me'?account:p.startsWith('/v1/jobs/')?{jobs:[]}:{workflows:[]}

test('media history stays inside seven days and retries only rejected windows once',async t=>{
  const day=86400000, now=1780000000000
  t.mock.method(Date,'now',()=>now)
  for(const codes of [[],[400],[422],[400,422],[401],[403],[429],[503]]){
    const requests=[]
    const read=async p=>{
      if(!p.startsWith('/v1/jobs/list?'))return empty(p)
      const q=new URLSearchParams(p.split('?')[1])
      requests.push(Object.fromEntries(q))
      const status=codes[requests.length-1]
      if(status)throw Object.assign(Error('Request rejected'),{status})
      return {jobs:[{id:'off-app',status:'jobCompleted',parentRequest:{id:'external',appSource:'sogni-web'}}]}
    }
    const backup=createArchive({dir:setup(t),read:async p=>p==='/v2/projects/external'
      ?{project:{id:'external',model:{type:'image'},completedWorkerJobs:[
        {id:'off-app',status:'jobCompleted',resultUrl:url('saved')}
      ]}}:read(p), request:async()=>response(png)})
    backup.action('sync','demo')
    await finish(backup)
    const trial=[400,422].includes(codes[0])
    const expected=[now-7*day+60000,...(trial?[now-6*day]:[])]
    assert.deepEqual(requests,expected.map(since=>({role:'artist',address:account.walletAddress,
      state:'completed',mediaOnly:'true',since:String(since),limit:'100'})),String(codes))
    const success=codes.length<expected.length
    assert.equal(backup.status().saved,success?1:0)
    assert.equal(backup.status().failed,success?0:1)
  }
})

test('multiple renders, two workflow pages, withheld media and local content dedup survive restart',async t=>{
  const dir=setup(t), calls=[], downloads=[]
  const local=Buffer.concat([png,Buffer.from('old')])
  const newLocal=Buffer.concat([png,Buffer.from('new')])
  fs.writeFileSync(dir+'/gallery/Takechain-old.png',local)
  const listed=[{id:'first',status:'jobCompleted',parentRequest:{id:'project',model:{id:'z_image_turbo_bf16'}}}]
  const read=async p=>{
    calls.push(p)
    if (p==='/v1/account/me') return account
    if (p.startsWith('/v1/jobs/list?')) return {jobs:listed}
    if (p==='/v2/projects/project')return {project:{
      id:'project',model:{type:'image'},completedWorkerJobs:[
        {id:'first',status:'jobCompleted',endTime:1730000000000},
        {imgID:'other',status:'jobCompleted',outputFormat:'mp4'},
        {id:'blocked',triggeredNSFWFilter:true,status:'jobCompleted',resultUrl:url('blocked')},
        {id:'failed',status:'jobError',resultUrl:url('failed')},
        {id:'existing',status:'jobCompleted',resultUrl:url('old')},
        {id:'new',status:'jobCompleted',resultUrl:url('new')}
      ]}}
    if (p.startsWith('/v1/image/downloadUrl?'))return {downloadUrl:url('first')}
    if (p.startsWith('/v1/media/downloadUrl?'))return {downloadUrl:url('other')}
    if (p.endsWith('offset=0'))return {workflows:[{workflowId:'wf1',status:'completed'}],next:30}
    if (p.endsWith('offset=30'))return {workflows:[{workflowId:'wf2',status:'partial_failure'}]}
    if (p.endsWith('/wf1'))return {workflow:{workflowId:'wf1',artifacts:[
      {id:'duplicate',url:url('same'),mediaType:'image'},
      {id:'withheld',sensitiveContentWithheld:true,url:url('blocked')},
      {id:'audio',mediaType:'audio',url:url('music')}
    ]}}
    if (p.endsWith('/wf2'))return {workflow:{workflowId:'wf2',createTime:1780000000,artifacts:[
      {id:'image',url:url('third'),mediaType:'image'},
      {id:'withheld',urlUnavailable:'sensitiveContent',url:url('blocked')}
    ]}}
    throw Error('Unexpected path')
  }
  const request=async u=>{
    downloads.push(u.pathname)
    if(u.pathname==='/other')return response(mp4,'video/mp4')
    if(u.pathname==='/third')return response(Buffer.concat([png,Buffer.from('3')]))
    if(u.pathname==='/old')return response(local)
    if(u.pathname==='/new')return response(newLocal)
    return response(png)
  }
  let service=createArchive({dir,read,request})
  const key='private-developer-key'
  assert.throws(()=>service.action('enable'))
  const first=service.action('enable',key)
  assert.ok(first.running&&first.enabled)
  fs.writeFileSync(dir+'/temp',newLocal)
  await service.exportLocal(dir+'/temp','Takechain-fresh.png')
  await finish(service)
  const result=service.status()
  assert.equal(result.failed,0)
  assert.equal(result.saved,3)
  assert.equal(result.added,3)
  assert.ok(result.lastSync>0)
  assert.equal(result.items.length,3)
  assert.equal(result.items.find(x=>x.workflowId==='wf2').time,1780000000000)
  assert.equal(result.items.find(x=>x.media==='video').projectId,'project')
  assert.ok(calls.some(p=>p.includes('media/downloadUrl?jobId=project&id=other')))
  assert.ok(calls.some(p=>p.includes('image/downloadUrl?jobId=project&imageId=first')))
  assert.equal(fs.readdirSync(dir+'/gallery').length,5)
  assert.deepEqual(downloads,['/first','/other','/old','/new','/same','/third'])
  assert.doesNotMatch(fs.readFileSync(dir+'/archive.json','utf8')+JSON.stringify(result),/private-developer-key|do-not-persist|https:/)
  const old=service
  service=createArchive({dir,read,request})
  assert.ok(service.status().needsResume)
  assert.throws(()=>service.action('resume','other'),{status:409})
  assert.throws(()=>service.action('sync','other'),{status:409})
  service.action('resume',key)
  service.action('resume',key)
  await finish(service)
  assert.equal(service.status().added,0)
  assert.equal(service.status().saved,3)
  assert.equal(downloads.length,6)
  assert.equal(calls.filter(p=>p==='/v1/account/me').length,2)
  assert.equal(calls.filter(p=>p.endsWith('/wf2')).length,1)
  fs.writeFileSync(dir+'/same',mp4)
  const adopted=await service.exportLocal(dir+'/same','Takechain-completed.mp4')
  assert.equal(adopted,result.items.find(x=>x.media==='video').file)
  assert.equal(service.status().items.length,2)
  assert.equal(fs.readdirSync(dir+'/gallery').length,5)
  old.action('disable')
  service.action('disable')
  assert.equal(createArchive({dir}).status().enabled,false)
})

test('private redirects, malformed and truncated files rejected. Retry uses fresh URLs',async t=>{
  for(const ip of ['0.0.0.0','127.0.0.1','10.0.0.1','100.72.1.2','169.254.169.254','172.19.1.1','192.168.12.3',
    '192.0.2.12','203.0.113.3','224.0.0.1','::1','::ffff:127.0.0.1','fc00::42','fe80::2','2001:db8::a'])assert.equal(publicIP(ip),false,ip)
  for(const ip of ['8.8.8.8','2606:4700:4700::1111'])assert.equal(publicIP(ip),true)
  const dir=setup(t)
  let round=0, downloads=[]
  const read=async p=>{
    if(p.endsWith('offset=0'))return {workflows:[{workflowId:'workflow',status:'completed'}]}
    if(p.endsWith('/workflow')){
      round++
      return {workflow:{workflowId:'workflow',artifacts:[
        {id:'a',url:url('redirect')},{id:'b',url:url('retry'+round)},
        {id:'c',url:url('mismatch')},{id:'d',url:url('short')},
        {id:'e',url:'http://public.example/test'},{id:'f',url:'https://user:pw@remote.example/private'},
        {id:'g',url:'https://localhost/secret'},{id:'h',url:'https://192.168.0.10/private'},
        {id:'i',url:url('bogus')},{id:'j',url:url('loop')}
      ]}}
    }
    return empty(p)
  }
  const request=async u=>{
    downloads.push(u.pathname)
    if(u.pathname==='/redirect')return response(png,'image/png',302,{location:'https://127.0.0.1/p'})
    if(u.pathname==='/loop')return response(png,'image/png',307,{location:url('loop')})
    if(u.pathname==='/retry1')return response(png,'image/png',403)
    if(u.pathname==='/retry2')return response(png,'image/png',302,{location:'/fresh'})
    if(u.pathname==='/fresh')return response(png)
    if(u.pathname==='/short')return response(png,'image/png',200,{'content-length':String(png.length+1)})
    if(u.pathname==='/mismatch')return response(png,'video/mp4')
    if(u.pathname==='/bogus')return response(Buffer.from('<html>error message</html>'))
    return response(png)
  }
  const a=createArchive({dir,read,request})
  a.action('sync','demo')
  await finish(a)
  assert.equal(a.status().failed,10)
  assert.ok(!a.status().enabled)
  assert.deepEqual(fs.readdirSync(dir+'/gallery'),[])
  assert.ok(!downloads.some(p=>['/test','/private','/p','/secret'].includes(p)))
  assert.equal(downloads.filter(x=>x==='/loop').length,4)
  a.action('sync','demo')
  await finish(a)
  assert.equal(a.status().added,1)
  assert.equal(a.status().failed,9)
  assert.equal(fs.readdirSync(dir+'/gallery').length,1)
  assert.ok(downloads.includes('/fresh'))
})

test('disable, rapid key swaps and timer scans never overlap',async t=>{
  const dir=setup(t)
  let active=0, max=0, calls=[]
  const read=async (p,key,signal)=>{
    if(p==='/v1/account/me'){
      active++;max=Math.max(active,max)
      calls.push(key)
      await sleep(20)
      active--
      signal.throwIfAborted()
    }
    return empty(p)
  }
  const a=createArchive({dir,read,interval:25})
  a.action('enable','first')
  await waitFor(()=>active)
  a.action('sync','first')
  a.action('enable','second')
  a.action('disable')
  a.action('enable','third')
  await waitFor(()=>calls.length>=3)
  a.action('disable')
  await finish(a)
  const count=calls.length
  await sleep(80)
  assert.equal(calls.length,count)
  assert.deepEqual(calls.slice(0,3),['first','third','third'])
  assert.equal(max,1)
  assert.equal(a.status().enabled,false)
  assert.ok(!fs.readFileSync(dir+'/archive.json','utf8').includes('verifier'))
})

test('manual pass dedupes a simultaneous export, renews stale links and remembers user deletions',async t=>{
  const dir=setup(t)
  const requests=[],hits=[]
  let unlock
  const wait=new Promise(resolve=>{unlock=resolve})
  const read=async p=>{
    requests.push(p)
    if (p.startsWith('/v1/jobs/list?')) {
      await wait
      return {jobs:[{id:'one',status:'jobCompleted',parentRequest:{id:'project'}}]}
    }
    if (p==='/v2/projects/project')return {project:{
      id:'project',completedWorkerJobs:[
        {id:'one',status:'jobCompleted',outputFormat:'png',resultUrl:url('expired')},
        {id:'two',status:'jobCompleted',resultUrl:url('local')},
        {id:'three',status:'jobCompleted'}
      ]}}
    if (p.startsWith('/v1/image/downloadUrl?'))return {downloadUrl:url('renewed')}
    return empty(p)
  }
  const request=async u=>{
    hits.push(u.pathname)
    if (u.pathname==='/expired')return response(png,'application/xml',403)
    if (u.pathname==='/renewed')return response(png,'binary/octet-stream')
    return response(mp4,'application/octet-stream')
  }
  const a=createArchive({dir,read,request})
  a.action('sync','demo')
  await waitFor(()=>requests.some(p=>p.startsWith('/v1/jobs/list?')))
  fs.writeFileSync(dir+'/output',mp4)
  assert.equal(await a.exportLocal(dir+'/output','Takechain-local.mp4'),'Takechain-local.mp4')
  unlock()
  await finish(a)
  assert.deepEqual(hits,['/expired','/renewed','/local'])
  assert.equal(a.status().items.length,1)
  assert.equal(a.status().items[0].size,png.length)
  assert.equal(a.status().failed,0)
  assert.equal(requests.filter(p=>p.includes('downloadUrl')).length,1)
  fs.rmSync(dir+'/gallery/'+a.status().items[0].file)
  const b=createArchive({dir,read,request})
  assert.equal(b.status().items.length,0)
  b.action('sync','demo')
  await finish(b)
  assert.equal(b.status().saved,1)
  assert.equal(b.status().added,0)
  assert.equal(hits.length,3)
  assert.deepEqual(fs.readdirSync(dir+'/gallery'),['Takechain-local.mp4'])
})

test('video type on parent, nested signed URLs and missing metadata are rechecked without duplicate saves',async t=>{
  const dir=setup(t),hits=[],signed=[]
  let hasType=false
  const read=async p=>{
    if(p.startsWith('/v1/jobs/list?'))return {jobs:[
      {img_id:'a',parent_request:{id:'outside',media_type:'video'}},
      {imgID:'b',parentRequest:{id:'nested'},result:{video_url:url('nested-video')}},
      {imgID:'c',parentRequest:{id:'later',...(hasType?{mediaType:'video'}:{})}}
    ]}
    if(p.startsWith('/v2/projects/'))return {project:{id:p.split('/').pop()}}
    if(p.startsWith('/v1/media/downloadUrl?')){
      const query=new URLSearchParams(p.split('?')[1])
      signed.push(query.get('id'))
      return {downloadUrl:url(query.get('id'))}
    }
    return empty(p)
  }
  const request=async u=>{
    hits.push(u.pathname)
    return response(Buffer.concat([mp4,Buffer.from(u.pathname)]),'video/mp4')
  }
  const service=createArchive({dir,read,request})
  for(const count of [2,3,3]){
    service.action('sync','demo')
    await finish(service)
    assert.equal(service.status().saved,count)
    assert.equal(service.status().failed,0)
    hasType=true
  }
  assert.deepEqual(signed,['a','c'])
  assert.deepEqual(hits,['/a','/nested-video','/c'])
  assert.equal(fs.readdirSync(dir+'/gallery').length,3)
})
