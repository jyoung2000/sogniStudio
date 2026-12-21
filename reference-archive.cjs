// Private Docker input storage. A binding identifies one slot on one render.
// Many bindings (or accounts) can share a file, but only the bound opaque
// source can be used to retrieve it. Signed URLs exist only during a pass.
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const {sources}=require('./history-import.js')
const {restoreInputs,inputFile}=require('./history-inputs.js')
const {readMetadata}=require('./history-metadata.js')
const {timingParams}=require('./history-seconds.mjs')
const {restricted,mediaKind}=require('./history-media.js')
const sha=value=>crypto.createHash('sha256').update(value).digest('hex')
const hex=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const media=kind=>['video','image','audio'].includes(kind)
const list=value=>Array.isArray(value)?value:[]
const validName=name=>/^[\w .-]{1,100}$/.test(name)
const max=512*1024*1024
const limit=kind=>kind==='video'?max:32*1024*1024

function workflowSources(flow,summary){
  const fields=[flow,flow.request,flow.input,flow.plan,summary,summary?.input].filter(Boolean)
  const refs=fields.map(x=>x.mediaReferences||x.media_references).find(Array.isArray)
  const slots=[]
  for(const [i,ref] of list(refs).slice(0,128).entries()){
    const kind=mediaKind(ref?.kind,ref?.mediaType,ref?.contentType,ref?.type)
    const url=ref?.url||ref?.downloadUrl||ref?.signedUrl
    if(media(kind)&&url&&!restricted(ref)&&!restricted(ref.result))slots.push({kind,slot:'media:'+i,value:url})
  }
  const inputs=fields.map(x=>x.inputs).find(x=>x&&typeof x==='object'&&!Array.isArray(x))
  const declarations=list(flow.template?.inputs||summary?.template?.inputs||flow.inputSchema?.inputs)
  for(const [name,value] of Object.entries(inputs||{}).slice(0,128)){
    if(!validName(name)||typeof value!=='string'||!value.startsWith('https://'))continue
    const hint=name.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase()
    if(/prompt|text|description|caption|instruction|notes|webhook|callback|token|password/.test(hint))continue
    const definition=declarations.find(d=>d?.name===name)
    const field=pattern=>new RegExp('(^|[^a-z])('+pattern+')([^a-z]|$)').test(hint)
    const kind=definition?definition.type:
      field('video|movie|clip')?'video':field('audio|sound|voice|music')?'audio':
      field('image|photo|picture|portrait|guide|mask|frame')?'image':''
    if(media(kind))slots.push({kind,slot:'template:'+name,value})
  }
  return slots
}

function referenceArchive({dir,index,persist,download,hashFile,mimeTypes,gallery,request}){
  const {settings,hosted,recipeStore}=require('./recipe-store.cjs')
  const recipes=recipeStore(dir,index,persist)
  const folder=path.join(dir,'references')
  const target=hash=>path.join(folder,hash)
  const bindings=index.inputs??={},files=index.inputFiles??={}
  const history=index.inputProjects??={},outputs=index.inputOrigins??={}
  // The browser can rebuild its History index after a project has aged out
  // of the account's recent list, without retaining a copy of its prompt.
  function projects(scope){
    const projects=[],renders=new Map()
    for(const [source,binding] of Object.entries(bindings)){
      const owner=binding.owner
      if(history[owner]?.scope!==scope||!input(source))continue
      if(!renders.has(owner))renders.set(owner,new Set())
      renders.get(owner).add(binding.renderId)
    }
    for(const [owner,ids] of renders){
      const {scope:ignored,...project}=history[owner]
      projects.push({...project,renderIds:[...ids]})
    }
    projects.sort((a,b)=>b.finishedAt-a.finishedAt)
    return {projects}
  }
  function prepare(){
    fs.mkdirSync(folder,{mode:0o700,recursive:true})
    if(!fs.lstatSync(folder).isDirectory())throw Error('Invalid reference folder')
  }
  function file(hash){
    if(!hex(hash)||!Object.hasOwn(files,hash))return
    const info=files[hash],type=mimeTypes[info?.ext]
    if(typeof type!=='string'||!media(type.split('/')[0])||info.size<16||info.size>max)return
    try{
      if(!fs.lstatSync(folder).isDirectory())return
      const stat=fs.lstatSync(target(hash))
      if(stat.isFile()&&stat.size===info.size&&stat.mtimeMs===info.mtimeMs)
        return {path:target(hash),type}
    }catch{} // The file could be removed while the worker is running.
  }
  function input(source){
    if(!hex(source))return
    const binding=bindings[source],saved=file(binding?.hash)
    if(saved?.type.startsWith(binding.kind+'/'))return saved
  }
  function manifest(owner){
    const items=[]
    if(hex(owner))for(const [source,r] of Object.entries(bindings)){
      if(r.owner===owner&&input(source))
        items.push({renderId:r.renderId,kind:r.kind,slot:r.slot,source})
    }
    return {items}
  }
  // A hard link keeps the backup readable even if the queue entry is
  // forgotten later. Every link decision uses a digest of the actual bytes.
  function link(hash,destination){
    const saved=file(hash)
    if(saved)try{fs.linkSync(saved.path,destination);return true}catch{}
    return false
  }
  function queueFiles(){
    let queue=[]
    try{queue=JSON.parse(fs.readFileSync(path.join(dir,'queue.json'),'utf8'))}catch{}
    const bySize=new Map()
    for(const j of list(queue)){
      if(!/^[a-f0-9-]{36}$/.test(j.uid))continue
      const root=path.join(dir,j.uid)
      if(!fs.lstatSync(root,{throwIfNoEntry:false})?.isDirectory())continue
      for(const [i] of list(j.refs).entries()){
        const name=path.join(root,'asset'+i)
        const stat=fs.lstatSync(name,{throwIfNoEntry:false})
        if(!stat?.isFile()||stat.size>max)continue
        if(!bySize.has(stat.size))bySize.set(stat.size,[])
        bySize.get(stat.size).push({name})
      }
    }
    return bySize
  }
  // Only matching sizes need a comparison. Cache each local hash for this
  // pass, never hash a multi-gigabyte source on every background poll.
  async function pass(get,signal,fail,wallet){
    prepare()
    for(const name of fs.readdirSync(folder)){
      if(/^\.takechain-[a-f0-9-]+\.part$/.test(name))fs.rmSync(target(name),{force:true})
    }
    for(const hash of Object.keys(files))if(!file(hash))delete files[hash]
    const queue=queueFiles(),seen=new Map(),scope=sha('inputs/v1/'+wallet.toLowerCase())
    const resultId=(project,render)=>sha(scope+'/render/'+project+'/'+render)
    const localSources=new Map()
    async function keep(tmp,{hash,ext}){
      if(file(hash))return hash
      let match=gallery(hash)
      if(!match)for(const candidate of queue.get(fs.statSync(tmp).size)||[]){
        try{
          if(!fs.lstatSync(candidate.name).isFile())continue
          candidate.hash??=await hashFile(candidate.name,signal)
          if(candidate.hash===hash){match=candidate.name;break}
        }catch{signal.throwIfAborted()}
      }
      signal.throwIfAborted()
      const dest=target(hash)
      if(match)try{fs.linkSync(match,dest)}catch{match=null}
      if(!match)fs.renameSync(tmp,dest)
      const {size,mtimeMs}=fs.lstatSync(dest)
      files[hash]={size,mtimeMs,ext}
      return hash
    }
    async function acquire(url,kind){
      const cacheKey=sha(kind+'/'+url)
      if(seen.has(cacheKey)&&file(seen.get(cacheKey)))return seen.get(cacheKey)
      const tmp=target('.takechain-'+crypto.randomUUID()+'.part')
      try{
        // The only local tokens accepted here were minted by signed()
        // for an explicitly referenced earlier render in this same account.
        if(localSources.has(url)){
          const {source,hash,ext}=localSources.get(url)
          if(!mimeTypes[ext]?.startsWith(kind+'/')||fs.statSync(source).size>limit(kind))throw Error('Invalid original')
          if(!file(hash)){
            try{fs.linkSync(source,tmp)}catch{fs.copyFileSync(source,tmp,fs.constants.COPYFILE_EXCL)}
            await keep(tmp,{hash,ext})
          }
          return hash
        }
        const info=await download(url,tmp,kind,signal,request,limit(kind))
        const hash=await keep(tmp,info)
        seen.set(cacheKey,hash)
        return hash
      }finally{fs.rmSync(tmp,{force:true})}
    }
    async function signed(path,query){
      const key=sha(path+'/'+JSON.stringify(query))
      if(seen.has(key))return seen.get(key)
      if(query.type==='complete'){
        const hash=outputs[resultId(query.jobId,query.imageId||query.id)]
        const source=hex(hash)&&gallery(hash)
        if(source){
          const token=crypto.randomUUID()
          localSources.set(token,{source,hash,ext:source.split('.').pop().toLowerCase()})
          return token
        }
      }
      const data=await get('/v1/'+path+'/downloadUrl?'+new URLSearchParams(query))
      if(restricted(data)||!data.downloadUrl)throw Error('Input unavailable')
      seen.set(key,data.downloadUrl)
      return data.downloadUrl
    }
    const client={projects:{downloadUrl:q=>signed('image',q),mediaDownloadUrl:q=>signed('media',q)}}
    return async function collect(item,keys,output){
      const {projectId,workflowId,renderId}=item
      const owner=sha('inputs/v1/'+wallet.toLowerCase()+'/'+(workflowId?'workflow/'+workflowId:'project/'+projectId))
      let project
      async function capture({kind,slot,value,optional}){
        signal.throwIfAborted()
        const source=sha(owner+'/'+renderId+'/'+kind+'/'+slot)
        if(!input(source)){
          const archiveRead=url=>acquire(url,kind)
          try{
            const hash=workflowId||slot.includes('Urls:')?await archiveRead(value):
              await inputFile({client,projectId,signal,kind,slot,value,max,archiveRead})
            signal.throwIfAborted()
            if(project)history[owner]=project
            bindings[source]={owner,renderId,kind,slot,hash}
            persist()
          }catch(e){
            signal.throwIfAborted()
            // Optional numbered inputs stop at the first unoccupied slot.
            // Retry declared files and transient errors on the next pass.
            if(!optional||!e.expired&&![400,404,410,422].includes(e.status))fail(e)
            return false
          }
        }
        keys.push('ref:'+source)
        return true
      }
      if(workflowId){
        const slots=workflowSources(item.flow,item.summary)
        recipes.write(scope,hosted(item,slots))
        for(const candidate of slots)await capture(candidate)
      }else{
        const outputHash=index.files[index.ids[item.key]]?.hash
        if(hex(outputHash))outputs[resultId(projectId,renderId)]=outputHash
        let extra={}
        if(output)try{extra=await readMetadata(await fs.openAsBlob(output))}catch{}
        const field=sources(...item.records,extra)
        const model=item.modelId||field('modelId')||''
        project={scope,id:projectId,finishedAt:item.time,...timingParams(field)}
        if(typeof model==='string'&&/^[\w.-]{1,160}$/.test(model))project.modelId=model
        if(media(item.media))project.mediaType=item.media
        recipes.write(scope,{id:projectId,renderId,modelId:project.modelId,finishedAt:item.time,mediaType:project.mediaType||item.media,
          parameters:settings(field,timingParams(field))})
        const prompt=field('positivePrompt','promptText','prompt','originalPrompt')
        await restoreInputs({get:field,model,projectId,renderId,media:item.media,signal,params:{},warnings:[],
          prompt:typeof prompt==='string'?prompt:'',archiveInput:capture})
      }
    }
  }
  return {pass,input,manifest,projects,link,recipes,count:()=>Object.keys(files).length}
}
module.exports={referenceArchive}
