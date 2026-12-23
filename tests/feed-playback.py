"""Scroll actual exports in both feeds, with audio present and no manual play."""
import os
import subprocess
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

web = Path(__file__).resolve().parents[1] / 'web'
ffmpeg = [os.getenv('FFMPEG','ffmpeg'), '-loglevel','error','-f','lavfi','-i','testsrc2=s=320x180:r=12:d=10']
image = subprocess.check_output(ffmpeg+['-frames:v','1','-threads','1','-c:v','png','-f','image2pipe','pipe:1'])
movie = subprocess.check_output(ffmpeg+['-f','lavfi','-i','sine=frequency=440:duration=10',
    '-threads','1','-c:v','libvpx','-c:a','libopus','-f','webm','pipe:1'])
jobs = []
for i,ext in enumerate(['webm','png','webm','png','webm'],1):
    jobs.append(dict(uid=str(i),id=i,state='Done',shots=['Export '+str(i)],refs=[],files=[],completed=1,
                     output=f'Takechain-{i}.{ext}',mode='single',media='video' if ext=='webm' else 'image',
                     model='demo',ext=ext,finished=i))

def serve(route):
    u = urlsplit(route.request.url)
    if u.netloc!='studio.test':
        return route.abort()
    asset = web / (u.path.lstrip('/') or 'index.html')
    if asset.parent == web and asset.is_file():
        return route.fulfill(path=asset)
    if u.path=='/status':
        return route.fulfill(json=dict(running=False,jobs=jobs,message='Ready'))
    if u.path.startswith('/gallery/'):
        if u.path.endswith('.png'):
            return route.fulfill(body=image,content_type='image/png')
        return route.fulfill(body=movie,content_type='video/webm')
    if u.path.startswith('/archive'):
        return route.fulfill(json=dict(enabled=False,items=[]))
    route.abort()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    page=browser.new_page(viewport=dict(width=390,height=740))
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('**/*',serve)
    page.goto('https://studio.test/')
    for tab,selector in [('gallery','#output > div'),('history','#historyList .record')]:
        page.click('[data-tab='+tab+']')
        cards=page.locator(selector)
        expect(cards).to_have_count(5)
        expect(cards.get_by_role('button',name='View',exact=True)).to_have_count(0)

        def center(i,tag):
            cards.nth(i).evaluate("e=>e.scrollIntoView({block:'center'})")
            el=cards.nth(i).locator(tag)
            prop='videoWidth' if tag=='video' else 'naturalWidth'
            expect(el).to_have_js_property(prop,320)
            el.evaluate("e=>e.scrollIntoView({block:'center'})")
            if tag=='video':
                expect(el).to_have_js_property('paused',False)
                assert el.evaluate('v=>v.muted&&v.controls&&v.playsInline')
                page.wait_for_function('v=>v.currentTime>0',arg=el.element_handle(),timeout=4000)
                assert page.evaluate('Array.from(document.querySelectorAll("video")).filter(v=>!v.paused).length')==1
            return el

        first=center(0,'video')
        first.evaluate('v=>{v.pause();scrollBy(0,10)}')
        page.evaluate('()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))')
        assert first.evaluate('v=>v.paused')
        center(1,'img')
        second=center(2,'video')
        second.evaluate('v=>v.muted=false')
        old=second.element_handle()
        center(4,'video')
        assert old.evaluate('v=>v.paused')
        last=center(2,'video').element_handle()
        page.click('[data-tab=create]')
        assert last.evaluate('v=>v.paused')
        print('PASS ·',tab,'inline images, muted scroll playback, manual pause, re-entry and tab exit')
    assert not errors,errors
    browser.close()
