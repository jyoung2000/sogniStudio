import test from 'node:test'
import assert from 'node:assert/strict'
import {shotPlan} from '../engine.mjs'
import {guideBoard,guidePosition,localRemake,remakeBrief} from '../remake.mjs'
import {shotSpec,resultURL} from '../ltx-shot.mjs'
import {shotEdit} from '../ltx-server.cjs'

const point=(time,caption='Use a copper coat')=>({time,caption,file:{size:12,private:'do not send'}})
test('map source times to the real H3 shot plan and reserve edge frames',()=>{
 const plan=shotPlan(17)
 const board=guideBoard([point(19.99),point(3),point(12),point(13)],3,plan)
 assert.deepEqual(board.map(p=>[p.clip,p.frameIndex]),[[0,1],[1,2],[1,24],[1,190]])
 assert.throws(()=>guideBoard([point(3),point(3.01)],3,plan),/same frame/)
 for(const time of [NaN,2,20])assert.throws(()=>guidePosition(time,3,plan))
 for(let n=5;n<=600;n++){
  const lengths=shotPlan(n),last=guidePosition(6+n-.01,6,lengths)
  assert.equal(last.clip,lengths.length-1)
  assert.equal(last.frameIndex,lengths.at(-1)*24-2)
 }
 const opts={board,look:point(1).file,preserve:['subject','layout','look','motion'],start:3,duration:17}
 const spec=remakeBrief(opts,plan)
 assert.equal(spec.editedFrames[2].movieTime,10)
 assert.equal(spec.preserve.length,3)
 assert.ok(!JSON.stringify(spec).includes('private'))
 const movie=localRemake({media:'video',seconds:19.8},opts,plan)
 assert.match(movie.shots[1],/12s to 19.8s.*Hold/)
 assert.match(movie.identity,/copper coat/)
 const image=localRemake({media:'image'},{...opts,board:[]},[])
 assert.match(image.shots[0],/only the rendering technique/)
})

test('LTX preserves the first frame, uses clip-local seconds and rejects invalid selections',()=>{
 const input={start:3,seconds:10,sourceSeconds:13,points:[point(3),point(7.5),point(12.999)],direction:'Use a copper coat'}
 const spec=shotSpec(input,1)
 assert.deepEqual(spec.frames.map(f=>f.time),[0,4.5,239/24])
 assert.equal(spec.prompt,input.direction)
 for(const change of [{points:[]},{points:[point(3),point(3.001)]},{points:[point(13)]},{look:true},
                       {seconds:11},{start:3.1},{sourceSeconds:12},{points:[point(-1)]}])
  assert.throws(()=>shotSpec({...input,...change},1))
 assert.throws(()=>shotSpec(input,1.6))
 for(const u of ['javascript:alert(1)','http://example.com','https://key@example.com'])assert.throws(()=>resultURL(u))
 assert.equal(resultURL('https://result.test/movie.mp4'),'https://result.test/movie.mp4')
})

test('Docker Shot Edit forwards only approved data to the fixed route, never exposes keys or bills in unlimited mode',async t=>{
 const calls=[],token='12345678-1234-1234-1234-123456789012'
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls.push({url,options})
  return Response.json({id:'job1',ignored:'secret',status:'completed',result:{video_url:'https://result.test/movie.mp4',private:'secret'}})
 })
 const frame={image_uri:'data:image/jpeg;base64,AAAA',time:0,ignored:'secret'}
 const body={video_uri:'data:video/mp4;base64,AAAA',prompt:'Edit.',keyframes:[frame],edit_strength:1,ignored:'secret'}
 async function send(patch={},limited=false,extra={}){
  const req={headers:{'x-ltx-key':'demo-secret','idempotency-key':token,...extra}}
  const res={writeHead(code,headers){this.code=code;assert.equal(headers['Cache-Control'],'no-store')},end(data){assert.ok(!data.includes('secret'))}}
  await shotEdit(req,res,async()=>({...body,...patch}),()=>limited)
  return res.code
 }
 assert.equal(await send({},true),403)
 assert.equal(await send({video_uri:'https://example.com'}),400)
 assert.equal(await send({keyframes:[frame,frame]}),400)
 assert.equal(await send({keyframes:[{...frame,time:-1}]}),400)
 assert.equal(await send({},false,{'x-ltx-job':'../unauthorized'}),400)
 assert.equal(calls.length,0)
 assert.equal(await send(),202)
 assert.equal(calls[0].url,'https://api.ltx.io/v2/video-shot-edit')
 assert.equal(calls[0].options.headers.Authorization,'Bearer demo-secret')
 assert.equal(calls[0].options.headers['Idempotency-Key'],token)
 assert.ok(!calls[0].options.body.includes('secret'))
 assert.equal(calls[0].options.redirect,'error')
 assert.equal(await send({},true,{'x-ltx-job':'job1'}),200)
 assert.equal(calls[1].url,calls[0].url+'/job1')
 assert.equal(calls[1].options.method,'GET')
 assert.equal(calls[1].options.body,undefined)
})
