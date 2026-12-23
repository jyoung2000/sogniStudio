import {projectIndex} from './local-data.js'
import {sanitizeHistory} from './workspace-codec.cjs'
import {phoneArchive} from './workspace-archive.cjs'

// Only Takechain's own published backups are considered. Never list other
// phone albums, read private reference backups or send MediaStore handles.
let cached=[],last=0
export async function phoneBackups(){
 if(!window.Takechain?.archive)return []
 if(Date.now()-last<30000)return cached
 const list=[],seen=new Set()
 let offset=0
 do{
  const page=JSON.parse(Takechain.archive(offset?'list:'+offset:'list'))
  for(const row of page.items||[]){
   const j=phoneArchive(row)
   if(j&&!seen.has(j.uid)){list.push(j);seen.add(j.uid)}
  }
  if(!Number.isSafeInteger(page.next)||page.next<=offset)break
  offset=page.next
  await new Promise(resolve=>setTimeout(resolve,0))
 }while(true)
 cached=list;last=Date.now()
 return list
}

export function historyExchange(current,show){
 let target='',sent=new Map()
 return async(hub,request)=>{
  const {wallet,epoch}=current()
  if(!wallet)return
  const valid=()=>epoch===current().epoch&&wallet===current().wallet
  const index=await projectIndex(wallet),scope=index.scope
  if(target!==hub+scope){target=hub+scope;sent=new Map()}
  const local=new Map(),batches=[]
  let batch=[],bytes=0
  for(const row of await index.list()){
   const entry=sanitizeHistory(row)
   if(!entry)continue
   local.set(entry.id,entry)
   const value=JSON.stringify(entry)
   if(sent.get(entry.id)===value)continue
   bytes+=new TextEncoder().encode(value).length
   if(bytes>400*1024||batch.length===50){
    batches.push(batch);batch=[];bytes=value.length*3
   }
   batch.push(entry)
  }
  batches.push(batch)
  const exchange=(rows,offset)=>request('workspace-history',{scope,rows,offset})
  let page
  for(const rows of batches){
   if(!valid())return
   page=await exchange(rows,0)
   if(!valid())return
   for(const row of rows)sent.set(row.id,JSON.stringify(row))
  }
  let offset=0
  for(;;){
   if(!valid())return
   if(!Array.isArray(page.rows))throw Error('History sync is unavailable.')
   const added=[]
   for(const row of page.rows){
    const entry=sanitizeHistory(row)
    if(!entry||local.has(entry.id))continue
    local.set(entry.id,entry)
    added.push(entry)
   }
   if(added.length){
    await index.importMissing(added)
    if(!valid())return
    for(const row of added)sent.set(row.id,JSON.stringify(row))
    show(added)
   }
   if(!page.more)return
   if(!page.rows.length)throw Error('Incomplete history sync.')
   offset+=page.rows.length
   page=await exchange([],offset)
  }
 }
}
