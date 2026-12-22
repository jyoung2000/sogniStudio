"""Test the real Sogni SDK and both Create paths against synthetic History rows."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import STORAGE, ANDROID, DOCKER

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
MODEL = dict(id='minimax-h3-fastvideo-int8_t2v_turbo', mediaType='video', name='FastH3')
PROJECT = dict(id='external', model=MODEL, width=1344, height=768, steps=20,
               request=dict(keyFrames=[dict(positivePrompt='Quiet ocean waves', frames=175, fps=24)]),
               completedWorkerJobs=[dict(id='worker', status='jobCompleted')])
WORKFLOW = dict(workflowId='hosted', status='completed', title='Hosted movie', input=dict(steps=[
    dict(id='step1', toolName='generate_video', arguments=dict(prompt='A lake', videoModel='ltx25', duration=9.5))]))
BRIDGE = """
if(window.Takechain)Takechain.rest=async(id,url,method,key)=>{
 const u=new URL(url)
 const res=await fetch('/sogni'+u.pathname+u.search,{method,headers:{'x-takechain':'1','api-key':key}})
 tcResponse(id,res.status,btoa(await res.text()))
}
"""


def exercise(page, bundle, mobile):
    errors = []

    def serve(route):
        u = urlsplit(route.request.url)
        path = u.path
        asset = WEB / (path.lstrip('/') or 'index.html')
        if u.netloc == 'studio.test' and route.request.method == 'GET':
            if path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
            if path == '/sogni/v1/media/downloadUrl':
                assert u.query == 'jobId=external&id=worker&type=complete'
                return route.fulfill(status=404,json=dict(status='error',data={}))
            if path.startswith('/archive-'):
                return route.fulfill(status=404)
            me = dict(walletAddress='0x' + 'a' * 40)
            data = {
                '/sogni/v1/account/me': me, '/sogni/v2/account/me': me,
                '/sogni/v1/jobs/list': dict(jobs=[dict(id='worker', status='jobCompleted',
                    parentRequest=dict(id='external', model=MODEL, appSource='web'))]),
                '/sogni/v2/projects/external': dict(project=PROJECT),
                '/sogni/v1/creative-agent/workflows': dict(workflows=[WORKFLOW]),
                '/sogni/v1/creative-agent/workflows/hosted': dict(workflow=WORKFLOW)
            }.get(path)
            if data:
                return route.fulfill(json=dict(status='success', data=data))
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('dialog', lambda dialog: dialog.accept())
    page.add_init_script(STORAGE + (ANDROID if mobile else DOCKER) + BRIDGE)
    page.set_default_timeout(7000)
    page.goto('https://studio.test/')
    loc, click = page.locator, page.click

    def restore(query):
        click('[data-tab=history]')
        page.fill('#query', query)
        expect(loc('#historyList .record')).to_have_count(1)
        click('#historyList .record button.primary')
        expect(loc('#create')).to_be_visible()

    def queued():
        return page.evaluate('async()=> (await queue()).at(-1).params')

    expect(loc('#add')).to_be_enabled()
    page.select_option('#workflow', 'Text to video')
    click('#custom')
    page.fill('#minutes', '1')
    page.fill('#sec', '7')
    click('#applyTime')
    page.fill('#s0', 'Quiet field')
    click('#add')
    expect(loc('.job')).to_have_count(1)
    page.evaluate("()=>queue(rows=>Object.assign(rows[0],{state:'Done',completed:rows[0].shots.length,finished:Date.now()}))")
    page.reload()
    expect(loc('#add')).to_be_enabled()
    restore('Quiet field')
    expect(loc('#clock')).to_contain_text('1:07')
    expect(loc('#minutes')).to_have_value('1')
    expect(loc('#sec')).to_have_value('7')
    click('#account')
    page.fill('#key', 'offline')
    click('#closeKey')
    restore('external')
    expect(loc('#seconds')).to_be_visible()
    expect(loc('#seconds')).to_have_value('7.292')
    expect(loc('#frameHint')).to_contain_text('175 frames')
    click('#add')
    expect(loc('.job')).to_have_count(2)
    assert queued()['frames'] == 175 and 'duration' not in queued(), queued()
    restore('external')
    page.fill('#seconds', '10')
    expect(loc('#frameHint')).to_be_hidden()
    click('#add')
    expect(loc('.job')).to_have_count(3)
    assert queued()['duration'] == 10 and 'frames' not in queued(), queued()
    restore('Hosted movie')
    expect(loc('#cloudSeconds')).to_be_visible()
    expect(loc('#cloudSeconds')).to_have_value('9.5')
    page.fill('#cloudSeconds', '8')
    page.fill('#brief', 'Sunset')
    click('#add')
    expect(loc('.job')).to_have_count(4)
    assert queued()['input']['steps'][0]['arguments'] == dict(prompt='Sunset', videoModel='ltx25', duration=8)
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:isomorphic-ws=./socket.js', '--outfile=' + str(bundle)], cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 390 if mobile else 1200, 'height': 850},
                                has_touch=mobile, service_workers='block')
        exercise(page, bundle, mobile)
        page.close()
    browser.close()
print('PASS · Android and Docker reused sequence, external H3 and Cloud timing, exact frames and duration edits')
