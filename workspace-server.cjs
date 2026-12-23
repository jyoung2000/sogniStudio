// Read-only replicas live outside queue.json. Only the originating installation
// can publish job progress. Explicit, one-time handoff is the sole way a
// waiting recipe can enter the separately managed Docker render queue.
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const {uuid,sanitizeJob,sanitizeHistory}=require('./workspace-codec.cjs')
const chunk=384*1024,maxFile=4*1024**3,pageBytes=560*1024
const types={
 mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime',m4v:'video/mp4',
 jpeg:'image/jpeg',jpg:'image/jpeg',webp:'image/webp',png:'image/png',gif:'image/gif',avif:'image/avif',
 mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',flac:'audio/flac',aac:'audio/aac',ogg:'audio/ogg',
 opus:'audio/opus',amr:'audio/amr',glb:'model/gltf-binary',txt:'text/plain',json:'application/json',bin:'application/octet-stream'
}
const allowed=new Set([...Object.values(types),'audio/webm','audio/x-wav','audio/wave','audio/x-m4a'])
const routes=new Set(['index','put','read','upload','history','run','check'].map(name=>'/library/workspace-'+name))
const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false})
const size=value=>Buffer.byteLength(JSON.stringify(value))
const validSize=n=>Number.isSafeInteger(n)&&n>0&&n<=maxFile
const position=n=>Number.isSafeInteger(n)&&n>=0
const hash=key=>crypto.createHash('sha256').update(key).digest('hex')
function check(value,status=400){
 if(!value)throw Object.assign(Error('Invalid workspace request.'),{workspaceStatus:status})
}
function folder(parent,name,create=false){
 const target=path.join(parent,name)
 if(create&&!stat(target))fs.mkdirSync(target,{mode:0o700})
 const info=stat(target)
 if(info)check(info.isDirectory())
 return target
}
function readJSON(file,fallback){
 const info=stat(file)
 if(!info)return fallback
 check(info.isFile())
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
 try{return JSON.parse(fs.readFileSync(fd,'utf8'))}finally{fs.closeSync(fd)}
}
function publish(file,data){
 const tmp=file+'.'+crypto.randomUUID()+'.tmp'
 try{
  fs.writeFileSync(tmp,JSON.stringify(data),{flag:'wx',mode:0o600,flush:true})
  fs.renameSync(tmp,file)
 }finally{fs.rmSync(tmp,{force:true})}
}
function bytes(file,start,length){
 const fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
 try{
  const part=Buffer.alloc(length)
  check(fs.readSync(fd,part,0,length,start)===length,409)
  return part
 }finally{fs.closeSync(fd)}
}
function page(list,offset,field){
 check(position(offset))
 const rows=[]
 let total=0
 for(let i=offset;i<list.length&&rows.length<100;i++){
  const record=list[i]()
  total+=size(record)+1
  if(total>pageBytes)break
  rows.push(record)
 }
 check(rows.length||offset>=list.length,413)
 const next=offset+rows.length
 return {[field]:rows,more:next<list.length,next}
}
function slotAllowed(job,slot){
 if(slot==='output')return true
 const match=typeof slot==='string'&&/^(ref|board|shot)(0|[1-9]\d{0,2})$/.exec(slot)
 return !!match&&Number(match[2])<job[match[1]==='board'?'board':match[1]+'s'].length
}
function normalize(input){
 check(input&&uuid(input.owner)&&uuid(input.uid)&&position(input.updated))
 const {owner,uid,updated}=input
 if(input.deleted===true)return {owner,uid,updated,deleted:true}
 let job
 try{job=sanitizeJob(input.job)}catch{check(false)}
 check(job.uid===uid&&Array.isArray(input.files)&&input.files.length<=512)
 const names=new Set()
 const files=input.files.map(file=>{
  check(file&&slotAllowed(job,file.slot)&&!names.has(file.slot)&&validSize(file.size)&&allowed.has(file.type))
  names.add(file.slot)
  return {slot:file.slot,size:file.size,type:file.type}
 })
 const item={owner,uid,job,files,updated}
 check(size(item)<=512*1024,413)
 return item
}

function createWorkspace({dir,jobs,locationOf,adopt}){
 const base=path.resolve(dir)
 // Do not block Studio startup on a damaged sync volume.
 const root=()=>folder(folder(base,'library',true),'workspace',true)
 function device(owner,ownerKey,register=false){
  check(uuid(owner)&&typeof ownerKey==='string'&&/^[\w-]{43}$/.test(ownerKey)&&
   Buffer.from(ownerKey,'base64url').toString('base64url')===ownerKey,403)
  const home=folder(root(),owner,register),file=path.join(home,'owner.json')
  const digest=hash(ownerKey)
  const prior=readJSON(file,null)
  if(!prior&&register)publish(file,digest)
  else check(prior===digest,403)
  return home
 }
 const manifest=(home,uid)=>path.join(home,uid+'.json')
 const retired=(home,uid)=>path.join(home,uid+'.deleted')
 const record=(home,uid)=>readJSON(retired(home,uid),null)||readJSON(manifest(home,uid),null)
 const journal=home=>path.join(home,'handoffs.json')
 const saved=home=>readJSON(journal(home),{accepted:[],pending:[],closed:[]})
 const inFlight=new Set()
 function assertMutable(home,uid){
  const log=saved(home)
  check(!log.accepted.includes(uid)&&!log.pending.some(p=>p.uids.includes(uid)),409)
 }
 function put({item:input,ownerKey}){
  const item=normalize(input)
  const home=device(item.owner,ownerKey,true),file=manifest(home,item.uid)
  assertMutable(home,item.uid)
  const prior=record(home,item.uid)
  if(prior){
   check(item.updated>=prior.updated&&(!prior.deleted||item.deleted),409)
   if(!item.deleted){
    const old=new Map(prior.files.map(f=>[f.slot,f]))
    for(const f of item.files){
     const first=old.get(f.slot)
     check(!first||first.type===f.type&&first.size===f.size,409)
    }
   }
  }
  const storage=folder(home,item.uid)
  if(item.deleted){
   // Keep a small durable tombstone in a separate namespace. The index can
   // enumerate live job names without parsing every recipe on every page.
   publish(retired(home,item.uid),item)
   fs.rmSync(file,{force:true})
   fs.rmSync(storage,{recursive:true,force:true})
   return {ok:true}
  }
  publish(file,item)
  if(prior){
   const keep=new Set(item.files.map(f=>f.slot))
   for(const f of prior.files)if(!keep.has(f.slot)&&slotAllowed(prior.job,f.slot)){
    fs.rmSync(path.join(storage,f.slot),{force:true})
    fs.rmSync(path.join(storage,f.slot+'.part'),{force:true})
   }
  }
  return {ok:true}
 }
 function upload({owner,uid,slot,size,offset,data,ownerKey}){
  check(uuid(uid)&&position(offset)&&validSize(size)&&typeof data==='string'&&data.length>0&&data.length<=chunk*4/3)
  const block=Buffer.from(data,'base64')
  check(block.toString('base64')===data&&offset+block.length<=size)
  const home=device(owner,ownerKey),item=record(home,uid)
  check(item&&!item.deleted,410)
  assertMutable(home,uid)
  check(slotAllowed(item.job,slot)&&item.files.some(f=>f.slot===slot&&f.size===size))
  const target=path.join(folder(home,uid,true),slot),part=target+'.part'
  const final=stat(target)
  if(final){
   check(final.isFile()&&final.size===size&&bytes(target,offset,block.length).equals(block),409)
   return {offset:size}
  }
  const partial=stat(part)
  check(!partial||partial.isFile()&&partial.nlink===1&&partial.size<=size)
  let next=partial?.size||0
  if(offset>next)return {offset:next}
  const overlap=Math.min(next-offset,block.length)
  if(overlap)check(bytes(part,offset,overlap).equals(block.subarray(0,overlap)),409)
  if(overlap<block.length){
   const flags=fs.constants.O_WRONLY|fs.constants.O_APPEND|fs.constants.O_NOFOLLOW
   fs.writeFileSync(part,block.subarray(overlap),{mode:0o600,flag:partial?flags:flags|fs.constants.O_CREAT|fs.constants.O_EXCL})
   next=offset+block.length
  }
  // Only a fully written file can be read. Retrying chunk zero after a lost
  // response returns the current offset, including after a worker restart.
  if(next===size)fs.renameSync(part,target)
  return {offset:next}
 }
 function localFiles(source,job,only){
  const found=new Map()
  function add(slot,home,name,mime){
   if(only&&slot!==only)return
   const target=path.join(home,name)
   const info=stat(target)
   if(!info?.isFile()||!validSize(info.size))return
   const ext=path.extname(name).slice(1).toLowerCase()
   const type=mime==='audio/wave'?'audio/wav':allowed.has(mime)?mime:(Object.hasOwn(types,ext)?types[ext]:types.bin)
   found.set(slot,{target,file:{slot,size:info.size,type}})
  }
  const output=source.output
  if(typeof output==='string'&&/^Takechain-[\w-]+\.[a-zA-Z0-9]{1,8}$/.test(output))
   add('output',folder(base,'gallery'),output)
  if(only==='output')return found
  const home=folder(base,job.uid)
  if(locationOf)check(path.resolve(locationOf(source))===home)
  if(stat(home)){
   for(const [key,offset] of [['refs',0],['board',job.refs.length]]){
    job[key].forEach((ref,i)=>{
     const ext=path.extname(String(ref.name||'')).slice(1).toLowerCase()
     const mime=allowed.has(ref.mimeType)?ref.mimeType:Object.hasOwn(types,ext)?types[ext]:types.bin
     add((key==='refs'?'ref':'board')+i,home,'asset'+(i+offset),mime)
    })
   }
   if(job.mode==='sequence')for(let i=0;i<job.completed;i++)add('shot'+i,home,i+'.mp4')
  }
  return found
 }
 function dockerItem(source){
  const job=sanitizeJob(source)
  const found=localFiles(source,job)
  const files=Array.from(found.values(),e=>e.file)
  return {owner:'docker',uid:job.uid,job,files,available:files.map(f=>f.slot),
   updated:Number(job.finished)||Number(job.created)||0}
 }
 function mirror(home,uid){
  const item=record(home,uid)
  if(!item||item.deleted)return null
  const storage=folder(home,uid)
  const available=item.files.filter(f=>{
   check(slotAllowed(item.job,f.slot))
   const info=stat(path.join(storage,f.slot))
   return info?.isFile()&&info.size===f.size
  }).map(f=>f.slot)
  return {...item,available}
 }
 function index({offset=0}){
  const local=jobs().filter(j=>uuid(j.uid))
  const list=local.map(j=>()=>dockerItem(j))
  const adopted=new Set(local.filter(j=>j.handoffOwner).map(j=>j.handoffOwner+'/'+j.uid))
  const directory=root()
  for(const owner of fs.readdirSync(directory).filter(uuid).sort()){
   const home=folder(directory,owner),receipts=new Set(saved(home).accepted)
   const names=new Set(fs.readdirSync(home).sort())
   for(const name of names){
    if(!name.endsWith('.json'))continue
    const uid=name.slice(0,-5)
    if(!uuid(uid)||receipts.has(uid)||adopted.has(owner+'/'+uid)||names.has(uid+'.deleted'))continue
    list.push(()=>mirror(home,uid))
   }
  }
  return page(list,offset,'items')
 }
 function read({owner,uid,slot,offset=0}){
  check(uuid(uid)&&position(offset)&&typeof slot==='string')
  let entry
  if(owner==='docker'){
   const source=jobs().find(j=>j.uid===uid)
   check(source,410)
   entry=localFiles(source,sanitizeJob(source),slot).get(slot)
  }else{
   check(uuid(owner))
   const home=folder(root(),owner),item=record(home,uid)
   check(item&&!item.deleted,410)
   const file=item.files.find(f=>f.slot===slot)
   if(file&&slotAllowed(item.job,slot))entry={file,target:path.join(folder(home,uid),slot)}
  }
  check(entry,410)
  const info=stat(entry.target)
  check(info?.isFile()&&info.size===entry.file.size,410)
  check(offset<info.size)
  return {data:bytes(entry.target,offset,Math.min(chunk,info.size-offset)).toString('base64')}
 }
 function history({scope,rows=[],offset=0}){
  check(typeof scope==='string'&&/^[a-f0-9]{64}$/.test(scope)&&Array.isArray(rows)&&rows.length<=100&&position(offset))
  const pathName=path.join(root(),'history-'+scope+'.json')
  const existing=new Map(readJSON(pathName,[]).map(row=>[row.id,row]))
  let changed=false
  for(const raw of rows){
   const row=sanitizeHistory(raw)
   check(row)
   const old=existing.get(row.id)
   const merged=(old?.finishedAt||0)>(row.finishedAt||0)?{...row,...old}:{...old,...row}
   if(old){
    merged.renderIds=[...new Set([...old.renderIds,...row.renderIds])].slice(0,512)
    merged.renderCount=Math.max(old.renderCount,row.renderCount,merged.renderIds.length)
   }
   if(JSON.stringify(old)!==JSON.stringify(merged)){existing.set(row.id,merged);changed=true}
  }
  const records=[...existing.values()]
  if(changed)publish(pathName,records)
  return page(records.map(record=>()=>record),offset,'rows')
 }
 // Persist an intent before invoking the privileged render callback. A check
 // after a lost reply can recover the receipt from Docker's durable queue.
 // An unknown outcome stays pending, even if a worker restarts mid-handoff.
 function receipt(home,owner,uids,requestId,fence,reading=false){
  const log=saved(home)
  const accepted=new Set(log.accepted)
  const adopted=new Set(jobs().filter(j=>j.handoffOwner===owner).map(j=>j.uid))
  let changed=false
  log.pending=log.pending.filter(p=>{
   if(inFlight.has(p.id)||!p.uids.every(uid=>adopted.has(uid)))return true
   for(const uid of p.uids)accepted.add(uid)
   log.closed.push(p.id)
   changed=true
   return false
  })
  const done=uids.filter(uid=>accepted.has(uid))
  const pending=uids.filter(uid=>!accepted.has(uid)&&(reading||log.pending.some(p=>p.uids.includes(uid))))
  // Prevent a delayed run POST from crossing an authoritative negative check.
  if(fence&&!pending.length&&done.length!==uids.length&&!log.closed.includes(requestId)){
   log.closed.push(requestId)
   changed=true
  }
  if(changed)publish(journal(home),{...log,accepted:[...accepted]})
  return {accepted:done.length===uids.length,uids:done,pending}
 }
 function prepared(home,owner,uid){
  const item=mirror(home,uid)
  check(item&&item.owner===owner&&item.uid===uid,409)
  const j=item.job
  check(!j.archiveCopy&&!j.paid&&['single','sequence'].includes(j.mode)&&j.state==='Waiting'&&
   j.completed===0&&!j.pendingSubmission&&!j.approval&&!j.projectId&&!j.remote&&
   !j.projectIds?.length&&!j.finished&&j.uid===uid&&typeof j.model==='string'&&j.model.length,422)
  const expected=[...j.refs.map((_,i)=>'ref'+i),...j.board.map((_,i)=>'board'+i)]
  check(expected.length===item.files.length&&expected.every(slot=>item.available.includes(slot)),409)
  const input=slot=>{
   check(expected.includes(slot))
   const file=path.join(folder(home,uid),slot),info=stat(file)
   check(info?.isFile()&&info.size===item.files.find(f=>f.slot===slot).size,409)
   return file
  }
  return {owner,uid,job:j,path:input}
 }
 async function handoff(action,{owner,ownerKey,uids,requestId,apiKey},authorize,reading){
  check(typeof authorize==='function',403)
  authorize()
  check(uuid(requestId)&&Array.isArray(uids)&&uids.length>0&&uids.length<=100&&
   uids.every(uuid)&&new Set(uids).size===uids.length)
  const home=device(owner,ownerKey)
  const inspect=action==='/library/workspace-check'
  const status=receipt(home,owner,uids,requestId,inspect,reading)
  if(inspect||status.accepted)return status
  check(!status.pending.length&&!status.uids.length,409)
  check(typeof adopt==='function',422)
  check(typeof apiKey==='string'&&/^[!-~]{1,4096}$/.test(apiKey),403)
  const log=saved(home)
  check(!log.closed.includes(requestId)&&!inFlight.has(requestId)&&!log.pending.some(p=>p.id===requestId),409)
  check(!jobs().some(j=>uids.includes(j.uid)),409)
  const entries=uids.map(uid=>prepared(home,owner,uid))
  log.pending.push({id:requestId,uids})
  publish(journal(home),log)
  inFlight.add(requestId)
  let accepted=false
  try{
   const response=await adopt(entries,apiKey,authorize)
   check(response?.accepted===true&&response.uids?.length===uids.length&&uids.every(uid=>response.uids.includes(uid)),409)
   accepted=true
  }finally{
   inFlight.delete(requestId)
   const current=saved(home)
   const launched=new Set(jobs().filter(j=>j.handoffOwner===owner).map(j=>j.uid))
   if(accepted||uids.every(uid=>launched.has(uid))){
    current.accepted.push(...uids)
    current.closed.push(requestId)
    current.pending=current.pending.filter(p=>p.id!==requestId)
   }else if(!uids.some(uid=>launched.has(uid))){
    current.closed.push(requestId)
    current.pending=current.pending.filter(p=>p.id!==requestId)
   }
   publish(journal(home),current)
  }
  // The receipt survives deletion of both the original and Docker's job.
  // The callback has already copied the files into its own job directory.
  for(const uid of uids){
   fs.rmSync(manifest(home,uid),{force:true})
   fs.rmSync(folder(home,uid),{recursive:true,force:true})
  }
  return {accepted:true,uids,pending:[]}
 }
 let lastChunk=0
 return {
  busy:()=>inFlight.size>0||Date.now()-lastChunk<1500,
  sync(route,input,authorize,reading=false){
   if(route==='/library/workspace-run'||route==='/library/workspace-check')
    return handoff(route,input,authorize,reading)
   if(route==='/library/workspace-index')return index(input)
   if(route==='/library/workspace-history')return history(input)
   if(route==='/library/workspace-read')return read(input)
   if(route==='/library/workspace-put')return put(input)
   check(route==='/library/workspace-upload')
   const reply=upload(input)
   lastChunk=Date.now()
   return reply
  }
 }
}
module.exports={createWorkspace,routes}
