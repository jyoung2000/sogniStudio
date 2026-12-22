"""Exercise the first Reuse after a background backup with every remote URL expired."""
from hashlib import sha256
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import photo

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
ANDROID = """
window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":true,"items":[],"referenceCount":5}',
 async rest(id,url,method,key){
  const u=new URL(url)
  const r=await fetch('/sogni'+u.pathname+u.search,{method,headers:{'x-takechain':'1','api-key':key}})
  tcResponse(id,r.status,btoa(await r.text()))
 }}
"""
MODEL = dict(id='qwen_image_edit_2511_fp8', name='Qwen Image Edit', mediaType='image')
PROJECT = dict(id='outside', model=MODEL, positivePrompt='Three coats at sunset', width=1024, height=1024,
               steps=20, hasContextImage1=True, completedWorkerJobs=[dict(id='selected', status='jobCompleted')])
WORKFLOW = dict(workflowId='external-cloud', status='completed', title='Two frames', input=dict(steps=[
    dict(id='step1', toolName='animate_photo', arguments=dict(prompt='Move between frames',
         videoModel='minimax-h3-flf2v', sourceImageIndex=-1, endImageIndex=-2))]),
    mediaReferences=[dict(kind='image', url=f'https://storage.test/{i}?signature=expired') for i in (1, 2)])


def digest(text):
    return sha256(text.encode()).hexdigest()


def wallet(key):
    return '0x' + ('Ab' if key == 'demo' else 'Cd') * 20


def manifest(key, kind, identifier):
    return '/archive-inputs/' + digest(f'inputs/v1/{wallet(key).lower()}/{kind}/{identifier}')


def slot(render, role, kind='image'):
    return dict(renderId=render, kind=kind, slot=role, source=digest(render + '/' + role))


def exercise(page, bundle, mobile, archived_only=False, recipes=False):
    errors, reads, expired = [], [], []
    # The Sogni status now reports only the first slot. The archive is
    # unordered and contains a different render's first image as a decoy.
    project = [slot('selected', 'contextImage' + str(i)) for i in (1, 2, 3)]
    hosted = [slot('workflow', 'media:' + str(i)) for i in (0, 1)]
    path = manifest('demo', 'project', PROJECT['id'])
    cloud = manifest('demo', 'workflow', WORKFLOW['workflowId'])
    manifests = {
        path: [slot('sibling', 'contextImage1'), *reversed(project)],
        cloud: list(reversed(hosted)),
    }
    previous = dict(id='p1', renderIds=['r1'], modelId=MODEL['id'], mediaType='image', finishedAt=1700000000000)
    old_path = manifest('demo', 'project', previous['id'])
    previous_input = slot('r1', 'contextImage1')
    manifests[old_path] = [previous_input]
    movie = dict(id='p2', renderIds=['r2'], modelId='minimax-h3-ref2va-fp8_r2v',
                 mediaType='video', finishedAt=1700000000100, frames=175, fps=24)
    movie_path = manifest('demo', 'project', movie['id'])
    scene = slot('r2', 'referenceImage')
    motion = slot('r2', 'referenceVideo1', 'video')
    sound = slot('r2', 'referenceAudio1', 'audio')
    manifests[movie_path] = [sound, motion, scene]
    account_paths = {
        '/archive-projects/' + digest('inputs/v1/' + wallet(key).lower()) for key in ('demo', 'other')
    }
    records = [dict(id='p1', renderId='r'+str(i), modelId=MODEL['id'], mediaType='image', finishedAt=1700000000000,
        parameters=dict(positivePrompt=prompt, width=1024, height=1024, guidance=3.5, steps=20, seedUsed=seed,
                        negativePrompt='grain')) for i, prompt, seed in [(1,'First bicycle',85),(3,'Second bicycle',0)]]
    files = {}

    def serve(route):
        req = route.request
        u = urlsplit(req.url)
        p = u.path
        if u.netloc == 'studio.test' and req.method == 'GET':
            if p == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            asset = WEB / (p.lstrip('/') or 'index.html')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
            if p == '/status':
                return route.fulfill(json=dict(running=False, jobs=[], message='Ready'))
            if p == '/archive/status':
                return route.fulfill(json=dict(enabled=True, items=[], recipeCount=2 if recipes else 0, referenceCount=5))
            if req.headers.get('x-takechain') != '1':
                errors.append('Missing local request protection for ' + p)
            if p.startswith('/archive-'):
                if u.query or {'authorization', 'api-key'} & req.headers.keys():
                    errors.append('Unexpected query or credentials in private backup request')
                if recipes and p.startswith('/archive-recipes/'):
                    for account in ('demo', 'other'):
                        if p == '/archive-recipes/'+digest('inputs/v1/'+wallet(account).lower())+'/0':
                            return route.fulfill(json=dict(records=records if account=='demo' else []))
                if p in account_paths:
                    return route.fulfill(json=dict(projects=[previous, movie] if archived_only and not recipes else []))
                if recipes and p.startswith('/archive-result/') and p in files:
                    body, mime = files[p]
                    return route.fulfill(body=body, content_type=mime,headers={'Content-Length':str(len(body))})
                if p.startswith(('/archive-result/', '/archive-playback/')):
                    return route.fulfill(status=404)
                reads.append(p)
                if p in manifests:
                    return route.fulfill(json=dict(items=manifests[p]))
                if p in files:
                    body, mime = files[p]
                    return route.fulfill(body=body, content_type=mime)
                if p == manifest('other', 'project', PROJECT['id']):
                    return route.fulfill(status=404)
            if p.startswith('/sogni/'):
                key = req.headers.get('api-key')
                account = dict(walletAddress=wallet(key))
                data = {
                    '/sogni/v1/account/me': account, '/sogni/v2/account/me': account,
                    '/sogni/v1/jobs/list': dict(jobs=[dict(id='selected', status='jobCompleted',
                        parentRequest=dict(id=PROJECT['id'], appSource='sogni-web', model=MODEL))]),
                    '/sogni/v2/projects/outside': dict(project=PROJECT),
                    '/sogni/v1/creative-agent/workflows': dict(workflows=[WORKFLOW]),
                    '/sogni/v1/creative-agent/workflows/external-cloud': dict(workflow=WORKFLOW),
                }.get(p)
                if archived_only:
                    if p == '/sogni/v1/jobs/list':
                        data = dict(jobs=[])
                    if p == '/sogni/v1/creative-agent/workflows':
                        data = dict(workflows=[])
                    if p in ('/sogni/v2/projects/p1', '/sogni/v2/projects/p2'):
                        return route.fulfill(status=404, json=dict(status='error', data={}))
                if data:
                    return route.fulfill(json=dict(status='success', data=data))
                if p in ('/sogni/v1/image/downloadUrl', '/sogni/v1/media/downloadUrl'):
                    if key=='demo' and not archived_only and parse_qs(u.query).get('type')==['complete']:
                        return route.fulfill(json=dict(status='success',data=dict(downloadUrl='https://storage.test/renewed')))
                    if parse_qs(u.query).get('type') != ['complete']:
                        expired.append(req.url)
                    return route.fulfill(status=404, json=dict(status='error', data={}))
        if u.netloc == 'storage.test' and p=='/renewed' and req.method=='GET':
            assert not {'authorization','api-key'} & req.headers.keys()
            body,mime=files['/archive-input/'+previous_input['source']]
            return route.fulfill(body=body,content_type=mime)
        if u.netloc == 'storage.test' and req.method == 'GET':
            expired.append(req.url)
            return route.fulfill(status=403)
        errors.append(req.method + ' ' + req.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('dialog', lambda dialog: dialog.accept())
    if mobile:
        page.add_init_script(ANDROID.replace('"referenceCount":5','"referenceCount":5,"recipeCount":2') if recipes else ANDROID)
    page.set_default_timeout(7000)
    page.goto('https://studio.test/')
    click, loc = page.click, page.locator
    for row, color in zip(project + hosted + [previous_input], ['red', 'lime', 'blue', 'blue', 'red', 'red']):
        files['/archive-input/' + row['source']] = photo(page, color, color)['buffer'], 'image/png'
    files['/archive-input/' + scene['source']] = files['/archive-input/' + previous_input['source']]
    files['/archive-input/' + motion['source']] = bundle.with_suffix('.mp4').read_bytes(), 'video/mp4'
    files['/archive-input/' + sound['source']] = bundle.with_suffix('.wav').read_bytes(), 'audio/wav'

    for i,color in [('r1','red'),('r3','blue')]:
        source = digest(wallet('demo').lower())+':project:p1:'+i if mobile else 'render/p1/'+i
        files['/archive-result/'+digest(source)] = photo(page,color,color)['buffer'], 'image/png'
    if recipes:
        manifests[old_path].append(slot('r3','contextImage1'))
        files['/archive-input/'+manifests[old_path][-1]['source']] = photo(page,'blue','blue')['buffer'], 'image/png'

    def open_history(key):
        expect(loc('#add')).to_be_enabled()
        click('#account')
        page.fill('#key', key)
        click('#closeKey')
        click('[data-tab=history]')
        expect(loc('#historyList .record')).to_have_count((1 if key=='demo' else 0) if recipes else 2)

    def reuse(text):
        loc('#historyList .record').filter(has_text=text).locator('button.primary').click()
        expect(loc('#create')).to_be_visible()
        expect(loc('#queue .job')).to_have_count(0)

    def pixels(selector):
        return loc(selector).evaluate_all("""images=>Promise.all(images.map(async img=>{
         await img.decode()
         const ctx=document.createElement('canvas').getContext('2d')
         ctx.drawImage(img,0,0)
         return [...ctx.getImageData(0,0,1,1).data].slice(0,3)
        }))""")

    open_history('demo')
    if recipes:
        expect(loc('#backupRecipes')).to_have_text('2')
        expect(loc('.record')).to_contain_text('First bicycle')
        page.wait_for_function("document.querySelector('.record .thumb')?.naturalWidth>0")
        loc('.record').get_by_role('button',name='View',exact=True).click()
        expect(loc('.record img:not(.thumb)[src]')).to_have_count(2)
        assert pixels('.record img:not(.thumb)') == [[255,0,0],[0,0,255]]
        loc('.record').get_by_role('button',name='Reuse result 2',exact=True).click()
        expect(loc('#s0')).to_have_value('Second bicycle')
        settings=json.loads(page.input_value('#options'))
        assert settings['seed']==0 and settings['negativePrompt']=='grain' and settings['guidance']==3.5,settings
        assert pixels('.asset img') == [[0,0,255]]
        assert not errors and not expired,(errors,expired)
        page.reload()
        open_history('other')
        expect(loc('#historyState')).to_contain_text('0 projects')
        expect(loc('#historyList .record')).to_have_count(0)
        assert not errors,errors
        return
    if archived_only:
        # No previous visit, recent job, project status, or result metadata.
        # The private index and original upload are the sole surviving records.
        reuse(previous['id'])
        expect(loc('#pick')).to_have_value(MODEL['id'])
        expect(loc('.asset .tag')).to_have_text('@image1')
        assert pixels('.asset img') == [[255, 0, 0]]
        assert old_path in reads and not errors, (reads, errors)
        click('[data-tab=history]')
        reuse(movie['id'])
        expect(loc('#pick')).to_have_value(movie['modelId'])
        expect(loc('#seconds')).to_have_value('7.292')
        expect(loc('.asset .tag')).to_have_text(['@image1', '@video1', '@audio1'])
        for width in (320, 360, 390, 768, 1200):
            page.set_viewport_size(dict(width=width,height=850))
            assert loc('#assets .asset').evaluate_all('''cards=>cards.every(card=>{
                const [media,tag,remove]=card.children
                const a=media.getBoundingClientRect(),b=tag.getBoundingClientRect(),c=remove.getBoundingClientRect()
                return card.childElementCount===3 && media.matches('img,video,audio') && tag.matches('button.tag')
                  && remove.textContent==='×' && Math.abs(b.top-c.top)<2 && b.right<=c.left
                  && a.bottom<=Math.min(b.top,c.top) && c.right<=innerWidth && a.width>0 && a.height>0
                  && tag.scrollWidth<=tag.clientWidth && !card.querySelector('small,select')
            })'''),width
            page.set_viewport_size(dict(width=390 if mobile else 1200,height=850))
        expect(loc('#missingInputs input')).to_have_count(0)
        params = json.loads(page.input_value('#options'))
        assert params['referenceImage'] == '@image1' and params['referenceVideo'] == '@video1'
        assert params['referenceAudio'] == '@audio1' and params['frames'] == 175
        assert movie_path in reads and not errors, (reads, errors)
        return

    page.wait_for_function("document.querySelector('.record img.thumb')?.naturalWidth>0")
    reuse('outside')
    expect(loc('#s0')).to_have_value(PROJECT['positivePrompt'])
    expect(loc('.asset .tag')).to_have_text(['@image1', '@image2', '@image3'])
    expect(loc('#missingInputs input')).to_have_count(0)
    assert json.loads(page.input_value('#options'))['contextImages'] == ['@image1', '@image2', '@image3']
    assert pixels('.asset img') == [[255, 0, 0], [0, 255, 0], [0, 0, 255]]
    assert path in reads and not expired, (reads, expired)

    click('[data-tab=history]')
    reuse('Two frames')
    expect(loc('#brief')).to_have_value('Move between frames')
    expect(loc('.cloudAttachment img')).to_have_count(2)
    assert pixels('.cloudAttachment img') == [[0, 0, 255], [255, 0, 0]]
    assert cloud in reads and not expired, (reads, expired)
    assert not errors, errors
    # Persisting the same bytes again in the short-term fallback cache
    # would undermine deduplication by the background worker.
    assert page.evaluate("""async()=> {
     const name='TakechainReferenceCopies'
     if(!(await indexedDB.databases()).some(d=>d.name===name))return true
     return new Promise((ok,no)=>{
      const r=indexedDB.open(name)
      r.onerror=()=>no(r.error)
      r.onsuccess=()=>{
       const db=r.result, count=db.transaction('files').objectStore('files').count()
       count.onsuccess=()=>{db.close();ok(count.result===0)}
      }
     })
    }""")

    # Another account reports identical IDs. No file from the original
    # wallet may be requested, even across a full page reload.
    reads.clear()
    page.reload()
    open_history('other')
    reuse('outside')
    expect(loc('#s0')).to_have_value(PROJECT['positivePrompt'])
    expect(loc('.asset')).to_have_count(0)
    expect(loc('#missingInputs input')).to_have_count(1)
    assert reads == [manifest('other', 'project', PROJECT['id'])] and expired, (reads, expired)
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:isomorphic-ws=./socket.js', '--outfile=' + str(bundle)], cwd=ROOT, check=True)
    subprocess.run([os.getenv('FFMPEG') or 'ffmpeg', '-loglevel', 'error',
                    '-f', 'lavfi', '-i', 'color=teal:s=32x32:d=1',
                    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
                    '-map', '0:v', '-c:v', 'libx264', '-threads', '1', str(bundle.with_suffix('.mp4')),
                    '-map', '1:a', str(bundle.with_suffix('.wav'))], check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        for archived_only,recipes in [(True,True),(False,False),(True,False)]:
            page = browser.new_page(viewport={'width': 390 if mobile else 1200, 'height': 850},
                                    has_touch=mobile, service_workers='block')
            exercise(page, bundle, mobile, archived_only, recipes)
            page.close()
    browser.close()
print('PASS · Android and Docker first reuse from private backups, slot order, Cloud inputs and wallet isolation')
