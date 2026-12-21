"""Check Docker's hosted photo inputs against offline upload and queue fixtures."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import parse_qs, urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import DOCKER, STORAGE, photo

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'


def exercise(page, bundle):
    errors, dialogs, pending, uploaded = [], [], {}, {}

    def serve(route):
        request = route.request
        url = urlsplit(request.url)
        if url.netloc == 'studio.test' and request.method == 'GET':
            if url.path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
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

    def confirm(dialog):
        dialogs.append(dialog.message)
        dialog.accept()

    page.route('**/*', serve)
    page.add_init_script(STORAGE + DOCKER)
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
        assert job['params'] == plan and not job['refs']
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
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:@sogni-ai/sogni-client=./tests/mockclient.js', '--outfile=' + str(bundle)],
                   cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    exercise(browser.new_page(viewport={'width': 1080, 'height': 820}), bundle)
    browser.close()
print('PASS · Docker photo uploads, hosted image edits, first and last frame, and H3 reference video')
