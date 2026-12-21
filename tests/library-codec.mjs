// node --test tests/library-codec.mjs (Node 22+, offline)
import test from 'node:test'
import assert from 'node:assert/strict'
import {encodeEntry,decodeEntry} from '../library-codec.js'

const id='0f95c002-ec7d-410d-a231-11819b3b35ec'
const local={id:'PRIVATE-id',nameKey:'PRIVATE-index',handleKey:'PRIVATE-handle',revision:'PRIVATE-rev',
  updated:123456789,sync:{key:'PRIVATE-key'},apiKey:'PRIVATE-token',files:['PRIVATE-file']}
const style={preset:'film',notes:' Amber highlights\n  Teal sea',strength:'Bold'}
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAAACXBIWXMAAAABAAAAAQBPJcTWAAAAFUlEQVR4nGNgYPhHIhrVMKph2GoAAAvM/gFuVngMAAAAAElFTkSuQmCC','base64')
const jpeg=Buffer.from('/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYxLjE5LjEwMQD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABMAAEBAAAAAAAAAAAAAAAAAAAABgEBAQAAAAAAAAAAAAAAAAAABgcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCLAFF/f//Z','base64')
function wav(seconds){
  const buf=Buffer.alloc(44+64000*seconds)
  buf.write('RIFF')
  buf.writeUInt32LE(buf.length-8,4)
  buf.write('WAVEfmt ',8)
  buf.writeUInt32LE(16,16)
  buf.writeUInt16LE(1,20)
  buf.writeUInt16LE(1,22)
  buf.writeUInt32LE(32000,24)
  buf.writeUInt32LE(64000,28)
  buf.writeUInt16LE(2,32)
  buf.writeUInt16LE(16,34)
  buf.write('data',36)
  buf.writeUInt32LE(buf.length-44,40)
  buf.writeInt16LE(121,44)
  return buf
}
const file=(bytes,type)=>new File([bytes],'PRIVATE-picker-path',{type})
const profile={name:'Nova',handle:'Nova_A',aliases:'N',relationship:'Navigator',description:'Torso\nVisor',
  wardrobe:'Blue',personality:'Shy',backstory:'From the coast',voiceNotes:'Quiet',
  photos:[file(jpeg,'image/jpeg'),file(png,'image/png')],sheet:file(png,'image/png'),
  voice:file(wav(.125),'audio/wav'),voiceSeconds:.125}
async function metadata(blob){
  const prefix=Buffer.from(await blob.slice(0,8).arrayBuffer())
  assert.equal(prefix.toString('ascii',0,4),'TCL1')
  const end=8+prefix.readUInt32BE(4)
  const content=await blob.slice(8,end).text()
  assert.doesNotMatch(content,/PRIVATE|123456789|"id"|"revision"|"updated"|nameKey|handleKey/)
  return {prefix,data:JSON.parse(content),tail:blob.slice(end)}
}
async function change(blob,mutate){
  const {prefix,data,tail}=await metadata(blob)
  mutate(data)
  const json=Buffer.from(JSON.stringify(data))
  prefix.writeUInt32BE(json.length,4)
  return new Blob([prefix,json,tail])
}

test('wire schema omits local metadata and reconstructs indexed names and pins',async()=>{
  const row={kind:'style',name:'E\u0301cume',pinned:true,payload:style}
  const blob=await encodeEntry('style',{...row,...local,payload:{...style,...local}})
  assert.deepEqual((await metadata(blob)).data,row)
  assert.deepEqual(await decodeEntry('style',id,blob),{...row,id,nameKey:'écume'})
  const custom={...row,payload:{preset:'none',strength:'Subtle',notes:'Soft violet dusk'}}
  const round=await decodeEntry('style',id,await encodeEntry('style',custom))
  assert.deepEqual(round.payload,custom.payload)
  const edited={...row,payload:{...style,basePrompt:'High contrast on pearl paper.'}}
  assert.deepEqual((await decodeEntry('style',id,await encodeEntry('style',edited))).payload,edited.payload)
  await assert.rejects(encodeEntry('style',{...row,payload:{...style,basePrompt:'@private'}}))
})
test('full ten-minute script with exact text, empty shots, continuity and named look',async()=>{
  const shots=['  Enter @Nova.\n🏝️',...Array(38).fill(''),'End at the pier.']
  const payload={media:'video',duration:600,shots,identity:'Same coat.\n',style:{...style,customName:'Ocean'}}
  const row={kind:'prompt',name:'Arrival',pinned:false,payload}
  const blob=await encodeEntry('prompt',{...row,...local,
    payload:{...payload,...local,style:{...payload.style,...local}}})
  assert.deepEqual((await metadata(blob)).data,row)
  const decoded=await decodeEntry('prompt',id,blob)
  assert.deepEqual(decoded,{...row,id,nameKey:'arrival'})
  for(const media of ['image','audio','video','workflow','model','text']){
    const single={...row,payload:{media,shots:['Sketch']}}
    assert.deepEqual(await decodeEntry('prompt',id,await encodeEntry('prompt',single)),{...single,id,nameKey:'arrival'})
  }
})
test('one brief across all video renders round-trips without hidden shot text',async()=>{
  const payload={media:'video',duration:60,promptMode:'whole',shots:['Boat crossing','','',''],identity:'Blue sail'}
  const row={kind:'prompt',name:'Crossing',payload,pinned:false}
  const blob=await encodeEntry('prompt',row)
  assert.deepEqual((await decodeEntry('prompt',id,blob)).payload,payload)
  for(const bad of [{shots:['Boat','','secret','']},{shots:['Boat']},{duration:undefined,shots:['Boat']}]){
    await assert.rejects(encodeEntry('prompt',{...row,payload:{...payload,...bad}}))
  }
  const altered=await change(blob,data=>data.payload.shots[1]='secret')
  await assert.rejects(decodeEntry('prompt',id,altered))
})
test('persona photos, cover order, sheet, voice and timing survive with safe filenames',async()=>{
  const blob=await encodeEntry('persona',{...profile,...local})
  const {data,tail}=await metadata(blob)
  assert.equal(data.kind,'persona')
  assert.equal(tail.size,jpeg.length+png.length*2+profile.voice.size)
  const {photos,sheet,voice,...actual}=await decodeEntry('persona',id,blob)
  const {photos:original,sheet:origSheet,voice:origVoice,...expected}=profile
  assert.deepEqual(actual,{...expected,id,handleKey:'nova_a'})
  const files=[...photos,sheet,voice]
  assert.deepEqual(files.map(f=>f.name),['portrait.jpg','portrait.png','sheet.png','voice.wav'])
  for(const [i,f] of [...original,origSheet,origVoice].entries()){
    assert.equal(files[i].type,f.type)
    assert.deepEqual(await files[i].arrayBuffer(),await f.arrayBuffer())
  }
  const again=await encodeEntry('persona',{...actual,photos,sheet,voice})
  assert.deepEqual(await blob.arrayBuffer(),await again.arrayBuffer())
  const sheetOnly={...profile,photos:[],voice:null,voiceSeconds:0}
  const reduced=await decodeEntry('persona',id,await encodeEntry('persona',sheetOnly))
  assert.deepEqual(reduced.photos,[])
  assert.equal(reduced.voice,null)
  assert.equal(reduced.voiceSeconds,0)
  assert.equal(reduced.sheet.name,'sheet.png')
})
test('rejects invalid prompt shape, style references, blank names, types and sizes',async()=>{
  const row={name:'Scene',pinned:false}
  const payload={media:'video',duration:15,shots:['Scene']}
  for(const bad of [{shots:[]},{shots:['   ']},{shots:[1]},{duration:16},
    {duration:601},{duration:600,shots:Array(41).fill('x')},{duration:4},{media:'xml'},
    {identity:'a'.repeat(32769)},{style:{...style,notes:'@Nova'}},{style:{...style,preset:'unknown'}}]){
    await assert.rejects(encodeEntry('prompt',{...row,payload:{...payload,...bad}}))
  }
  for(const bad of [{name:' '},{pinned:'no'},{payload:{...style,strength:'extreme'}},
    {payload:{...style,notes:'x'.repeat(601)}},{payload:{...style,preset:'none',notes:''}}]){
    await assert.rejects(encodeEntry('style',{...row,payload:style,...bad}))
  }
  for(const bad of [{handle:'audio1'},{handle:'@invalid'},{handle:'!'}, {photos:[],sheet:null},
    {photos:Array(9).fill(profile.photos[0])},{voiceSeconds:.11},{voice:null},
    {photos:[file(png,'text/html')]},{photos:[file(jpeg,'image/png')]}]){
    await assert.rejects(encodeEntry('persona',{...profile,...bad}))
  }
})
test('rejects unexpected metadata, kind substitution, malformed binary and out-of-range media',async()=>{
  const blob=await encodeEntry('persona',profile)
  for(const bad of [new Blob(),new Blob([new Uint8Array(32)]),blob.slice(0,-1),
    new Blob([blob,'appended']),new Blob([blob.slice(0,4),new Uint8Array(4).fill(255),blob.slice(8)])]){
    await assert.rejects(decodeEntry('persona',id,bad))
  }
  await assert.rejects(decodeEntry('persona','../id',blob))
  await assert.rejects(decodeEntry('prompt',id,blob))
  for(const mutate of [d=>d.handle='video9',d=>d.id=id,d=>d.revision='stale',d=>d.name='',
    d=>d.voiceSeconds=16,d=>d.voiceSeconds=.2,d=>d.voice.type='audio/mp3',
    d=>d.photos[0].size=-1,d=>d.photos[1].size=99e9,d=>d.photos[0].type='image/svg+xml',
    d=>d.sheet.filename='bad.png',d=>d.backstory='x'.repeat(2001)]){
    await assert.rejects(decodeEntry('persona',id,await change(blob,mutate)))
  }
  const bytes=Buffer.from(await blob.arrayBuffer())
  const start=8+bytes.readUInt32BE(4)
  for(const at of [start,start+jpeg.length+16,bytes.length-profile.voice.size+20]){
    const bad=Buffer.from(bytes)
    bad[at]^=255
    await assert.rejects(decodeEntry('persona',id,new Blob([bad])))
  }
})
