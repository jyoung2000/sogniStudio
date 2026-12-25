// The only authenticated requests here are read-only calls to api.sogni.ai.
// Storage URLs, credentials and API response bodies never enter the index.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const dns = require('node:dns')
const net = require('node:net')
const https = require('node:https')
const {Transform,Readable} = require('node:stream')
const {referenceArchive}=require('./reference-archive.cjs')
const {renderId,restricted,outputLink,jobKind}=require('./history-media.js')
const {pipeline} = require('node:stream/promises')

const sha = value => crypto.createHash('sha256').update(value).digest('hex')
const validId = id => typeof id === 'string' && /^[\w-]{1,150}$/.test(id)
const withheld = item => !!(restricted(item)||restricted(item?.result)||item?.userCanceled)
const completed = item => ['completed', 'jobCompleted'].includes(item?.status)
const picture = /^(?:image|video)$/
const allowedFile = /^Takechain-[\w-]+\.(png|jpe?g|gif|webp|avif|mp4|webm|mov)$/i
const archiveFile = /^Takechain-archive-[a-f0-9]{64}\./
const mimeTypes = {jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif',
  webp:'image/webp', avif:'image/avif', mp4:'video/mp4', webm:'video/webm', mov:'video/quicktime',
  wav:'audio/wav', mp3:'audio/mpeg', flac:'audio/flac', m4a:'audio/mp4'}

function timestamp(value) {
  const ms = Number(value) || Date.parse(value)
  return Number.isFinite(ms) && ms > 0 && ms < 8640000000000000
    ? Math.floor(ms < 1e11 ? ms * 1000 : ms) : Date.now()
}

function kind(item) {
  const evidence = (item?.result?.artifacts || []).filter(x => x?.success !== false)
    .map(x => x?.contentType?.split('/')[0])
  const format = item?.outputFormat || item?.result?.outputFormat || ''
  const options = [item?.mediaType, item?.kind, item?.mimeType, item?.contentType, item?.type,
    ...['model', 'video', 'audio', 'image'].filter(k => evidence.includes(k)),
    mimeTypes[String(format).toLowerCase()], format]
  return options.map(s => String(s || '').toLowerCase().split('/')[0])
    .find(s => ['image','video','audio','model','text'].includes(s))
}

// Pin the address selected here to the TLS connection. A preliminary DNS
// check followed by another resolution in the HTTP client would race rebinding.
const reserved = new net.BlockList()
for (const cidr of ['0.0.0.0/8','10.0.0.0/8','100.64.0.0/10','127.0.0.0/8','169.254.0.0/16',
  '172.16.0.0/12','192.0.0.0/24','192.0.2.0/24','192.88.99.0/24','192.168.0.0/16',
  '198.18.0.0/15','198.51.100.0/24','203.0.113.0/24','224.0.0.0/4','240.0.0.0/4',
  '2001::/23','2001:db8::/32','2002::/16','3fff::/20']) {
  const [ip, bits] = cidr.split('/')
  reserved.addSubnet(ip, Number(bits), net.isIPv6(ip) ? 'ipv6' : 'ipv4')
}
function publicIP(ip) {
  return net.isIPv4(ip) ? !reserved.check(ip,'ipv4') :
    net.isIPv6(ip) && /^[23][0-9a-f]{3}:/i.test(ip) && !reserved.check(ip,'ipv6')
}
function publicLookup(hostname, options, cb) {
  dns.lookup(hostname, {all:true}, (err, rows) => {
    if (err || !rows.length || rows.some(r => !publicIP(r.address))) return cb(Error('Unsafe storage address'))
    if (options.all) return cb(null, rows)
    const row = rows.find(r => !options.family || r.family === options.family)
    if (!row) return cb(Error('No matching storage address'))
    cb(null, row.address, row.family)
  })
}
function storageRequest(url, signal) {
  return new Promise((resolve, reject) => {
    https.get(url, {agent:false, lookup:publicLookup, signal}, resolve).once('error', reject)
  })
}
async function storage(url, signal, request = storageRequest) {
  let target = new URL(url)
  for (let hop=0; hop<=3; hop++) {
    signal.throwIfAborted()
    if (target.protocol !== 'https:' || target.username || target.password || target.port ||
        !target.hostname.includes('.') || net.isIP(target.hostname.replace(/^\[|\]$/g,'')) ||
        /(?:^|\.)(localhost|local|internal|home\.arpa)\.?$/i.test(target.hostname)) throw Error('Unsafe storage URL')
    const response = await request(target, signal)
    if (response.statusCode === 200) return response
    response.destroy()
    if (![301,302,303,307,308].includes(response.statusCode) || !response.headers.location)
      throw Object.assign(Error('Media unavailable'), {expired:[401,403,404,410].includes(response.statusCode)})
    target = new URL(response.headers.location, target)
  }
  throw Error('Media unavailable')
}
function detect(bytes,expected) {
  const magic = bytes.subarray(0, 16).toString('hex')
  const tag = bytes.toString('latin1')
  if(expected==='audio'){
    if(tag.startsWith('RIFF')&&tag.slice(8,12)==='WAVE')return 'wav'
    if(tag.startsWith('fLaC'))return 'flac'
    if(tag.startsWith('ID3')||bytes[0]===255&&(bytes[1]&224)===224)return 'mp3'
    if(tag.slice(4,8)==='ftyp')return 'm4a'
  }
  if (magic.startsWith('89504e470d0a1a0a')) return 'png'
  if (magic.startsWith('ffd8ff')) return 'jpg'
  if (/^GIF8[79]a/.test(tag)) return 'gif'
  if (tag.startsWith('RIFF') && tag.slice(8,12) === 'WEBP') return 'webp'
  if (magic.startsWith('1a45dfa3')) return 'webm'
  if (tag.slice(4,8) === 'ftyp') {
    const brand = tag.slice(8,12)
    if (/^(avif|avis)$/.test(brand)) return 'avif'
    if (brand === 'qt  ') return 'mov'
    if (/^(isom|iso[2-9]|mp4[12]|avc1|M4V |dash|MSNV|cmfc)$/.test(brand)) return 'mp4'
  }
  throw Error('Unknown media signature')
}
async function download(url, target, expected, cancel, request, limit=Infinity) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(10*60*1000)])
  let response
  if(typeof url==='string'&&url.startsWith('data:')&&limit!==Infinity){
    const prefix=url.slice(0,64).match(/^data:(image|audio|video)\/[\w+.-]+;base64,/i)
    if(!prefix||prefix[1]!==expected||url.length>45*1024*1024)throw Error('Invalid inline reference')
    response=Object.assign(Readable.from([Buffer.from(url.slice(prefix[0].length),'base64')]),{headers:{}})
  }else response=await storage(url, signal, request)
  if(Number(response.headers['content-length'])>limit){
    response.destroy()
    throw Error('File too large')
  }
  const mime = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  const hash = crypto.createHash('sha256')
  let prefix = Buffer.alloc(0), size = 0
  const check = new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length
      if(size>limit)return callback(Error('File too large'))
      hash.update(chunk)
      if (prefix.length < 16) prefix = Buffer.concat([prefix,chunk.subarray(0,16-prefix.length)])
      callback(null, chunk)
    }
  })
  await pipeline(response, check, fs.createWriteStream(target, {flags:'wx',mode:0o600}), {signal})
  const ext = detect(prefix,expected), media = mimeTypes[ext].split('/')[0]
  const length = response.headers['content-length']
  if (size < 16 || (length !== undefined && Number(length) !== size) || (expected && expected !== media) ||
      (mime && !['application/octet-stream','binary/octet-stream'].includes(mime) &&
       ({'image/jpg':'image/jpeg','audio/x-wav':'audio/wav','audio/wave':'audio/wav','audio/mp3':'audio/mpeg',
        'audio/m4a':'audio/mp4','audio/x-m4a':'audio/mp4'}[mime]||mime) !== mimeTypes[ext]))
    throw Error('Media check failed')
  return {hash:hash.digest('hex'), ext, media}
}

async function readAPI(endpoint, key, signal) {
  const headers = endpoint.startsWith('/v1/creative-agent/') || endpoint==='/v2/account/me' ? {Authorization:'Bearer '+key} : {'api-key':key}
  const response = await fetch('https://api.sogni.ai'+endpoint, {
    headers:{...headers,'User-Agent':'Takechain/0.40'}, redirect:'error',
    signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])
  })
  if (!response.ok) {
    await response.body?.cancel()
    const error = Error('Sogni lookup failed')
    error.status = response.status
    throw error
  }
  const {status,data} = await response.json()
  if (status !== 'success' || !data) throw Error('Invalid result')
  return data
}

async function recent(get, processGroup, catalog, address) {
  // Like projects.listRecent, allow a minute for transport and clock skew.
  // If the server rejects the time window, make one shorter request.
  const list = since => get('/v1/jobs/list?'+new URLSearchParams({
    role:'artist', address, state:'completed', mediaOnly:true, since, limit:100
  }))
  let result
  try {
    result = await list(Date.now()-7*86400000+60000)
  } catch (e) {
    if (e.status!==400 && e.status!==422) throw e
    result = await list(Date.now()-6*86400000)
  }
  const groups = new Map()
  for (const raw of result.jobs) {
    const row={...raw,parentRequest:raw?.parentRequest||raw?.parent_request,status:raw?.status||'jobCompleted'}
    const id = row?.parentRequest?.id
    if (!validId(id) || !completed(row)) continue
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id).push(row)
  }
  for (const [projectId, rows] of groups) {
    const resultId = renderId
    const blocked = new Set(rows.filter(x=>withheld(x)||withheld(x.parentRequest)).map(resultId))
    const group = sha('recipes/video-v2/'+address.toLowerCase()+'/project/'+projectId+'/'+rows.map(resultId).sort().join('/'))
    await processGroup(group, async () => {
      if (rows.every(x=>blocked.has(resultId(x)))) return []
      let project, listedOnly=false
      try{({project}=await get('/v2/projects/'+projectId))}
      catch(e){
        // The artist listing can outlive the richer project endpoint.
        // Never use this fallback for auth failures or a withheld response.
        if(![404,410].includes(e.status))throw e
        project=rows[0].parentRequest
        listedOnly=true
      }
      if (!project || project.id !== projectId || withheld(project)) return []
      const model = project.model || rows[0].parentRequest.model
      const modelId=model?.id||rows[0].parentRequest?.model?.id||project.modelId||rows[0].parentRequest.modelId||project.model_id||rows[0].parentRequest.model_id
      const found = new Map(), records = new Map()
      for (const job of [...(project.completedWorkerJobs||project.completed_worker_jobs||[]),
          ...(project.workerJobs||project.worker_jobs||[]), ...(project.jobs||[]), ...rows]) {
        const id = resultId(job)
        if (withheld(job)||withheld(job?.parentRequest)) blocked.add(id)
        if (validId(id) && completed(job)){
          if(!found.has(id)){found.set(id,job);records.set(id,[])}
          records.get(id).push(job)
        }
      }
      return [...found].map(([id, job]) => {
        const same=records.get(id)
        const direct=same.map(outputLink).find(Boolean)
        const media = same.map(kind).find(Boolean) || kind(model) || catalog.get(modelId) ||
          kind(rows[0].parentRequest.model) || catalog.get(rows[0].parentRequest.model?.id) ||
          jobKind(project) || jobKind(rows[0].parentRequest) || same.map(jobKind).find(Boolean) ||
          (modelId?.startsWith?.('minimax-h3-')?'video':undefined)
        const key = sha('render/'+projectId+'/'+id)
        const time = timestamp(job.endTime || project.endTime || rows[0].endTime)
        async function mint() {
          const query = media === 'video' ? 'media/downloadUrl?jobId='+projectId+'&id=' :
            'image/downloadUrl?jobId='+projectId+'&imageId='
          const data = await get('/v1/'+query+id+'&type=complete')
          if (withheld(data)) return null
          return data.downloadUrl
        }
        // A direct result URL can be used even if a newer model hasn't reached
        // the catalog. Don't guess a signing endpoint for unknown media.
        return {key, projectId, time, media, blocked:blocked.has(id),renderId:id,noOutput:!direct&&!media,
          records:[...same,...same.map(r=>r.parentRequest),project,rows[0].parentRequest],
          modelId,listedOnly,
          url:direct ? async()=>direct : mint,
          refresh:direct && picture.test(media) ? mint : null}
      })
    })
  }
}

async function workflows(get, processGroup, address) {
  let offset = 0
  const seen = new Set()
  for (;;) {
    const data = await get('/v1/creative-agent/workflows?limit=100&offset='+offset)
    if (!Array.isArray(data.workflows)) throw Error('Missing workflows')
    const before = seen.size
    for (const summary of data.workflows) {
      const workflowId = summary?.workflowId
      if (!validId(workflowId) || seen.has(workflowId)) continue
      seen.add(workflowId)
      if (!['completed','partial_failure','succeeded'].includes(summary.status) || withheld(summary)) continue
      const group = sha('recipes/video-v2/'+address.toLowerCase()+'/workflow/'+workflowId+'/'+(summary.updateTime || summary.updatedAt || summary.status))
      await processGroup(group, async () => {
        const {workflow} = await get('/v1/creative-agent/workflows/'+workflowId)
        if (!workflow || workflow.workflowId !== workflowId || withheld(workflow)) return []
        const time = timestamp(workflow.updateTime || workflow.updatedAt || workflow.createTime || workflow.createdAt ||
          summary.updateTime || summary.createTime || summary.createdAt)
        const artifacts = workflow.artifacts?.length ? workflow.artifacts : summary.artifacts || []
        return [...artifacts.map((item,i) => ({
          key:sha('artifact/'+workflowId+'/'+(item.id || '#'+i)), workflowId, time,
          media:kind(item)||jobKind(item), blocked:withheld(item) || withheld(summary.artifacts?.find((x,j)=>item.id?x.id===item.id:j===i)),
          url:async () => outputLink(item)
        })), {workflowId,renderId:'workflow',flow:workflow,summary,time,awaitingArtifacts:!artifacts.length}]
      })
    }
    if (data.next == null) break
    if (!Number.isSafeInteger(data.next) || data.next <= offset || before === seen.size) throw Error('Invalid next page')
    offset = data.next
  }
}

async function hashFile(file, signal) {
  const hash = crypto.createHash('sha256')
  for await (const part of fs.createReadStream(file, {signal})) hash.update(part)
  return hash.digest('hex')
}

function createArchive({dir, read=readAPI, request=storageRequest, interval=15*60*1000,
    catalog=new Map(require('./web/models.json').map(x => [x.id,x.mediaType]))}) {
  const file = path.join(dir,'archive.json'), folder = path.join(dir,'gallery')
  const disk = name => path.join(folder,name)
  const fresh = () => ({files:{}, ids:{}, groups:{}, saved:0, lastSync:0})
  let index = fresh(), unusable = false
  if (fs.existsSync(file)) {
    try {
      index = JSON.parse(fs.readFileSync(file,'utf8'))
      if (!index.files || !index.ids || !index.groups) throw Error()
    } catch {
      unusable = true
      index = fresh()
    }
  }
  function persist() {
    if (unusable) throw Error('Archive index unavailable')
    fs.writeFileSync(file+'.tmp', JSON.stringify(index), {mode:0o600})
    fs.renameSync(file+'.tmp',file)
  }
  const hashes = new Map()
  // Keep anonymous ID and content tombstones after a user removes an import.
  // A later workflow might refer to the same bytes under a different ID.
  function forget(name) {
    const old=index.files[name]
    if (old?.media) (index.removed??={})[old.hash]=true
    if (hashes.get(old?.hash)===name) hashes.delete(old.hash)
    delete index.files[name]
    for (const [key,value] of Object.entries(index.ids)) if (value===name) {
      if (old?.media) index.ids[key]=null
      else delete index.ids[key]
    }
  }
  for (const [name,record] of Object.entries(index.files)) {
    if (allowedFile.test(name) && fs.existsSync(disk(name))) hashes.set(record.hash,name)
    else forget(name)
  }
  const refs=referenceArchive({dir,index,persist,download,hashFile,mimeTypes,request,
    gallery(hash){
      const name=hashes.get(hash)
      if(!name)return
      const stat=fs.lstatSync(disk(name),{throwIfNoEntry:false})
      if(stat?.isFile()&&stat.size===index.files[name]?.size&&stat.mtimeMs===index.files[name]?.mtimeMs)return disk(name)
    }
  })
  function note(name, hash, meta) {
    const {size,mtimeMs} = fs.statSync(disk(name))
    index.files[name] = {...meta,hash,size,mtimeMs}
    hashes.set(hash,name)
  }
  async function scan(signal) {
    const names = fs.readdirSync(folder,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>e.name)
    const known = new Set(names)
    for (const name of Object.keys(index.files)) if (!known.has(name)) forget(name)
    for (const name of names) {
      signal.throwIfAborted()
      if (/^\.takechain-[a-f0-9-]+\.part$/.test(name)) { fs.rmSync(disk(name),{force:true});continue }
      if (!allowedFile.test(name)) continue
      const stat=fs.statSync(disk(name)), record=index.files[name]
      if (record && record.size===stat.size && record.mtimeMs===stat.mtimeMs) {
        hashes.set(record.hash,name)
        continue
      }
      const hash = await hashFile(disk(name), signal)
      if (record?.hash===hash) { note(name,hash,record); continue }
      if (record) forget(name)
      const media = mimeTypes[name.split('.').pop().toLowerCase()].split('/')[0]
      note(name,hash,archiveFile.test(name) ? {time:stat.mtimeMs,media} : {})
    }
    persist()
  }
  // A local render can finish while an account download is in progress.
  // Adopt a matching archive file instead of creating a second gallery entry.
  async function exportLocal(source, name) {
    if (!allowedFile.test(name) || unusable || (!active && !index.verifier && !hashes.size))
      return null
    const hash = await hashFile(source)
    const existing = hashes.get(hash)
    if (existing && fs.existsSync(disk(existing))) {
      delete index.files[existing].media
      persist()
      return existing
    }
    if(refs.link(hash,disk(name)))fs.rmSync(source)
    else fs.renameSync(source,disk(name))
    note(name,hash,{})
    persist()
    return name
  }
  let added=0, skipped=0, failed=0, active, pending, session, timer
  let message = unusable ? 'Archive index unavailable.' : index.verifier ? 'Reconnect in Settings to resume backup.' : 'Backup off.'
  function status() {
    const items = Object.entries(index.files).filter(([,r])=>r.media).map(([file,r])=>({
      file,media:r.media,size:r.size,time:r.time,projectId:r.projectId,workflowId:r.workflowId
    })).sort((a,b)=>b.time-a.time)
    return {enabled:!!index.verifier, needsResume:!!index.verifier&&!session, running:!!active,
      saved:index.saved,referenceCount:refs.count(),recipeCount:refs.recipes.count(),lastSync:index.lastSync,added,skipped,failed,message,items}
  }
  async function sync(key, signal) {
    added=skipped=failed=0
    message='Checking gallery…'
    await scan(signal)
    const get = endpoint => {
      signal.throwIfAborted()
      return read(endpoint,key,signal)
    }
    async function save(item) {
      if (item.blocked || item.noOutput || (item.media && !picture.test(item.media)) || Object.hasOwn(index.ids,item.key)) {
        skipped++
        return
      }
      const url = await item.url()
      if (url===null) { skipped++;return }
      const tmp=disk('.takechain-'+crypto.randomUUID()+'.part')
      try {
        let result
        try {
          result=await download(url,tmp,item.media,signal,request)
        } catch(e) {
          if (!e.expired || !item.refresh) throw e
          const fresh=await item.refresh()
          if (fresh===null) { skipped++;return }
          result=await download(fresh,tmp,item.media,signal,request)
        }
        const {media,ext,hash}=result
        signal.throwIfAborted()
        if (index.removed?.[hash]) {
          index.ids[item.key]=null
          skipped++
          persist()
          return
        }
        let name=hashes.get(hash)
        if (name && fs.existsSync(disk(name))) skipped++
        else {
          name='Takechain-archive-'+hash+'.'+ext
          if(!refs.link(hash,disk(name)))fs.renameSync(tmp,disk(name))
          note(name,hash,{media,time:item.time,projectId:item.projectId,workflowId:item.workflowId})
          added++
          index.saved++
        }
        index.ids[item.key]=name
        persist()
      } finally { fs.rmSync(tmp,{force:true}) }
    }
    const fail = e => {
      signal.throwIfAborted()
      if ([401,403,429].includes(e.status) || e.code==='ENOSPC') throw e
      failed++
    }
    const account=await get('/v1/account/me')
    let address=account.walletAddress||account.account?.walletAddress
    if(!address){
      const profile=await get('/v2/account/me')
      address=profile.walletAddress||profile.account?.walletAddress
    }
    if(!validId(address))throw Error('Missing account')
    const collect=await refs.pass(get,signal,fail,address)
    async function processGroup(id, contents) {
      signal.throwIfAborted()
      const previous=index.groups[id]
      if (previous && previous.every(k=>k.startsWith('ref:')?refs.input(k.slice(4)):Object.hasOwn(index.ids,k))) {skipped+=previous.length; return}
      try {
        const items=await contents(), before=failed, keys=[]
        for (const item of items) {
          signal.throwIfAborted()
          if(item.key){
            try { await save(item) } catch (e) { fail(e) }
            if(Object.hasOwn(index.ids,item.key))keys.push(item.key)
          }
          if(item.renderId&&!item.blocked){
            const name=item.key&&result(item.key)
            try{await collect(item,keys,name&&disk(name))}catch(e){fail(e)}
          }
        }
        if (failed===before && items.length && !items.some(i=>i.listedOnly||i.awaitingArtifacts||i.noOutput&&!i.blocked)) index.groups[id]=keys
      } catch (e) { fail(e) }
    }
    message='Checking recent renders…'
    try { await recent(get,processGroup,catalog,address) } catch(e) { fail(e) }
    message='Checking workflow results…'
    try { await workflows(get,processGroup,address) } catch(e) { fail(e) }
    signal.throwIfAborted()
    index.lastSync=Date.now()
    persist()
    message=failed ? 'Backup incomplete. Unavailable files will be retried on the next sync.' : 'Backup up to date.'
  }
  function start(key) {
    clearTimeout(timer)
    if (active) {
      if (active.key===key && !active.controller.signal.aborted) return
      pending=key
      active.controller.abort()
      return
    }
    const controller=new AbortController()
    active={key,controller}
    sync(key,controller.signal).catch(e=>{
      if (controller.signal.aborted) return
      failed++
      message=[401,403].includes(e.status) ? 'Sogni rejected this key. Check Settings.' :
        e.status===429 ? 'Sogni rate limit reached. Try again later.' :
        e.code==='ENOSPC' ? 'Backup stopped. Free space on the Docker volume.' : 'Backup failed. Check the connection and Docker volume.'
    }).finally(()=>{
      active=null
      if (pending) {
        const next=pending
        pending=null
        start(next)
      } else if (session) {
        timer=setTimeout(()=>start(session),interval)
        timer.unref()
      }
    })
  }
  // A verifier authorizes silent resume after restart. It does not authorize
  // any Sogni requests and cannot be used as a replacement developer key.
  const verify = (key, salt) => crypto.createHmac('sha256',key).update('Takechain backup '+salt).digest('hex')
  function action(name, key) {
    if (name==='status') return status()
    if (unusable) throw Error('Archive index unavailable')
    if (name==='disable') {
      clearTimeout(timer)
      pending=session=null
      active?.controller.abort()
      delete index.verifier
      persist()
      message='Backup off.'
      return status()
    }
    if (!key) throw Error('Enter a Sogni API key.')
    const v=index.verifier
    const match=v && crypto.timingSafeEqual(Buffer.from(v.hash,'hex'),Buffer.from(verify(key,v.salt),'hex'))
    if (name==='resume' && !match || name==='sync' && v && !match)
      throw Object.assign(Error('The saved key does not match the enabled backup. Check Settings.'),{status:409})
    if (name==='enable' || name==='resume') {
      if (session===key) return status()
      const salt=crypto.randomBytes(24).toString('hex')
      index.verifier={salt,hash:verify(key,salt)}
      persist()
      session=key
    } else if (name!=='sync') throw Error('Invalid action')
    start(key)
    return status()
  }
  // Each render has its own index entry, even when deduplication linked it
  // to a different render's bytes. Never guess from the project ID alone.
  function result(source,streamVideo=false) {
    if (unusable || !/^[0-9a-f]{64}$/.test(source)) return
    const name=index.ids[source]
    if (typeof name!=='string' || !allowedFile.test(name)) return
    const record=index.files[name]
    if (!record || record.size<=0 || (streamVideo ? !/\.(mp4|webm|mov)$/i.test(name) : record.size>96*1024**2)) return
    try {
      if (!fs.lstatSync(folder).isDirectory()) return
      const stat=fs.lstatSync(disk(name))
      if (stat.isFile() && stat.size===record.size && stat.mtimeMs===record.mtimeMs) return name
    } catch {} // A gallery file can be removed outside the app.
  }
  return {action, status, exportLocal, result, input:refs.input, manifest:refs.manifest, recipes:refs.recipes.read, projects:refs.projects, link:refs.link}
}

module.exports={createArchive, publicIP, mimeTypes, storage}
