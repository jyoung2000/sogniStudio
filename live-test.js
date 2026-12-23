import {filterOff} from './content-filter.mjs'
import {openHosted,writer,h3} from './hosted-mcp.mjs'
import {hostedRead} from './transport.js'
import {writeShots} from './screenwriter.js'
import {sequenceRequest} from './engine.mjs'
import {directorNotes} from './storyboard.mjs'

const brief='One continuous tabletop shot. A red marble rolls from left to right down a wooden ramp, strikes a small brass bell once and settles beside it. Hold the final pose. One clear chime on contact. No music or dialogue.'
const direction={mode:'Studio',creativity:'Faithful',camera:'Locked off',action:'Precise physical contact',identity:'Preserve shape and color',continuity:'Single continuous take',reference:'By assigned role',dialogue:'No speech'}
export function setupLiveTest({account,protection,lock,blocked,submit}){
 const $=id=>document.getElementById(id)
 const show=text=>$('mcpStatus').textContent=text
 const run=render=>lock(async()=>{
  const key=account.savedKey()
  const guard=()=>{
   if(!key||account.savedKey()!==key||account.value()!==key)throw Error('Save your developer key on this device first.')
   if(blocked())throw Error('Wait for the current batch or preview to finish.')
   if(!protection.enabled()||protection.writing())throw Error('Turn on Unlimited only above and wait for it to save.')
  }
  try{
   guard()
   if(render&&!confirm('Send a fixed marble-and-bell scene to DeepSeek V4 Flash Vision for two writing passes, then run one 8-second FastH3 clip if Unlimited coverage is confirmed? This uses plan capacity. Your draft and other queued jobs stay untouched.'))return
   $('mcpScript').textContent=''
   show('Verifying your Unlimited plan…')
   await protection.verify(key)
   guard()
   protection.check({mode:'single',media:'text',model:writer})
   protection.check({mode:'sequence',media:'video',model:h3})
   show('Checking the saved key with hosted MCP…')
   const quote=await openHosted((rpc,session,version)=>{
    guard()
    return hostedRead(key,rpc,session,version)
   })
   let shots=[brief]
   if(render){
    guard()
    show('MCP connected. Writing the test scene with DeepSeek Vision…')
    shots=await writeShots({apiKey:key,model:writer,targetModel:h3,shots,durations:[8],segments:[8],media:'video',
     treatment:'whole',workflow:'Text to video',aspectRatio:'16:9',style:'Cinematic',
     director:{mode:'Studio',notes:directorNotes(direction),temperature:.16},
     beforeCritic:()=>{guard();show('Checking motion and continuity…')}})
    guard()
    $('mcpScript').textContent=shots[0]
   }
   const job={mode:'sequence',media:'video',model:h3,videoResolution:'768',promptMode:'whole',
    shots,duration:8,refs:[],identity:'',params:{},files:[],pin:false,disableNSFWFilter:filterOff(),paid:false,
    direction,assistantModel:writer,created:Date.now(),uid:crypto.randomUUID(),batchId:crypto.randomUUID(),
    completed:0,state:'Waiting',screenwriterTest:true}
   show('Checking the exact eight-second H3 quote…')
   await quote({...await sequenceRequest(job,0),disableNSFWFilter:job.disableNSFWFilter})
   guard()
   if(!render)return show('Connected. The sample H3 quote is covered by Unlimited. No writing or video requested.')
   await protection.verify(key)
   guard()
   show('Unlimited quote confirmed. Check Queue for render progress and Gallery for the finished video.')
   await submit(job,key)
  }catch(e){
   const msg=String(e.message||e).replaceAll(key||'\0','[hidden]').replace(/https?:\/\/\S+/g,'[link]').slice(0,230)
   show(msg)
   throw Error(msg)
  }
 })
 $('checkMcp').onclick=()=>run(false)
 $('runH3Test').onclick=()=>run(true)
}
