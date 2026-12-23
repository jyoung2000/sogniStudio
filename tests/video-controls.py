"""Exercise video sizes, queue persistence and workflow-specific parameters offline."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import ANDROID, DOCKER, STORAGE, photo

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'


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
        if not mobile and url.netloc == 'studio.test' and url.path == '/assets/upload':
            assert route.request.method == 'POST'
            assert 'api-key' not in route.request.headers
            assert route.request.headers['x-takechain'] == '1'
            return route.fulfill(json={'items': [], 'forever': False})
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('console', lambda msg: errors.append(msg.text) if msg.text.startswith('Unexpected') else None)
    page.add_init_script(STORAGE + (ANDROID if mobile else DOCKER))
    page.set_default_timeout(6000)
    page.goto('https://studio.test/')
    click, loc, select = page.click, page.locator, page.select_option
    ratios, sizes = '#formatIcons [data-shape', '#videoResolutions [data-video-resolution'

    def shape(name):
        click(ratios + '=' + name + ']')
        expect(loc(ratios + '=' + name + ']')).to_have_attribute('aria-pressed', 'true')

    def quality(tier):
        button = sizes + '="' + tier + '"]'
        click(button)
        expect(loc(button)).to_have_attribute('aria-pressed', 'true')

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        for button in loc('#videoSizePanel button:visible').all():
            assert button.evaluate("b=>b.clientWidth>=44 && b.clientHeight>=44 && b.scrollWidth<=b.clientWidth")

    expect(loc('#add')).to_be_enabled()
    expect(loc(ratios + ']:visible svg')).to_have_count(3)
    expect(loc(sizes + ']:visible svg')).to_have_count(4)
    expect(loc('#videoPixels')).to_have_text('1344 × 768 px')
    fits()
    page.set_input_files('#refs', photo(page, 'river', 'teal'))
    expect(loc('.asset .tag')).to_have_text('@image1')
    prompt = 'Follow a boat along @image1.'
    page.fill('#s0', prompt)
    shape('portrait')
    quality('544')
    expect(loc('#videoPixels')).to_have_text('544 × 960 px')

    # Never upgrade a model silently or discard the existing draft.
    model = loc('#model').input_value()
    page.once('dialog', lambda d: d.dismiss())
    click(sizes + '="1080"]')
    expect(loc('#model')).to_have_value(model)
    expect(loc('#videoPixels')).to_have_text('544 × 960 px')
    page.on('dialog', lambda d: d.accept())
    quality('1080')
    expect(loc('#model')).to_have_value(model + '_2stage')
    expect(loc('#videoPixels')).to_have_text('1088 × 1920 px')
    expect(loc('#s0')).to_have_value(prompt)
    click('#add')
    expect(loc('#queue .job')).to_have_count(1)
    row = page.evaluate('async()=> (await queue())[0]')
    assert row['model'] == model + '_2stage' and row['videoResolution'] == '1080'
    assert row['portrait'] and len(row['refs']) == 1
    page.evaluate("()=>queue(rows=>Object.assign(rows[0],{state:'Done',completed:rows[0].shots.length,finished:Date.now()}))")
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('[data-tab=history]')
    loc('#historyList .record button.primary').first.click()
    expect(loc('#videoPixels')).to_have_text('1088 × 1920 px')
    expect(loc('.asset .tag')).to_have_text('@image1')
    expect(loc('#queue .job')).to_have_count(1)
    quality('1440')
    expect(loc('#videoPixels')).to_have_text('1536 × 2688 px')
    shape('square')
    expect(loc('#videoPixels')).to_have_text('1536 × 1536 px')

    # Direct models use SDK dimensions. Preserve custom and unrelated fields.
    if mobile:
        page.set_viewport_size({'width': 320, 'height': 750})
    select('#workflow', 'Text to video')
    click('#browseModel')
    click('.modelEntry[title="ltx25-22b-int8_t2v_distilled"]')
    expect(loc(ratios + ']:visible svg')).to_have_count(5)
    fits()
    click('#browser details summary')
    custom = dict(duration=5, width=832, height=768, seed=37)
    page.fill('#options', json.dumps(custom))
    expect(loc('#videoPixels')).to_have_text('832 × 768 px')
    expect(loc('#videoSizePanel [aria-pressed=true]')).to_have_count(0)
    assert json.loads(loc('#options').input_value()) == custom
    shape('tall')
    quality('720')
    assert json.loads(loc('#options').input_value()) == dict(custom, width=768, height=1024)
    page.fill('#options', '{')
    click(ratios + '=landscape]')
    expect(loc('#options')).to_have_value('{')

    # Simple hosted tools require different fields for each model family.
    def arguments():
        return json.loads(loc('#plan').input_value())['input']['steps'][0]['arguments']

    select('#workflow', 'tool:generate_video')
    select('#cloudModel', 'wan3.0-video')
    shape('tall')
    quality('1080')
    assert arguments()['ratio'] == '3:4' and arguments()['targetResolution'] == 1080
    fits()
    select('#cloudModel', 'minimax-h3-fasth3-t2v-turbo')
    expect(loc(ratios + ']:visible svg')).to_have_count(2)
    expect(loc(sizes + ']:visible svg')).to_have_count(1)
    shape('portrait')
    assert arguments()['aspectRatio'] == '9:16'
    assert 'ratio' not in arguments() and 'targetResolution' not in arguments()
    select('#cloudModel', 'minimax-h3-fasth3-t2v-turbo-2stage')
    quality('1440')
    assert arguments()['aspectRatio'] == '9:16' and arguments()['targetResolution'] == 1440
    select('#workflow', 'tool:upscale_video')
    select('#cloudModel', 'relayvsr')
    expect(loc('#formatIcons')).to_be_hidden()
    quality('2160')
    assert arguments()['targetResolution'] == 2160 and 'upscaleResolution' not in arguments()
    select('#cloudModel', 'flashvsr')
    expect(loc(sizes + '="2160"]')).to_have_count(0)
    assert 'targetResolution' not in arguments()
    click('#choices [data-medium=image]')
    expect(loc('#videoSizePanel')).to_be_hidden()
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
print('PASS · video icons, explicit model upgrades, history and direct/hosted sizes on Android and Docker')
