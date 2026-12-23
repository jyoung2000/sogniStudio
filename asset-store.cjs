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
const check=value=>{if(!value)throw Error('Invalid asset or stale upload. Refresh and try again.')}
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
 fs.mkdirSync(root,{recursive:true,mode:0o700})
 let state=fs.existsSync(index)?JSON.parse(fs.readFileSync(index)):{forever:false,items:[]}
 check(typeof state.forever==='boolean'&&state.items.every(a=>valid(a.id)&&Object.hasOwn(formats,a.type)))
 function commit(items,forever=state.forever){
  const next={forever,items}
  fs.writeFileSync(index+'.tmp',JSON.stringify(next))
  fs.renameSync(index+'.tmp',index)
  const old=state.items
  state=next
  const kept=new Set(items.map(a=>a.id))
  for(const a of old)if(!kept.has(a.id))fs.rmSync(root+a.id,{force:true})
 }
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
 }
 sweep()
 const timer=setInterval(()=>{try{sweep()}catch{console.error('Check asset volume permissions.')}},3600000)
 timer.unref()
 const metadata=({hash,...rest})=>rest
 function list(){expire();return {forever:state.forever,items:state.items.map(metadata)}}
 function find(id){
  expire()
  const a=state.items.find(a=>a.id===id)
  if(!a)throw Error('Asset missing or expired.')
  return a
 }
 function edit({action,id,name,step,forever}){
  expire()
  if(action==='retention'){
   check(typeof forever==='boolean')
   if(state.forever!==forever)commit(state.items.map(a=>({...a,expires:forever?null:now()+30*day})),forever)
  }else{
   const items=state.items.slice(),i=items.indexOf(find(id))
   if(action==='rename')items[i]={...items[i],name:clean(name)}
   else if(action==='delete')items.splice(i,1)
   else if(action==='move'&&[1,-1].includes(step)&&items[i+step])
    [items[i],items[i+step]]=[items[i+step],items[i]]
   else throw Error('Invalid change.')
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
 function sync(route,{id,offset=0}){
  check(Number.isSafeInteger(offset)&&offset>=0)
  expire()
  if(route==='/library/assets'){
   const items=state.items.slice(offset,offset+100).map(metadata)
   return {items,more:offset+items.length<state.items.length}
  }
  const a=find(id)
  check(offset<a.size)
  const fd=fs.openSync(root+a.id,'r')
  try{
   const b=Buffer.alloc(Math.min(chunk,a.size-offset))
   check(fs.readSync(fd,b,0,b.length,offset)===b.length)
   return {data:b.toString('base64')}
  }finally{fs.closeSync(fd)}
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
