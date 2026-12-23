// One interactive preview. The client can supply only the tested text.
// Neither the user's style image nor a path to external media is accepted.
const {readFile}=require('node:fs/promises')
const {previewText,createStyleTest}=require('./style-test.mjs')

exports.serveStyleTest=async function(req,res,key,Client){
 const size=Number(req.headers['content-length'])
 if(!key?.trim()||!Number.isSafeInteger(size)||size<1||size>4096||
    !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']||'')){
  res.writeHead(400);return res.end()
 }
 let notes
 try{
  const chunks=[]
  for await(const chunk of req)chunks.push(chunk)
  const data=JSON.parse(Buffer.concat(chunks).toString('utf8'))
  if(!data||Object.keys(data).length!==1)throw Error()
  if(Object.hasOwn(data,'notes')&&typeof data.notes!=='string')throw Error()
  notes=data.notes??data
  previewText(notes)
 }catch{
  res.writeHead(400);return res.end()
 }
 try{
  const stock=await readFile('web/style-stock.webp')
  const blob=await createStyleTest(Client,key,notes,stock,()=>!res.destroyed,req.headers['x-takechain-filter']==='off')
  const bytes=Buffer.from(await blob.arrayBuffer())
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length})
  res.end(bytes)
 }catch{
  if(!res.destroyed){res.writeHead(502);res.end()}
 }
}
