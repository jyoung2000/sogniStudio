"""Submit through the bundled Android SDK and recover after a missing completion event."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from pathlib import Path
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

WEB=Path(__file__).resolve().parents[1]/'web'
BRIDGE = """
window.log=[]
window.sent=JSON.parse(localStorage.getItem('sent')||'[]')
window.recovering=!!localStorage.getItem('session')
window.finished=[]
window.saved=JSON.parse(localStorage.getItem('saved')||'[]')
let elapsed=0
const wall=Date.now,monotonic=performance.now.bind(performance)
Date.now=()=>wall()+elapsed
Object.defineProperty(performance,'now',{value:()=>monotonic()+elapsed})

const schedule=window.setTimeout.bind(window)
// Browser status timers never fire. Simulate just the native service pulse.
window.setTimeout=(cb,ms,...args)=>ms===25000?0:schedule(cb,ms,...args)
window.Takechain={
 loadApiKey:()=> 'demo',saveApiKey:()=>true,forgetApiKey:()=>true,
 beginQueue(id){window.runId=id;return true},
 armQueue(id){if(id!==runId)throw Error('Unexpected run');localStorage.setItem('session',id);return true},
 recoverQueue(){return recovering?localStorage.getItem('session'):''},
 endQueue(id,message){
  if(localStorage.getItem('session')!==id)throw Error('Wrong service token')
  localStorage.removeItem('session')
  finished.push(message)
 },
 archive:()=>'{"enabled":false,"items":[]}',
 background(){},progress(message){log.push(message)},start(name){saved.push(name);localStorage.setItem('saved',JSON.stringify(saved))},write(){},finish(){},close(){},
 connect(id,url,key){
  log.push(new URL(url).hostname)
  schedule(()=>{
   tcEvent(id,'open','')
   tcEvent(id,'message',JSON.stringify({type:'authenticated',data:btoa('{}')}))
  },10)
 },
 send(id,data){
  const packet=JSON.parse(data)
  if(packet.type==='jobRequest'){
   sent.push(JSON.parse(atob(packet.data)))
   localStorage.setItem('sent',JSON.stringify(sent))
   localStorage.setItem('model',document.querySelector('#model').value)
   if(recovering||sent.length===1)schedule(()=>{
    elapsed+=30000
    window.tcQueuePulse()
    window.tcQueuePulse()
   },400)
  }
 },
 rest(id,url,method,key){
  const u=new URL(url),path=u.pathname
  log.push(path)
  const range={min:32,max:4096,default:768,step:32}
  const model=localStorage.getItem('model')||document.querySelector('#model').value
  const data={
    '/v1/account/me':{walletAddress:'0x'+'1'.repeat(40)},
    '/v2/account/me':{walletAddress:'0x'+'1'.repeat(40)},
    '/api/v1/artist/projects/sync':{},
    '/api/v1/models/list':[{id:model,type:'video',tier:'mock'}],
    '/api/v2/models/tiers':{mock:{type:'video',width:range,height:range}}
  }[path]
  let result=path.startsWith('/api/')?data:{status:'success',data}
  if(path.startsWith('/v2/projects/')&&sent.some(item=>item.jobID===path.split('/').pop())){
   result={status:'success',data:{project:{id:path.split('/').pop(),model:{id:model,type:'video'},
    status:'completed',finished:true,completedWorkerJobs:[{id:'out',status:'jobCompleted',
    resultUrl:'https://storage.test/finished.mp4',seedUsed:71}]}}}
  }
  schedule(()=>tcResponse(id,result?200:404,btoa(JSON.stringify(result||{}))),5)
 }
}
"""
class Static(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass

# Serve the real bundled encoder without marshalling a 32 MiB wasm module
# through Playwright for every shot.
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Static,directory=str(WEB)))
Thread(target=server.serve_forever,daemon=True).start()
origin='http://127.0.0.1:'+str(server.server_port)+'/'
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    for copies in (1,4):
        context=browser.new_context(viewport={'width':390,'height':850},has_touch=True)
        page=context.new_page()
        errors=[]
        page.on('pageerror',lambda e: print('page error', str(e)) or errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        page.set_default_timeout(9000)
        def route(r):
            u=urlsplit(r.request.url)
            if r.request.url.startswith(origin):
                return r.continue_()
            if u.hostname=='storage.test' and 'api-key' not in r.request.headers:
                return r.fulfill(path=Path(os.environ['TEST_DIR'])/'test.mp4',
                                 content_type='video/mp4',headers={'Access-Control-Allow-Origin':'*'})
            errors.append(u.hostname+u.path)
            r.abort()
        page.route('**/*',route)
        page.add_init_script(BRIDGE)
        page.goto(origin)
        expect(page.locator('#add')).to_be_enabled(timeout=16000)
        page.click('#account')
        page.check('#contentFilter')
        page.reload()
        expect(page.locator('#add')).to_be_enabled(timeout=16000)
        page.click('#account')
        expect(page.locator('#contentFilter')).to_be_checked()
        assert page.evaluate('!recovering')
        page.click('#closeKey')
        page.select_option('#workflow','Text to video')
        page.click('[data-secs="15"]')
        page.fill('#s0','Leave this draft waiting.')
        page.click('#add')
        page.click('[data-tab=create]')
        page.click('[data-secs="60"]' if copies==1 else '[data-secs="15"]')
        if copies==1: page.uncheck('#continuous')  # Text-only SDK fixture
        page.evaluate('n=>document.querySelector("#copies").value=n',copies)
        page.fill('#s0','A sailboat enters a bay.')
        page.click('#generateNow')
        try:
            page.wait_for_function("sent.length>0||document.querySelector('#msg').textContent.includes('Stopped')")
            assert page.evaluate('sent.length')==1
            assert page.evaluate('sent[0].disableSafety') is True
            page.wait_for_function("sent.length===2 && log.filter(x=>x.includes('Waiting for a Sogni worker')).length>=2",timeout=90000,polling=120)
            assert page.evaluate('saved.length')==(0 if copies==1 else 1)
            expect(page.locator('#backgroundState')).to_contain_text('leave the app')
            # Destroy the UI and renderer after the first result and the second project ID were committed.
            # Only durable storage survives. Simulate redelivery by Android, with
            # another tab in front and no user interaction during restoration.
            context=page.context
            other=context.new_page()
            page.close()
            page=context.new_page()
            page.on('pageerror',lambda e: print('page error', str(e)) or errors.append(str(e)))
            page.on('dialog',lambda d:errors.append(d.message) or d.dismiss())
            page.route('**/*',route)
            page.add_init_script(BRIDGE)
            page.goto(origin)
            other.bring_to_front()
            page.wait_for_function('finished.length===1',timeout=180000,polling=150)
            expect(page.locator('#directMessage')).to_contain_text('Saved to Gallery',ignore_case=True,timeout=3000)
            assert page.evaluate('sent.length===4&&sent.every(x=>x.disableSafety===true)&&new Set(sent.map(x=>x.jobID)).size===4')
            assert page.evaluate('new Set(saved).size===saved.length&&saved.length')==copies
            print('PASS · Recovery after first result ·',copies,'export(s) from exactly four submissions')
            assert page.evaluate('!localStorage.getItem("session")')
            expect(page.locator('.job').first).to_contain_text('Waiting')
            # The same worker must extract the handoff frame without an on-screen player.
            assert page.evaluate('''async()=>{
             const worker=new Worker('render.js')
             const file=await (await fetch('https://storage.test/finished.mp4')).blob()
             const result=await new Promise(ok=>{
              worker.onmessage=e=>ok(e.data)
              worker.postMessage({lastFrame:file,seconds:15})
             })
             worker.terminate()
             if(!result.frame)throw Error(result.error)
             const image=await createImageBitmap(result.frame)
             return image.width===320&&image.height===180
            }''')
            assert not errors,errors
        except Exception:
            print(errors)
            raise
        context.close()
    browser.close()
server.shutdown()
print('PASS · Android service restart, scoped four-shot and four-copy H3 recovery and closing frame in worker')
