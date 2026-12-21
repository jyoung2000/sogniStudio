"""Create image drafts in both layouts with offline queue storage and no API key."""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import ANDROID, DOCKER, STORAGE, SNAPSHOT, photo

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
KLEIN = 'flux3_image_klein_sd_int8_convrot'
KREA = 'krea2_general_edit_v2'
QWEN = 'qwen_image_edit_2511_fp8'
MING = 'ming_image_02_design_int8_convrot'
GUIDE = 'z_image_turbo_bf16'


def exercise(page, bundle, mobile):
    errors = []

    def serve(route):
        url = urlsplit(route.request.url)
        asset = WEB / (url.path.lstrip('/') or 'index.html')
        if url.netloc == 'studio.test' and route.request.method == 'GET':
            if url.path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('dialog', lambda dialog: dialog.accept())
    page.on('console', lambda msg: errors.append(msg.text) if msg.text.startswith('Unexpected') else None)
    page.add_init_script(STORAGE + (ANDROID if mobile else DOCKER))
    page.set_default_timeout(6000)
    page.goto('https://studio.test/')
    click, loc = page.click, page.locator
    expect(loc('#add')).to_be_enabled()
    click('#choices [data-medium=image]')
    page.select_option('#workflow', 'Reference to image')
    expect(loc('#pick')).to_have_value(KLEIN)

    def select(model):
        click('#browseModel')
        expect(loc('#modelWorkflow')).to_have_value('Reference to image')
        expect(loc('.modelEntry[title="' + GUIDE + '"]')).to_have_count(0)
        loc('.modelEntry[title="' + model + '"]').click()
        expect(loc('#workflow')).to_have_value('Reference to image')
        expect(loc('#pick')).to_have_value(model)

    def blocked(pattern, count):
        click('#add')
        expect(loc('#note')).to_have_text(re.compile(pattern, re.I))
        expect(loc('#create')).to_be_visible()
        assert len(page.evaluate(SNAPSHOT)) == count

    def save(model, count, images):
        click('#add')
        expect(loc('#queue .job')).to_have_count(count)
        row = page.evaluate(SNAPSHOT)[-1]
        assert row['mode'] == 'single' and row['model'] == model
        assert [item['bytes'] for item in row['refs']] == [
            base64.b64encode(f['buffer']).decode() for f in images]
        click('[data-tab=create]')
        return row

    page.fill('#s0', 'Combine both photos.')
    blocked('.*(photo|image).*', 0)
    select(KREA)
    expect(loc('#refHint')).to_contain_text('2')
    images = [photo(page, 'scene', 'blue'), photo(page, 'detail', 'green')]
    page.set_input_files('#refs', images)
    expect(loc('.asset .tag')).to_have_text(['@image1', '@image2'])
    prompt = 'Place @image2 in @image1'
    page.fill('#s0', prompt)
    for count, model in enumerate([KREA, KLEIN], 1):
        if count == 2:
            select(model)
        row = save(model, count, images)
        assert row['shots'] == [prompt] and row['singlePrompt'] == 'Place Image 2 in Image 1'
        assert row['params']['contextImages'] == ['@image1', '@image2']

    select(QWEN)
    click('#browser details summary')
    settings = {'seed': 0, 'contextImages': ['@image2', '@image1']}
    page.fill('#options', json.dumps(settings))
    row = save(QWEN, 3, images)
    assert row['params'] == settings and row['singlePrompt'] == 'Place Image 1 in Image 2'

    select(MING)
    blocked('.*(one|1).*', 3)
    click('[aria-label="Remove @image2"]')
    page.fill('#s0', 'Paint the scene at night.')
    row = save(MING, 4, images[:1])
    assert row['params']['contextImages'] == ['@image1']
    page.select_option('#workflow', 'Text to image')
    expect(loc('#pick')).to_have_value(GUIDE)
    row = save(GUIDE, 5, images[:1])
    assert row['params']['startingImage'] == '@image1' and 'contextImages' not in row['params']

    # A removed tag stays retired. Use ten distinct photos to catch the old
    # video upload cap, partial rejection, and confusing @image1 with @image11.
    page.select_option('#workflow', 'Reference to image')
    expect(loc('#pick')).to_have_value(KLEIN)
    extras = [photo(page, 'scene' + str(i), 'rgb(10,50,' + str(i * 20) + ')') for i in range(9)]
    page.set_input_files('#refs', extras)
    expect(loc('.asset .tag')).to_have_count(10)
    page.set_input_files('#refs', images[1])
    expect(loc('#assetmsg')).to_contain_text('10')
    expect(loc('.asset .tag')).to_have_count(10)
    page.fill('#s0', 'Combine @image1 with @image11')
    row = save(KLEIN, 6, images[:1] + extras)
    assert row['singlePrompt'] == 'Combine Image 1 with Image 10'
    assert row['params']['contextImages'] == ['@image1'] + ['@image' + str(i) for i in range(3, 12)]
    # Restore the dual-purpose model in its original workflow, including
    # all ten reference tags. Opening a history entry must never resubmit it.
    page.evaluate("()=>queue(rows=>Object.assign(rows[5],{state:'Done',completed:1,finished:Date.now()}))")
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('[data-tab=history]')
    loc('#historyList .record button.primary').first.click()
    expect(loc('#workflow')).to_have_value('Reference to image')
    expect(loc('#pick')).to_have_value(KLEIN)
    expect(loc('.asset .tag')).to_have_count(10)
    expect(loc('#queue .job')).to_have_count(6)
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
print('PASS · Android and Docker image upload order, manual references, guide images and missing inputs')
