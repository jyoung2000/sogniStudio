"""Decode video inline on an account with stale links, then reopen a saved copy."""
import hashlib
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

web = Path(__file__).resolve().parents[1] / 'web'
wallet = '0x' + 'A1'*20
digest = lambda text: hashlib.sha256(text.encode()).hexdigest()
bridge = """
window.calls=[]
function backup(action){
 calls.push(action)
 if(action==='enable')sessionStorage.enabled='1'
 const enabled=!!sessionStorage.enabled
 return {enabled, running:false, saved:enabled?1:0, added:enabled?1:0, items:[], lastSync:0}
}
"""
android = """
window.Takechain={
 loadApiKey:()=>sessionStorage.demoKey||'', saveApiKey:key=>!!(sessionStorage.demoKey=key), forgetApiKey:()=>true,
 archive:action=>JSON.stringify(backup(action)),
 async rest(id,url,method,key){
  const u=new URL(url)
  const res=await fetch('/sogni'+u.pathname+u.search,{method,headers:{'api-key':key,'x-takechain':'1'}})
  tcResponse(id,res.status,btoa(await res.text()))
 }}
"""
docker = """
const original=window.fetch.bind(window)
window.fetch=(url,init)=>{
 if(String(url).startsWith('/archive/')){
  const action=url.split('/').pop()
  if(action!=='status'&&init.headers['api-key']!=='demo')throw Error('Wrong backup key')
  return Promise.resolve(Response.json(backup(action)))
 }
 return original(url,init)
}
"""


def exercise(browser, mobile, movie):
    page = browser.new_page(viewport={'width': 360, 'height': 840})
    page.set_default_timeout(9000)
    errors, hits = [], []
    archived = False
    key = digest(digest(wallet.lower())+':project:studio:take' if mobile else 'render/studio/take')
    stream = '/archive-stream/'+'a'*32+'/'+key if mobile else '/gallery/Takechain-local.webm'

    def serve(route):
        req = route.request
        u = urlsplit(req.url)
        path = u.path
        if u.netloc == 'studio.test':
            asset = web / (path.lstrip('/') or 'index.html')
            if asset.parent == web and asset.is_file():
                return route.fulfill(path=asset)
            if path == '/status':
                local = dict(uid='local',id=1,state='Done',shots=['Local movie'],refs=[],files=[],completed=1,
                             output='Takechain-local.webm',mode='single',media='video',model='movie',ext='webm')
                return route.fulfill(json=dict(running=False, jobs=[] if mobile else [local], message='Ready'))
            if path.startswith('/sogni/'):
                assert req.method == 'GET' and req.headers['api-key'] == 'demo'
                account = dict(walletAddress=wallet, username='Demo')
                job = dict(img_id='take',parent_request=dict(id='studio',media_type='video'),
                           result=dict(video_url='https://cdn.test/expired'))
                data = {
                    '/sogni/v1/account/me': account, '/sogni/v2/account/me':account,
                    '/sogni/v4/account/balance':dict(spark=dict(net='10')),
                    '/sogni/v1/subscriptions/status':dict(subscription=dict(active=False,status='none')),
                    '/sogni/v1/jobs/list':dict(jobs=[] if archived else [job]),
                    '/sogni/v1/creative-agent/workflows':dict(workflows=[]),
                    '/sogni/v1/media/downloadUrl':dict(downloadUrl='https://cdn.test/fresh.webm')
                }.get(path)
                if path == '/sogni/v2/projects/studio':
                    return route.fulfill(status=404,json=dict(status='error',data={}))
                if data:
                    return route.fulfill(json=dict(status='success',data=data))
            if path.startswith('/archive-projects/'):
                return route.fulfill(json=dict(projects=[]))
            if path == '/archive-playback/'+key:
                assert req.headers.get('x-takechain')=='1' and 'api-key' not in req.headers
                if archived:
                    return route.fulfill(json=dict(path=stream))
                return route.fulfill(status=404)
        if u.netloc=='cdn.test' or path==stream:
            assert not {'authorization','api-key'} & req.headers.keys()
            hits.append(path)
            if path=='/expired':
                return route.fulfill(status=403)
            if path in ('/fresh.webm',stream):
                return route.fulfill(body=movie,content_type='video/webm')
        errors.append(req.url)
        route.abort()

    page.route('**/*',serve)
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.add_init_script(bridge+(android if mobile else docker))
    page.goto('https://studio.test/')
    page.click('#account')
    page.fill('#key','demo')
    page.click('#saveKey')
    expect(page.locator('#saveStatus')).to_contain_text('Saved.')
    page.click('#closeKey')
    page.click('[data-tab=history]')
    page.select_option('#scope','remote')

    def playable(path):
        page.wait_for_function("""path=>{
          const v=document.querySelector('#historyList video')
          return v&&v.readyState>=1&&v.videoWidth===160&&v.src.endsWith(path)
        }""",arg=path)
        video=page.locator('#historyList video').first
        expect(video).to_have_js_property('paused',False)
        assert video.evaluate('v=>v.muted&&v.controls&&v.playsInline')
        expect(page.locator('#historyList').get_by_role('button',name='View',exact=True)).to_have_count(0)
        assert video.bounding_box()['y']<650
        video.evaluate('v=>v.pause()')
        assert page.evaluate('document.body.scrollWidth<=innerWidth')

    playable('/fresh.webm')
    assert '/expired' in hits and page.evaluate("calls.every(x=>x==='status')")
    if not mobile:
        page.select_option('#scope','local')
        playable(stream)
        page.select_option('#scope','remote')
    page.click('#historySaveNow')
    expect(page.locator('#historySaveState')).to_contain_text('Auto-save on')
    assert page.evaluate("calls.filter(x=>x==='enable').length===1")
    archived=True
    page.reload()
    page.wait_for_selector('#account.ready')
    hits.clear()
    page.click('[data-tab=history]')
    page.select_option('#scope','remote')
    playable(stream)
    assert page.evaluate("calls.filter(x=>x==='sync').length===1")
    assert '/fresh.webm' not in hits and '/expired' not in hits
    page.click('[data-media=image]')
    expect(page.locator('#historyList video')).to_have_count(0)
    assert not errors,errors
    page.context.close()
    print('PASS ·', 'Android' if mobile else 'Docker', 'inline playback, expired URL, opt-in and saved stream after reload')


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    clip=Path(tmp)/'test.webm'
    subprocess.run([os.getenv('FFMPEG','ffmpeg'),'-loglevel','error','-f','lavfi','-i','testsrc2=s=160x90:r=12:d=8',
                    '-c:v','libvpx','-threads','1',str(clip)],check=True)
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    for mobile in (True,False):
        exercise(browser,mobile,clip.read_bytes())
    browser.close()
