import test from 'node:test'
import assert from 'node:assert/strict'
import {selection,recoverSelection} from '../queue-recovery.mjs'
const token='demo-run',key='test-key'
const job={uid:'B',state:'Interrupted',files:[],completed:0,shots:['one','two'],pendingSubmission:true,projectId:'id',projectShot:0}
const idle={...job,uid:'A',state:'Waiting',pendingSubmission:false,projectId:null}
const saved=await selection(token,[job],key,true,true)
const check=(row,info=saved)=>recoverSelection(info,token,[idle,row],key,true)
test('only the originally approved jobs recover, including a partially stitched video',async()=>{
 assert.doesNotMatch(JSON.stringify(saved),/test-key|one|two/)
 assert.deepEqual(await check(job),[job])
 const partial={...job,completed:1,files:['movie'],pendingSubmission:false,projectId:null}
 assert.deepEqual(await check(partial),[partial])
 assert.deepEqual(await check({...job,mode:'workflow',remote:'workflow',projectId:null}).then(list=>list.map(j=>j.uid)),['B'])
})
test('no automatic submission after an ambiguous interruption, changed key, policy, pause or missing clip',async()=>{
 for(const changes of [{projectId:null},{projectShot:1},{completed:1},{approval:{}},{state:'Paused'},{state:'Stopped'},{uid:'unknown'}])
  await assert.rejects(check({...job,...changes}))
 for(const [run,k,flag] of [['other',key,true],[token,'other',true],[token,'',true],[token,key,false]])
  await assert.rejects(recoverSelection(saved,run,[job],k,flag))
 await assert.rejects(check(job,await selection(token,[job],'',true,true)))
 await assert.rejects(check(job,null))
})
test('a canceled job cannot restart even if an earlier Android selection still contains its ID',async()=>{
 const canceled={...job,state:'Canceled',projectId:null,approval:{},pendingSubmission:true}
 assert.deepEqual((await selection(token,[idle,canceled],key,false,true)).ids,['A'])
 const [row]=await check(canceled)
 assert.equal(row.state,'Canceled')
})
