import {test} from 'node:test'
import assert from 'node:assert/strict'
import {deflateSync} from 'node:zlib'
import {readMetadata} from '../history-metadata.js'

const pack=(...parts)=>Buffer.concat(parts.map(p=>Buffer.isBuffer(p)?p:Buffer.from(p)))
function size(n,little=false){
 const b=Buffer.alloc(4)
 if(little)b.writeUInt32LE(n)
 else b.writeUInt32BE(n)
 return b
}
const file=(...parts)=>new Blob(parts)
const chunk=(key,data)=>pack(size(data.length),key,data,Buffer.alloc(4))
const png=(...chunks)=>file(Buffer.from('89504e470d0a1a0a','hex'),...chunks,chunk('IEND',''))
const atom=(kind,...parts)=>{
 const data=pack(...parts)
 return pack(size(data.length+8),Buffer.from(kind,'latin1'),data)
}
function comment(note){
 const data=pack('ASCII\0\0\0',note)
 const entry=Buffer.alloc(18)
 entry.writeUInt16LE(1)
 entry.writeUInt16LE(0x9286,2)
 entry.writeUInt16LE(7,4)
 entry.writeUInt32LE(data.length,6)
 entry.writeUInt32LE(44,10)
 return pack('Exif\0\0II*\0',size(8,true),[1,0,0x69,0x87,4,0],size(1,true),size(26,true),size(0),entry,data)
}
function jpeg(marker,bytes){
 const len=bytes.length+2
 return file(new Uint8Array([255,216,255,marker,len>>8,len&255]),bytes,new Uint8Array([255,217]))
}

test('PNG Sogni JSON, compressed and international text. Ignore non-settings, links and billing',async()=>{
 const data=Buffer.from(JSON.stringify({sogni:{params:{positivePrompt:'Alpenglow 🌄',negative_prompt:'haze',
  model:{id:'qwen_image_edit_2511_fp8'},cfgScale:4.25,seedUsed:0,stepCount:28,
  contextImages:['https://example.org/secret'],apiKey:'no',billingMode:'tokens',numberOfMedia:30,
  controlNet:{name:'depth',strength:.8,preserveAudio:true,image:'https://example.org/secret'}}}}))
 for(const note of [
  chunk('tEXt',pack('Sogni\0',data)),
  chunk('iTXt',pack('parameters\0\0\0en\0description\0',data)),
  chunk('iTXt',pack('parameters\0\x01\0\0\0',deflateSync(data))),
  chunk('zTXt',pack('Comment\0\0',deflateSync(data)))
 ]){
  const out=await readMetadata(png(note))
  assert.deepEqual(out,{positivePrompt:'Alpenglow 🌄',negativePrompt:'haze',modelId:'qwen_image_edit_2511_fp8',
   guidance:4.25,seed:0,steps:28,controlNet:{name:'depth',strength:.8,preserveAudio:true}})
 }
})

test('ComfyUI sampler links point to the right prompts and dimensions',async()=>{
 const graph={1:{inputs:{text:'unrelated text'}},3:{class_type:'KSampler',inputs:{
  positive:['5',0],negative:['6',0],latent_image:['7',0],seed:42,steps:30,cfg:4.5,sampler_name:'euler'}},
  5:{inputs:{text:'silver trees'}},6:{inputs:{text:'pink'}},7:{inputs:{width:768,height:1024}}}
 const out=await readMetadata(png(chunk('tEXt',pack('prompt\0',JSON.stringify(graph)))))
 assert.deepEqual(out,{positivePrompt:'silver trees',negativePrompt:'pink',width:768,height:1024,seed:42,steps:30,guidance:4.5,sampler:'euler'})
})

test('JPEG EXIF UserComment, PNG eXIf and WEBP EXIF restore multiline generation parameters',async()=>{
 const payload=comment('First line\nSecond line\nNegative prompt: soft\nSteps: 28, CFG scale: 6.5, Size: 768x1024, Seed: 42')
 const webp=pack('WEBP','EXIF',size(payload.length,true),payload)
 for(const input of [jpeg(0xe1,payload),png(chunk('eXIf',payload.subarray(6))),file('RIFF',size(webp.length,true),webp)]){
  assert.deepEqual(await readMetadata(input),{
   positivePrompt:'First line\nSecond line',negativePrompt:'soft',steps:28,guidance:6.5,width:768,height:1024,seed:42})
 }
})

test('JPEG XMP and COM only return generation values',async()=>{
 const xml=Buffer.from('http://ns.adobe.com/xap/1.0/\0<rdf:Description sogni:positivePrompt="Sun &amp; moon" sogni:seed="12"/>')
 assert.deepEqual(await readMetadata(jpeg(0xe1,xml)),{positivePrompt:'Sun & moon',seed:12})
 assert.deepEqual(await readMetadata(jpeg(0xfe,Buffer.from('{"prompt":"blue","referenceImage":"https://invalid.test"}'))),{positivePrompt:'blue'})
})

test('MP4 iTunes and indexed mdta, skipping the media payload even for a large mdat',async()=>{
 const comment=atom('data',size(1),size(0),'{"params":{"prompt":"Aerial sweep","frames":362,"fps":24}}')
 const key='com.sogni.generation'
 const keys=atom('keys',size(0),size(1),size(key.length+8),'mdta',key)
 for(const tags of [
  atom('meta',size(0),atom('ilst',atom('©cmt',comment))),
  atom('meta',size(0),keys,atom('ilst',atom('\0\0\0\x01',comment))),
  atom('meta',size(0),atom('ilst',atom('----',atom('name',size(0),'parameters'),comment)))
 ]){
  const blob=file(atom('ftyp','isom'),atom('mdat',Buffer.alloc(3*1024*1024)),atom('moov',atom('udta',tags)))
  assert.deepEqual(await readMetadata(blob),{positivePrompt:'Aerial sweep',frames:362,fps:24})
 }
})

test('Unsupported files, truncated blocks, oversized text, unsafe settings and misleading image captions',async()=>{
 const bad=chunk('zTXt',pack('prompt\0\0',deflateSync(Buffer.alloc(600000,65))))
 const unknown=chunk('tEXt',pack('Description\0','Camera description'))
 const invalid=chunk('tEXt',pack('Sogni\0','{"__proto__":{"seed":123},"apiKey":"private","seed":-3,"width":1e50,"positivePrompt":["bad"]}'))
 for(const f of [null,file('not an image'),png(bad,unknown,invalid),png(pack(size(1e7),'tEXt','tiny')),
                 jpeg(0xe1,Buffer.from('Exif\0\0II*\0'))]){
  assert.deepEqual(await readMetadata(f),{})
 }
 assert.equal(Object.prototype.seed,undefined)
 assert.deepEqual(await readMetadata(png(bad,chunk('tEXt',pack('Prompt\0','keep valid note')))),{positivePrompt:'keep valid note'})
})

test('Sogni wire payload recovers keyFrames settings and interprets starting-image influence',async()=>{
 const data={jobRequest:{keyFrames:[{modelID:'qwen_image_edit_2511_fp8',positivePrompt:'A quiet river',
  scheduler:'legacy',comfyScheduler:'simple',comfySampler:'euler',hasStartingImage:true,strength:.7,hasContextImage1:true,hasContextImage2:'https://invalid.test',
  loras:['portrait'],loraStrengths:[.5],disableSafety:true,contextImages:['@image1']}],numberOfImages:10}}
 const out=await readMetadata(png(chunk('tEXt',pack('sogni\0',JSON.stringify(data)))))
 assert.deepEqual(out,{positivePrompt:'A quiet river',modelId:'qwen_image_edit_2511_fp8',startingImageStrength:.3,hasStartingImage:true,hasContextImage1:true,
  sampler:'euler',scheduler:'simple',loras:['portrait'],loraStrengths:[.5]})
})

test('worker input counts, frame timing and ratio survive without importing embedded URLs',async()=>{
 const saved={aspectRatio:'9:16',upscaleResolution:1080,keyframeFrameIndices:[8,74],hasKeyframeImage1:true,
  hasKeyframeImage2:true,hasReferenceImage2:true,contextImageCount:2,referenceAudioCount:1,
  hasReferenceImage1:'https://blocked.example/x',referenceVideoCount:9,keyframes:[{frameIndex:8,image:'unsafe'}]}
 const out=await readMetadata(png(chunk('tEXt',pack('Sogni\0',JSON.stringify(saved)))))
 assert.deepEqual(out,{ratio:'9:16',upscaleResolution:1080,keyframeFrameIndices:[8,74],hasKeyframeImage1:true,
  hasKeyframeImage2:true,hasReferenceImage2:true,contextImageCount:2,referenceAudioCount:1})
})
