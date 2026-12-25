"""Exercise the real browser SDK, transports and per-wallet cache against a strict history API."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


BRIDGE = """
window.lookups=[]
window.problems=[]
window.scenario='latency'
function api(url,method,key){
 const u=new URL(url), q=u.searchParams, path=u.pathname.replace(/^\\/sogni/,'')
 const address='0x'+(key==='other'?'2':'1').repeat(40)
 if(!['other','demo'].includes(key)||method!=='GET')problems.push('wrong key or method '+path)
 const reply=(code,data)=>[code,{status:code===200?'success':'error',data}]
 if(path==='/v1/account/me'||path==='/v2/account/me')return reply(200,{walletAddress:address,username:'Demo'})
 if(path==='/v1/creative-agent/workflows')return reply(200,{workflows:[],next:null})
 if(path==='/v1/image/downloadUrl'&&q.get('imageId')==='render-1'&&q.get('type')==='complete')return reply(404,{})
 if(path==='/v2/projects/web-0'||path==='/v1/media/downloadUrl'&&q.get('id')==='render-0'&&q.get('type')==='complete')return reply(404,{})
 if(path==='/v2/projects/web-1')return reply(404,{message:'expired'})
 if(path==='/v1/jobs/list'){
  const age=Date.now()-Number(q.get('since'))
  if(q.get('role')!=='artist'||q.get('address')!==address||q.get('mediaOnly')!=='true'||
     q.get('state')!=='completed'||q.has('appSource')||q.has('app_source')||
     Number(q.get('limit'))!==100)problems.push('wrong history scope')
  // The server evaluates "since" on arrival, after a simulated two-second transit.
  const code=scenario==='limited'?429:
    (age+2000>7*86400000||(scenario==='skew'&&lookups.length===0))?400:200
  lookups.push({age,code})
  if(code!==200)return reply(code,{message:code===400?'since is too far in the past':'rate limited'})
  const models=[
   {id:'future-sogni-model',name:'Movie',type:'video'},
   {id:'z_image_turbo_bf16',name:'Z Image Turbo',type:'image'}
  ]
  const jobs=models.map((model,i)=>({
    id:'render-'+i,status:'jobCompleted',endTime:Date.now()-i*1000,
    parentRequest:{id:'web-'+i,appSource:'sogni-web',model}
  }))
  return reply(200,{jobs})
 }
 problems.push('unexpected path '+path)
 return reply(404,{})
}
const network=window.fetch.bind(window)
window.fetch=async(url,init)=>{
 const u=new URL(url,location.href)
 if(u.origin!==location.origin){problems.push('unexpected host');throw Error('Unexpected host')}
 if(u.pathname.startsWith('/archive-inputs/'))return Response.json({items:[]})
 if(u.pathname.startsWith('/archive-result/')){
  if(new Headers(init.headers).get('x-takechain')!=='1')problems.push('missing backup header')
  // Filters can cancel an earlier request before the image row is
  // visible. Match fetch cancellation and expose only a live read to sync.
  await new Promise((ok,fail)=>{
   const {signal}=init
   function release(){
    signal.removeEventListener('abort',cancel)
    if(window.releasePreview===release)delete window.releasePreview
    ok()
   }
   function cancel(){
    if(window.releasePreview===release)delete window.releasePreview
    fail(new DOMException('Canceled','AbortError'))
   }
   if(signal.aborted)return cancel()
   window.releasePreview=release
   signal.addEventListener('abort',cancel,{once:true})
  })
  const canvas=document.createElement('canvas')
  canvas.width=32;canvas.height=24
  const blob=await new Promise(ok=>canvas.toBlob(ok))
  return new Response(blob,{headers:{'Content-Length':String(blob.size),'Content-Type':'image/png'}})
 }
 if(u.pathname==='/archive/status')return Response.json({enabled:false,items:[]})
 if(u.pathname==='/status')return Response.json({running:false,jobs:[],message:'Ready'})
 if(u.pathname.startsWith('/sogni/')){
  const h=new Headers(init?.headers)
  if(h.get('x-takechain')!=='1')problems.push('missing transport header')
  const [status,body]=api(u,init.method,h.get('api-key'))
  return Response.json(body,{status})
 }
 return network(url,init)
}
"""
MOBILE = """
window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":false,"items":[]}',rest(id,url,method,key){
 const [status,body]=api(url,method,key)
 setTimeout(()=>tcResponse(id,status,btoa(JSON.stringify(body))),5)
}}
"""
DAY=86400000


def exercise(browser, url, mobile):
    platform='Android' if mobile else 'Docker'
    page=browser.new_page(viewport={'width':390,'height':844}, service_workers='block')
    page.set_default_timeout(6500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script(BRIDGE+(MOBILE if mobile else ''))
    page.route('https://**',lambda route:route.abort())
    page.goto(url)
    loc=page.locator
    records=loc('.record')

    def sync(scenario,key=None):
        expect(loc('#add')).to_be_enabled()
        page.evaluate('mode=>{window.scenario=mode;window.lookups=[]}',scenario)
        if key:
            page.click('#account')
            page.fill('#key',key)
            page.click('#closeKey')
            if not page.is_visible('#history'):
                page.click('[data-tab=history]')
        else:
            page.click('#sync')
        page.wait_for_function('window.lookups.length>0')
        expect(loc('#sync')).to_be_enabled()
        calls=page.evaluate('lookups')
        assert not errors and not page.evaluate('problems'),(errors,page.evaluate('problems'))
        return calls

    try:
        calls=sync('latency','demo')
        assert [x['code'] for x in calls]==[200],(platform,calls,page.inner_text('#historyState'))
        assert 7*DAY-5*60000<=calls[0]['age']<=7*DAY-55000,calls
        expect(records).to_have_count(2)
        page.select_option('#scope','local')
        expect(records).to_have_count(0)
        page.select_option('#scope','remote')
        page.click('[data-media=video]')
        expect(records).to_have_count(1)
        expect(records.first).to_contain_text('web-0')
        page.click('[data-media=image]')
        expect(records).to_have_count(1)
        expect(records.first).to_contain_text('web-1')
        page.click('[data-media=all]')

        calls=sync('skew')
        assert [x['code'] for x in calls]==[400,200],(platform,calls)
        assert 6*DAY-5*60000<=calls[1]['age']<=6*DAY+5000,calls
        expect(records).to_have_count(2)

        # A rate limit must not erase previously indexed jobs, leak them into a
        # different account, or cause an immediate second request.
        page.reload()
        calls=sync('limited','demo')
        assert [x['code'] for x in calls]==[429],calls
        expect(records).to_have_count(2)
        expect(loc('#historyList')).to_contain_text('web-0')
        expect(loc('#historyList')).to_contain_text('web-1')
        page.click('[data-media=video]')
        expect(records).to_have_count(1)
        expect(records.first).to_contain_text('web-0')
        page.click('[data-media=all]')
        # The project status also expired. The app can still find the exact
        # backup through its saved render ID. A reload of the remote rows
        # while the read is pending must not detach the preview.
        page.click('[data-media=image]')
        expect(records.first.get_by_role('button',name='View',exact=True)).to_have_count(0)
        page.wait_for_function('!!window.releasePreview')
        sync('latency')
        page.evaluate('window.releasePreview()')
        page.wait_for_function("document.querySelector('.record img')?.naturalWidth===32")
        page.click('[data-media=video]')
        expect(loc('.record img')).to_have_count(0)
        page.click('[data-media=all]')
        calls=sync('limited','other')
        assert [x['code'] for x in calls]==[429],calls
        expect(records).to_have_count(0)
        expect(loc('#historyList')).not_to_contain_text('web-0')
        print('PASS ·',platform,'external artist history, clock skew, media filters, 429 cache and wallet isolation')
    finally:
        page.context.close()


if __name__=='__main__':
    root=Path(__file__).resolve().parents[1]/'web'
    with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(root))) as web, sync_playwright() as runner:
        Thread(target=web.serve_forever,daemon=True).start()
        browser=runner.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
        try:
            for mobile in (True,False):
                exercise(browser,'http://127.0.0.1:%d/'%web.server_port,mobile)
        finally:
            browser.close()
            web.shutdown()
