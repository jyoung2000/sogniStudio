// The vault owns independent files. Queue inputs, profiles and exports have
// separate lifetimes and are never removed by library operations.
const fs=require('node:fs'),crypto=require('node:crypto')
const {pipeline}=require('node:stream/promises')
const yazl=require('yazl'),yauzl=require('yauzl')
const day=86400000,limit=4*1024**3,chunk=384*1024
const formats={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4',
 'audio/mpeg':'mp3','audio/mp4':'m4a','audio/wav':'wav','audio/ogg':'ogg','audio/flac':'flac',
 'audio/webm':'webm','audio/aac':'aac','audio/opus':'opus','audio/amr':'amr'}
const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)
const check=(value,assetStatus=400)=>{
 if(!value)throw Object.assign(Error('Invalid asset or stale upload. Refresh and try again.'),{assetStatus})
}
function clean(s){
 check(typeof s==='string')
 const name=s.replace(/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'_').replace(/^[. ]+|[. ]+$/g,'')
 check(name&&Buffer.byteLength(name)<=220)
 return name
}
function filename(a){
 const ext=formats[a.type]
 return a.name.toLowerCase().endsWith('.'+ext)?a.name:a.name+'.'+ext
}
function createAssetStore({dir,now=Date.now,jobs=()=>[]}){
 const root=dir+'/assets/',index=root+'index.json',locks=new Set()
 const incoming=root+'incoming/'
 fs.mkdirSync(incoming,{recursive:true,mode:0o700})
 let state=fs.existsSync(index)?JSON.parse(fs.readFileSync(index)):{forever:false,items:[]}
 check(typeof state.forever==='boolean'&&state.items.every(a=>valid(a.id)&&Object.hasOwn(formats,a.type)))
 function commit(items,forever=state.forever){
  const next={forever,items,revision:crypto.randomUUID()}
  fs.writeFileSync(index+'.tmp',JSON.stringify(next))
  fs.renameSync(index+'.tmp',index)
  const old=state.items
  state=next
  const kept=new Set(items.map(a=>a.id))
  for(const a of old)if(!kept.has(a.id))fs.rmSync(root+a.id,{force:true})
 }
 if(!state.revision)commit(state.items)
 function expire(){
  if(!state.forever&&state.items.some(a=>a.expires<=now()))commit(state.items.filter(a=>a.expires>now()))
 }
 function sweep(){
  expire()
  const keep=new Set(state.items.map(a=>a.id))
  for(const id of fs.readdirSync(root)){
   if(valid(id)&&!keep.has(id)&&!locks.has(id)||
      id.endsWith('.part')&&!locks.has(id.slice(0,-5))&&fs.statSync(root+id).mtimeMs<now()-day)
    fs.rmSync(root+id,{force:true})
  }
  for(const file of fs.readdirSync(incoming)){
   const id=file.slice(0,36)
   if(!valid(id)||locks.has(id)||!['.json','.json.tmp','.part'].includes(file.slice(36)))continue
   // Keep completed receipts long enough to recover a lost final response.
   const age=file.endsWith('.json')?30*day:day
   if(fs.statSync(incoming+file).mtimeMs<now()-age)fs.rmSync(incoming+file,{force:true})
  }
 }
 sweep()
 const timer=setInterval(()=>{try{sweep()}catch{console.error('Check asset volume permissions.')}},3600000)
 timer.unref()
 const metadata=({hash,...rest})=>rest
 function list(){expire();return {forever:state.forever,revision:state.revision,items:state.items.map(metadata)}}
 function find(id){
  expire()
  const a=state.items.find(a=>a.id===id)
  check(a,410)
  return a
 }
 function edit({action,id,name,step,forever,revision}){
  expire()
  if(revision!==undefined)check(revision===state.revision,409)
  if(action==='retention'){
   check(typeof forever==='boolean')
   if(state.forever!==forever)commit(state.items.map(a=>({...a,expires:forever?null:now()+30*day})),forever)
  }else{
   const items=state.items.slice(),i=items.findIndex(a=>a.id===id)
   check(i!==-1,410)
   if(action==='rename')items[i]={...items[i],name:clean(name)}
   else if(action==='delete')items.splice(i,1)
   else{
    check(action==='move'&&[1,-1].includes(step)&&items[i+step])
    ;[items[i],items[i+step]]=[items[i+step],items[i]]
   }
   commit(items)
  }
  return list()
 }
 async function stage(part,name,type){
  name=clean(name)
  check(Object.hasOwn(formats,type))
  const hash=crypto.createHash('sha256')
  for await(const b of fs.createReadStream(part))hash.update(b)
  return {part,hash:hash.digest('hex'),name,type,size:fs.statSync(part).size}
 }
 function insert(entries){
  expire()
  const items=state.items.slice(),seen=new Set(items.map(a=>a.hash))
  for(const {part,...a} of entries){
   if(seen.has(a.hash))continue
   seen.add(a.hash)
   const id=crypto.randomUUID()
   fs.renameSync(part,root+id)
   items.push({...a,id,created:now(),expires:state.forever?null:now()+30*day})
  }
  if(items.length!==state.items.length)commit(items)
 }
 async function unzip(part){
  const zip=await new Promise((resolve,reject)=>yauzl.open(part,{lazyEntries:true,autoClose:false},(e,z)=>e?reject(e):resolve(z)))
  const temps=[],entries=[]
  try{
   check(zip.entryCount>0&&zip.entryCount<=2000)
   let bytes=0
   for await(const e of zip.eachEntry()){
    if(e.fileName.endsWith('/'))continue
    const name=e.fileName.split('/').pop(),ext=name.split('.').pop().toLowerCase()
    const type=Object.keys(formats).find(k=>formats[k]===ext)||(ext==='jpeg'?'image/jpeg':null)
    bytes+=e.uncompressedSize
    check(type&&e.uncompressedSize>0&&bytes<=limit)
    const temp=root+crypto.randomUUID()+'.part'
    temps.push(temp)
    const input=await new Promise((resolve,reject)=>zip.openReadStream(e,(err,s)=>err?reject(err):resolve(s)))
    await pipeline(input,fs.createWriteStream(temp,{flags:'wx'}))
    entries.push(await stage(temp,name,type))
   }
   check(entries.length)
   insert(entries)
  }finally{zip.close();for(const p of temps)fs.rmSync(p,{force:true})}
 }
 async function upload(req){
  const h=req.headers,id=h['x-upload-id'],offset=Number(h['x-offset']),size=Number(h['x-size'])
  const type=h['content-type'],name=clean(decodeURIComponent(h['x-name']||''))
  check(valid(id)&&!locks.has(id)&&Number.isSafeInteger(offset)&&offset>=0&&Number.isSafeInteger(size)&&size>offset&&size<=limit)
  check(type==='application/zip'||Object.hasOwn(formats,type))
  const part=root+id+'.part'
  locks.add(id)
  try{
   const chunks=[]
   let len=0
   for await(const b of req){len+=b.length;check(len<=4*1024**2&&len+offset<=size);chunks.push(b)}
   check(len>0&&(!offset||fs.statSync(part).size===offset))
   fs.writeFileSync(part,Buffer.concat(chunks),{flag:offset?'a':'wx'})
   if(offset+len<size)return {offset:offset+len}
   try{
    if(type==='application/zip')await unzip(part)
    else insert([await stage(part,name,type)])
   }finally{fs.rmSync(part,{force:true})}
   return list()
  }finally{locks.delete(id)}
 }
 function read(path,offset,length){
  const fd=fs.openSync(path,'r')
  try{
   const b=Buffer.alloc(length)
   check(fs.readSync(fd,b,0,length,offset)===length)
   return b
  }finally{fs.closeSync(fd)}
 }
 // An upload UUID names a private transfer, never a published asset. A retry
 // can start at zero even when the server already received the last chunk.
 async function phoneUpload(input,authorize){
  const {id,type,size,offset,data}=input,name=clean(input.name)
  check(Object.keys(input).every(k=>['id','name','type','size','offset','data'].includes(k)))
  check(typeof id==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
  check(typeof type==='string'&&Object.hasOwn(formats,type)&&Number.isSafeInteger(size)&&size>0&&size<=limit)
  check(Number.isSafeInteger(offset)&&offset>=0&&typeof data==='string'&&data.length>0&&data.length<=chunk*4/3)
  const bytes=Buffer.from(data,'base64')
  check(bytes.toString('base64')===data&&offset+bytes.length<=size)
  const part=incoming+id+'.part',receipt=incoming+id+'.json'
  const key=crypto.createHash('sha256').update(JSON.stringify([name,type,size])).digest('hex')
  function save(asset){
   fs.writeFileSync(receipt+'.tmp',JSON.stringify({key,asset}),{mode:0o600})
   fs.renameSync(receipt+'.tmp',receipt)
  }
  check(!locks.has(id),409)
  locks.add(id)
  try{
   if(fs.existsSync(receipt)){
    const saved=JSON.parse(fs.readFileSync(receipt))
    check(saved.key===key,409)
    if(saved.asset){
     const a=find(saved.asset)
     check(read(root+a.id,offset,bytes.length).equals(bytes),409)
     return {offset:size,item:metadata(a)}
    }
   }else{
    if(offset)return {offset:0}
    save()
   }
   const info=fs.lstatSync(part,{throwIfNoEntry:false})
   check(!info||info.isFile()&&info.size<=size)
   let next=info?.size??0
   if(offset>next)return {offset:next}
   const overlap=Math.min(next-offset,bytes.length)
   if(overlap)check(read(part,offset,overlap).equals(bytes.subarray(0,overlap)),409)
   if(overlap<bytes.length){
    fs.writeFileSync(part,bytes.subarray(overlap),{flag:info?'a':'wx',mode:0o600})
    next=offset+bytes.length
   }
   if(next<size)return {offset:next}
   const entry=await stage(part,name,type)
   authorize() // A client can be revoked during the streaming hash.
   insert([entry])
   const a=state.items.find(item=>item.hash===entry.hash)
   save(a.id)
   fs.rmSync(part,{force:true}) // A duplicate has no new file to publish.
   return {offset:size,item:metadata(a)}
  }finally{locks.delete(id)}
 }
 function sync(route,input,authorize=()=>{}){
  const {id,offset=0,revision}=input
  if(route==='/library/asset-upload')return phoneUpload(input,authorize)
  check(Number.isSafeInteger(offset)&&offset>=0)
  expire()
  if(route==='/library/assets'){
   if(revision!==undefined)check(revision===state.revision,409)
   const items=state.items.slice(offset,offset+100).map(metadata)
   return {items,more:offset+items.length<state.items.length,revision:state.revision,writable:true,forever:state.forever}
  }
  if(route==='/library/asset-edit'){
   const {action,name,step}=input
   check(valid(id)&&typeof revision==='string'&&['rename','move','delete'].includes(action))
   check(Object.keys(input).every(k=>['id','name','step','action','revision'].includes(k)))
   edit({action,id,name,step,revision})
   return {ok:true,revision:state.revision}
  }
  check(route==='/library/asset'&&valid(id))
  const a=find(id)
  check(offset<a.size)
  return {data:read(root+a.id,offset,Math.min(chunk,a.size-offset)).toString('base64')}
 }
 // A user-initiated import can recover older queue references. Do not
 // automatically recreate expired or explicitly deleted assets on startup.
 async function recover(){
  check(!locks.has('recover'))
  locks.add('recover')
  let skipped=0
  try{
   for(const job of jobs().slice()){
    if(!valid(job.uid)||!fs.lstatSync(dir+'/'+job.uid,{throwIfNoEntry:false})?.isDirectory())continue
    for(const [i,a] of [...(job.refs||[]),...(job.board||[])].entries()){
     const src=dir+'/'+job.uid+'/asset'+i
     const info=fs.lstatSync(src,{throwIfNoEntry:false})
     if(!info?.isFile()||!info.size||info.size>limit||!Object.hasOwn(formats,a.mimeType)){skipped++;continue}
     const temp=root+crypto.randomUUID()+'.part'
     try{
      await fs.promises.copyFile(src,temp,fs.constants.COPYFILE_FICLONE)
      insert([await stage(temp,a.name||'Job '+job.id+' reference '+(i+1),a.mimeType)])
     }catch{skipped++}finally{fs.rmSync(temp,{force:true})}
    }
   }
   return {...list(),skipped}
  }finally{locks.delete('recover')}
 }
 async function handle(req,res,readJSON,file){
  const p=req.url
  if(req.method==='GET'&&p==='/assets/export'){
   expire()
   const zip=new yazl.ZipFile()
   res.setHeader('Content-Type','application/zip')
   res.setHeader('Content-Disposition','attachment; filename="Takechain-assets.zip"')
   zip.on('error',()=>res.destroy())
   zip.outputStream.pipe(res)
   res.on('close',()=>zip.outputStream.destroy())
   state.items.forEach((a,i)=>zip.addFile(root+a.id,String(i+1).padStart(5,'0')+'/'+filename(a),{compress:false}))
   return zip.end()
  }
  const match=req.method==='GET'&&p.match(/^\/assets\/(download|file)\/([a-f0-9-]{36})$/)
  if(match){
   const a=find(match[2])
   if(match[1]==='download')res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(filename(a)).replace(/'/g,'%27'))
   return file(req,res,root+a.id,a.type)
  }
  let result
  if(req.method==='GET'&&p==='/assets/list')result=list()
  else if(req.method==='POST'&&p==='/assets/recover')result=await recover()
  else if(req.method==='POST'&&p==='/assets/edit')result=edit(await readJSON(req,2048))
  else if(req.method==='POST'&&p==='/assets/upload')result=await upload(req)
  else throw Error('Invalid asset request.')
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(result))
 }
 return {handle,sync,edit,list,upload,recover,busy:()=>locks.size>0,close:()=>clearInterval(timer)}
}
module.exports={createAssetStore}
