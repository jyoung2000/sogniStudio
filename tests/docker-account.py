"""Exercise the Docker browser with the real SDK and local, deterministic API replies."""
from playwright.sync_api import sync_playwright
import os

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
    t=browser.new_page(viewport={'width':390,'height':844})
    t.set_default_timeout(10000)
    errors=[]
    t.on('pageerror',lambda e:errors.append(str(e)))
    t.route('https://**',lambda r:r.abort())
    reads=[]
    status_reads=[]
    def queue(r):
        step=min(len(status_reads),3)
        status_reads.append(step)
        done=0 if step<2 else step-1
        job=dict(uid='example',id=1,completed=done,state='Generating' if done<2 else 'Exporting',
                 model='example',mode='sequence',shots=['a','b'],files=[],refs=[])
        r.fulfill(json=dict(running=done<2,message='Rendering' if done<2 else 'Exporting',jobs=[job]))
    def api(r):
        path=r.request.url.split('/sogni/')[1].split('?')[0]
        headers=r.request.headers
        assert headers.get('api-key')=='test-only' and headers.get('x-takechain')=='1'
        assert r.request.method=='GET'
        reads.append(path)
        data={
           'v2/account/me':dict(username='Sky'),
           'v1/account/me':dict(username='Sky',walletAddress='0x'+'1'*40),
           'v1/subscriptions/status':dict(subscription=dict(active=False,status='none')),
           'v4/account/balance':dict(spark=dict(net=str(100-reads.count('v4/account/balance')),premiumCredit='3.40')),
           'v1/creative-agent/workflows':dict(workflows=[],next=None),
           'v1/jobs/list':dict(jobs=[dict(id='job',status='jobCompleted',endTime=1780000000000,
                parentRequest=dict(id='image-one',model=dict(id='z_image_turbo_bf16',name='Z Image Turbo')))])
        }[path]
        r.fulfill(json=dict(status='success',data=data))
    t.route('http://127.0.0.1:8080/status',queue)
    t.route('**/sogni/**',api)
    t.goto('http://127.0.0.1:8080/')
    t.click('[data-tab=settings]')
    t.fill('#key','test-only');t.click('#saveKey')
    t.wait_for_selector('#saveStatus:has-text("Saved.")')
    assert t.inner_text('#sparkBalance')=='99'
    t.wait_for_selector('#sparkBalance:has-text("97")')
    assert reads.count('v4/account/balance')==3 and len(reads)==5
    assert status_reads==[0,1,2,3]
    t.reload()
    t.wait_for_selector('#account.ready')
    t.click('[data-tab=history]')
    t.wait_for_selector('.record:has-text("image-one")')
    assert reads.count('v4/account/balance')==4
    assert not errors,errors
    print('PASS · Docker automatic balance after new renders only, saved-key account restore and history')
    browser.close()
