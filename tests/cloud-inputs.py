"""Hosted photo inputs and reuse against offline upload and queue fixtures."""
import base64
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import ANDROID, DOCKER, STORAGE, SNAPSHOT, photo

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'


# Keep Android's Java bridge mocked. The upload fixture receives the same
# first-party GETs as Docker and the storage host gets only the raw bytes.
BRIDGE = ANDROID + """
window.Takechain.rest=async(id,url,method,key)=>{
 const target=new URL(url)
 const r=await fetch('/sogni'+target.pathname+target.search,
  {method,headers:{'x-takechain':'1','api-key':key}})
 tcResponse(id,r.status,btoa(await r.text()))
}
"""


def exercise(page, bundle, mobile):
    errors, dialogs, pending, uploaded = [], [], {}, {}

    def serve(route):
        request = route.request
        url = urlsplit(request.url)
        if url.netloc == 'studio.test' and request.method == 'GET':
            if url.path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            if url.path == '/sogni/v1/creative-agent/workflows/templates':
                return route.fulfill(json={'status': 'success', 'data': {
                    'templates': [{'id': 'tmp_photo', 'name': 'Test template',
                                   'inputs': [{'type': 'image', 'name': 'background', 'required': True}]}]
                }})
            if url.path in ('/sogni/v1/image/uploadUrl', '/sogni/v1/image/downloadUrl'):
                assert request.headers.get('api-key') == 'fixture'
                assert request.headers.get('x-takechain') == '1'
                params = parse_qs(url.query)
                assert params['type'] == ['referenceImage'] and params['contentType'] == ['image/png']
                uid = params['jobId'][0]
                field = url.path.split('/')[-1]
                if field == 'uploadUrl':
                    assert uid not in pending
                    pending[uid] = params
                    link = f'https://storage.test/{uid}?signature=write'
                else:
                    assert params == pending[uid] and uid in uploaded
                    link = f'https://storage.test/{uid}?signature=read'
                return route.fulfill(json={'status': 'success', 'data': {field: link}})
            asset = WEB / (url.path.lstrip('/') or 'index.html')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
        if url.netloc == 'storage.test' and request.method == 'PUT':
            uid = url.path[1:]
            assert uid in pending and uid not in uploaded and url.query == 'signature=write'
            assert request.headers['content-type'] == 'image/png'
            assert not {'authorization', 'api-key', 'cookie', 'referer'} & request.headers.keys()
            uploaded[uid] = request.post_data_buffer
            return route.fulfill(status=200, headers={'Access-Control-Allow-Origin': '*'})
        errors.append(request.url)
        route.abort()

    cancel = False

    def confirm(dialog):
        dialogs.append(dialog.message)
        dialog.dismiss() if cancel else dialog.accept()

    page.route('**/*', serve)
    page.add_init_script(STORAGE + (BRIDGE if mobile else DOCKER))
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', confirm)
    page.set_default_timeout(6000)
    page.goto('https://studio.test/')
    click, loc = page.click, page.locator
    expect(loc('#add')).to_be_enabled()
    click('#account')
    page.fill('#key', 'fixture')
    click('#closeKey')
    files = loc('#cloudInputs input[type=file]')
    urls = loc('#cloudInputs input[type=url]')
    jobs = loc('#queue .job')

    def missing(label, count):
        dialogs.clear()
        for action in ('#add', '#generateNow'):
            click(action)
            expect(loc(action)).to_be_enabled()
            expect(loc('#note')).to_contain_text('Attach ' + label)
            expect(jobs).to_have_count(count)
        assert not dialogs, dialogs

    def upload(slot, name, color):
        source = photo(page, name, color)
        count = len(uploaded)
        files.nth(slot).set_input_files(source)
        expect(loc('#add')).to_be_enabled()
        assert len(uploaded) == count + 1
        uid = next(reversed(uploaded))
        assert uploaded[uid] == source['buffer']
        link = f'https://storage.test/{uid}?signature=read'
        expect(urls.nth(slot)).to_have_value(link)
        return {'kind': 'image', 'url': link}

    for index, (tool, model, color) in enumerate([
        ('edit_image', 'qwen', 'teal'),
        ('animate_photo', 'minimax-h3-flf2v', 'navy'),
        ('generate_video', 'minimax-h3-r2v', 'red'),
    ]):
        page.select_option('#workflow', 'tool:' + tool)
        page.select_option('#cloudModel', model)
        page.fill('#brief', 'Make the sea shimmer.')
        expect(files).to_have_count(2 if tool == 'animate_photo' else 1)
        missing('reference image' if tool == 'generate_video' else 'source image', index)
        if tool == 'edit_image':
            # Replacing a pasted URL must update the binding in place.
            urls.first.fill('https://photos.test/old.png')
        refs = [upload(0, tool, color)]
        if tool == 'animate_photo':
            missing('last frame', index)
            urls.last.fill('http://photos.test/end.png')
            missing('last frame', index)
            refs.append(upload(1, 'end', 'blue'))

        plan = json.loads(page.input_value('#plan'))
        assert plan['mediaReferences'] == refs
        args = plan['input']['steps'][0]['arguments']
        assert args['model' if tool == 'edit_image' else 'videoModel'] == model
        if tool == 'generate_video':
            assert args['referenceImageIndices'] == [-1] and 'sourceImageIndex' not in args
        else:
            assert args['sourceImageIndex'] == -1
        if tool == 'animate_photo':
            assert args['endImageIndex'] == -2
        click('#add')
        expect(jobs).to_have_count(index + 1)
        job = page.evaluate('async () => (await queue()).at(-1)')
        assert job['params'] == plan
        assert [a['cloudUrl'] for a in job['refs']] == [ref['url'] for ref in refs]
        files_on_disk = page.evaluate(SNAPSHOT)[-1]['refs']
        for saved, ref in zip(files_on_disk, refs):
            uid = urlsplit(ref['url']).path[1:]
            assert base64.b64decode(saved['bytes']) == uploaded[uid]
        click('[data-tab=create]')
        if tool == 'edit_image':
            continue

        # Changing models must not send signed URLs for fields no longer
        # visible. Keep the first frame when only the last frame is dropped.
        replacement = 'minimax-h3-i2v' if tool == 'animate_photo' else 'ltx25'
        page.select_option('#cloudModel', replacement)
        updated = json.loads(page.input_value('#plan'))
        args = updated['input']['steps'][0]['arguments']
        assert args['videoModel'] == replacement and args['prompt'] == 'Make the sea shimmer.'
        assert 'endImageIndex' not in args and 'referenceImageIndices' not in args
        assert refs[-1]['url'] not in page.input_value('#plan')
        if tool == 'animate_photo':
            assert updated['mediaReferences'] == refs[:1] and args['sourceImageIndex'] == -1
            expect(urls).to_have_count(1)
            expect(urls.first).to_have_value(refs[0]['url'])
        else:
            assert not updated.get('mediaReferences')
            expect(files).to_have_count(0)
    assert len(pending) == len(uploaded) == 4
    # Simulate a completed first/last-frame job with expired links. No
    # network side effects are permitted until the user confirms submission.
    page.evaluate('''() => queue(rows => {
        const job=rows[1]
        Object.assign(job,{state:'Done',completed:1,finished:Date.now()})
        for(const ref of job.refs)ref.cloudLinkedAt=1
    })''')
    previous = page.evaluate(SNAPSHOT)[1]
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('[data-tab=history]')
    loc('#historyList .record button.primary').first.click()
    expect(loc('#workflow')).to_have_value('tool:animate_photo')
    expect(loc('#cloudInputs .cloudAttachment img')).to_have_count(2)
    expect(loc('#assets .asset')).to_have_count(0)
    expect(loc('#cloudInputs .cloudAttachment').first).to_contain_text('animate_photo.png')
    expect(loc('#cloudInputs .cloudAttachment').last).to_contain_text('end.png')
    assert json.loads(page.input_value('#plan')) == previous['params']
    assert len(uploaded) == 4
    click('#account')
    page.fill('#key', 'fixture')
    click('#closeKey')
    cancel = True
    click('#add')
    expect(loc('#add')).to_be_enabled()
    assert len(uploaded) == 4
    cancel = False
    click('#add')
    expect(jobs).to_have_count(4)
    restored = page.evaluate(SNAPSHOT)[-1]
    assert restored['refs'] == previous['refs']
    assert restored['params']['input'] == previous['params']['input']
    assert len(uploaded) == 6
    for ref, source in zip(restored['params']['mediaReferences'], previous['refs']):
        uid = urlsplit(ref['url']).path[1:]
        assert uploaded[uid] == base64.b64decode(source['bytes'])
    click('[data-tab=create]')
    # A manual URL replacement detaches its previous file. A repeat
    # submission uses fresh links and never uploads unchanged inputs twice.
    urls.first.fill('https://manual.test/frame.jpg')
    click('#add')
    expect(jobs).to_have_count(5)
    edited = page.evaluate(SNAPSHOT)[-1]
    assert edited['refs'] == previous['refs'][1:]
    assert edited['params']['mediaReferences'][0]['url'] == 'https://manual.test/frame.jpg'
    assert len(uploaded) == 6
    # A template has named inputs rather than mediaReferences. Reopen
    # without loading the account's template catalog or re-uploading the file.
    click('[data-tab=create]')
    click('#templates')
    page.select_option('#workflow', 'tool:tmp_photo')
    background = upload(0, 'dunes', 'gold')
    click('#add')
    expect(jobs).to_have_count(6)
    page.evaluate('''() => queue(rows => {
        rows[1].state='Waiting'
        Object.assign(rows[5],{state:'Done',completed:1,finished:Date.now()})
    })''')
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('[data-tab=history]')
    loc('#historyList .record button.primary').first.click()
    expect(urls.first).to_have_value(background['url'])
    expect(loc('#cloudInputs .cloudAttachment')).to_contain_text('dunes.png')
    click('#add')
    expect(jobs).to_have_count(7)
    final = page.evaluate(SNAPSHOT)
    assert final[-1]['params'] == {'workflowId': 'tmp_photo', 'inputs': {'background': background['url']}}
    assert final[-1]['refs'] == final[-2]['refs'] and len(uploaded) == 7
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:@sogni-ai/sogni-client=./tests/mockclient.js', '--outfile=' + str(bundle)],
                   cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (False, True):
        page = browser.new_page(viewport={'width': 390 if mobile else 1080, 'height': 820})
        exercise(page, bundle, mobile)
        page.close()
    browser.close()
print('PASS · Android and Docker hosted photos, frame order, H3 inputs and automatic attachment after link expiry')
