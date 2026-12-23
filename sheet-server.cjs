// Interactive previews don't run other queued work or leave the user's
// unsaved photos, prompts or rejected candidates in the Docker volume.
const {createSheet}=require('./character-sheet.mjs')
exports.serveSheet=async function(req,res,key,Client){
 const size=Number(req.headers['content-length'])
 if(!key||!Number.isSafeInteger(size)||size<1||size>64*1024**2||
    !/^multipart\/form-data;/i.test(req.headers['content-type']||'')){
  res.writeHead(400);return res.end()
 }
 try{
  const form=await new Request('http://localhost/sheet',{method:'POST',headers:{'content-type':req.headers['content-type']},body:req,duplex:'half'}).formData()
  const photos=form.getAll('photo'),data=form.get('profile')
  if(!photos.length||photos.length>3||photos.some(f=>!f.size||!['image/jpeg','image/png','image/webp'].includes(f.type))||
     typeof data!=='string'||data.length>18000)throw Error()
  const buffers=await Promise.all(photos.map(async f=>Buffer.from(await f.arrayBuffer())))
  const blob=await createSheet(Client,key,JSON.parse(data),buffers,()=>!res.destroyed,req.headers['x-takechain-filter']==='off')
  const bytes=Buffer.from(await blob.arrayBuffer())
  res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':bytes.length})
  res.end(bytes)
 }catch{
  // SDK errors may include signed media URLs. Do not relay or log them.
  res.writeHead(502);res.end()
 }
}
