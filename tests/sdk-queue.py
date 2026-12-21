"""Submit through the bundled Android SDK and recover after a missing completion event."""
from pathlib import Path
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect

WEB=Path(__file__).resolve().parents[1]/'web'
BRIDGE = """
window.log=[]
window.sent=[]
const schedule=window.setTimeout.bind(window)
window.setTimeout=(cb,ms,...args)=>schedule(cb,ms===25000?350:ms,...args)
window.Takechain={
 loadApiKey:()=>'',archive:()=>'{"enabled":false,"items":[]}',
 background(){},progress(message){log.push(message)},start(){},write(){},finish(){},close(){},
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
   const now=Date.now
   schedule(()=>Date.now=()=>now()+30000,210)
  }
 },
 rest(id,url,method,key){
  const u=new URL(url),path=u.pathname
  log.push(path)
  const range={min:32,max:4096,default:768,step:32}
  const model=document.querySelector('#model').value
  const data={
    '/v1/account/me':{walletAddress:'0x'+'1'.repeat(40)},
    '/v2/account/me':{walletAddress:'0x'+'1'.repeat(40)},
    '/api/v1/artist/projects/sync':{},
    '/api/v1/models/list':[{id:model,type:'video',tier:'mock'}],
    '/api/v2/models/tiers':{mock:{type:'video',width:range,height:range}}
  }[path]
  let result=path.startsWith('/api/')?data:{status:'success',data}
  if(path.startsWith('/v2/projects/')&&path.split('/').pop()===sent[0]?.jobID){
   result={status:'success',data:{project:{id:sent[0].jobID,model:{id:model,type:'video'},
    status:'completed',finished:true,completedWorkerJobs:[{id:'out',status:'jobCompleted',
    resultUrl:'https://storage.test/finished.mp4',seedUsed:71}]}}}
  }
  schedule(()=>tcResponse(id,result?200:404,btoa(JSON.stringify(result||{}))),5)
 }
}
"""
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM'],args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':390,'height':850},has_touch=True)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    page.set_default_timeout(9000)
    def route(r):
        u=urlsplit(r.request.url)
        if u.hostname=='studio.test':
            asset=WEB/(u.path[1:] or 'index.html')
            if asset.parent==WEB and asset.is_file():
                return r.fulfill(path=asset)
        if u.hostname=='storage.test' and 'api-key' not in r.request.headers:
            return r.fulfill(path=Path(os.environ['TEST_DIR'])/'test.mp4',
                             content_type='video/mp4',headers={'Access-Control-Allow-Origin':'*'})
        errors.append(u.hostname+u.path)
        r.abort()
    page.route('**/*',route)
    page.add_init_script(BRIDGE)
    page.goto('https://studio.test/')
    expect(page.locator('#add')).to_be_enabled()
    page.click('#account')
    page.uncheck('#contentFilter')
    page.reload()
    expect(page.locator('#add')).to_be_enabled()
    page.click('#account')
    expect(page.locator('#contentFilter')).not_to_be_checked()
    page.fill('#key','demo')
    page.click('#closeKey')
    page.select_option('#workflow','Text to video')
    page.click('[data-secs="15"]')
    page.fill('#s0','A sailboat enters a bay.')
    page.click('#generateNow')
    try:
        page.wait_for_function("sent.length>0||document.querySelector('#msg').textContent.includes('Stopped')")
        assert page.evaluate('sent.length')==1
        assert page.evaluate('sent[0].disableSafety') is True
        expect(page.locator('#directMessage')).to_contain_text('Saved to Gallery',ignore_case=True,timeout=60000)
        assert page.evaluate('sent.length')==1
        assert not errors,errors
    except Exception:
        print(page.evaluate('log'),page.inner_text('#msg'),page.inner_text('#note'),errors)
        raise
    browser.close()
print('PASS · Android bundled SDK submits one H3 request and retrieves its result after a lost socket event')
