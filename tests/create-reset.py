"""Pull from the top of Create or use the keyboard. Never restart the app."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from reuse import ANDROID, DOCKER, STORAGE, SNAPSHOT, photo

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
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('console', lambda msg: errors.append(msg.text) if msg.text.startswith('Unexpected') else None)
    page.add_init_script(STORAGE + (ANDROID if mobile else DOCKER) + """
    window.revoked=[]
    const revoke=URL.revokeObjectURL
    URL.revokeObjectURL=url=>{revoked.push(url);revoke(url)}
    """)
    page.set_default_timeout(6000)
    page.goto('https://studio.test/')
    click, loc, select = page.click, page.locator, page.select_option
    expect(loc('#add')).to_be_enabled()
    expect(loc('#resetCreate')).to_have_accessible_name('Reset Create form')
    # True touch dispatch exercises Chromium's scrolling and native refresh behavior.
    session = page.context.new_cdp_session(page)
    x = page.viewport_size['width'] // 2 - 40

    def drag(start=104, end=260, cancel=False, inspect=False):
        if mobile:
            def touch(what, y=None):
                session.send('Input.dispatchTouchEvent', {
                    'type': 'touch' + what, 'touchPoints': [] if y is None else [{'x': x, 'y': y}]
                })
            touch('Start', start)
            touch('Move', start + 24)
            touch('Move', end)
        else:
            page.mouse.move(x, start)
            page.mouse.down()
            page.mouse.move(x, end, steps=7)
        if inspect:
            expect(loc('#pullReset')).to_have_text('Release to reset form')
            expect(loc('#pullReset')).to_be_visible()
        if mobile:
            touch('Cancel' if cancel else 'End')
        else:
            if cancel:
                page.keyboard.press('Escape')
            page.mouse.up()
        expect(loc('#pullReset')).to_be_hidden()

    def top():
        page.evaluate('window.scrollTo(0,0)')

    # Preserve a queue entry and its own attachment even when it also
    # belongs to the current draft. A sentinel detects an accidental reload.
    page.evaluate("window.withoutReload=true")
    page.set_input_files('#refs', photo(page, 'river', 'teal'))
    expect(loc('.asset .tag')).to_have_text('@image1')
    click('#showPersonas')
    page.fill('#personaName', 'Nova')
    page.fill('#personaDescription', 'Copper flight suit')
    page.set_input_files('#personaPhotos', photo(page, 'flight', 'orange'))
    expect(loc('.pp-photo')).to_have_count(1)
    click('#personaSaveUse')
    expect(loc('#cast img')).to_have_count(1)
    page.fill('#s0', 'A boat with @Nova near @image1')
    click('#add')
    expect(loc('#queue .job')).to_have_count(1)
    before = page.evaluate(SNAPSHOT)
    click('[data-tab=create]')
    click('[data-secs="60"]')
    click('[data-shape=portrait]')
    click('[data-video-resolution="544"]')
    click('#perShot')
    loc('#shotTabs button').nth(1).click()
    page.fill('#s1', 'Cut to the river.')
    click('#styleTab')
    click('[data-look=film]')
    page.fill('#visualNotes', 'Orange and teal')
    click('#applyStyle')
    click('#createAdvanced > summary')
    page.fill('#copies', '4')
    page.uncheck('#pin')
    page.fill('#identity', 'Daytime')
    click('#openWriter')
    page.fill('#writerNotes', 'Every shot on a tripod')
    select('#genre', 'Cinematic')
    urls = page.locator('#cast img, .asset img').evaluate_all('imgs=>imgs.map(x=>x.src)')
    assert len(urls) == 2
    # No reset on scroll toward the top, a short tug, a cancelled gesture,
    # a drag starting away from the top controls, or a different tab.
    page.evaluate('window.scrollTo(0,300)')
    drag()
    top()
    drag(end=164)
    drag(start=312, end=460)
    drag(cancel=True, inspect=True)
    click('[data-tab=history]')
    drag()
    click('[data-tab=create]')
    expect(loc('#s1')).to_have_value('Cut to the river.')
    click('#account')
    page.fill('#key', 'unsaved-session-only')
    click('#closeKey')
    top()
    drag(inspect=True)
    expect(loc('#workflow')).to_have_value('Reference to video')
    expect(loc('#length')).to_have_value('30')
    expect(loc('#copies')).to_have_value('1')
    expect(loc('#pin')).to_be_checked()
    expect(loc('#wholePrompt')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#videoPixels')).to_have_text('1344 × 768 px')
    expect(loc('#styleSummary')).to_be_hidden()
    expect(loc('#create details[open]')).to_have_count(0)
    expect(loc('#cast img, .asset, #missingInputs input')).to_have_count(0)
    assert all(not value for value in loc('#create textarea:not(#options)').evaluate_all('els=>els.map(e=>e.value)'))
    assert page.evaluate('urls=>urls.every(url=>revoked.includes(url))', urls)
    assert page.evaluate(SNAPSHOT) == before
    click('#perShot')
    expect(loc('#s0')).to_have_value('')
    click('#showPersonas')
    expect(loc('#personas')).to_contain_text('Nova')
    click('[data-tab=create]')

    # A reset respects the active medium, personal defaults and starred
    # models. Dismissing the keyboard button's confirmation retains the form.
    click('#account')
    select('#defaultVideoWorkflow', 'Text to video')
    select('#defaultImageWorkflow', 'tool:generate_image')
    click('#closeKey')
    select('#workflow', 'Text to video')
    click('#browseModel')
    model = 'ltx25-22b-int8_t2v_distilled'
    click('.modelEntry[title="'+model+'"]')
    click('#setDefaultModel')
    page.fill('#seconds', '7')
    select('#workflow', 'tool:generate_video')
    page.fill('#brief', 'A cloud video')
    page.fill('#cloudSeconds', '8')
    top()
    drag(inspect=True)
    expect(loc('#workflow')).to_have_value('Text to video')
    expect(loc('#pick')).to_have_value(model)
    expect(loc('#seconds')).to_have_value('5')
    expect(loc('#cloudSeconds')).to_have_value('')
    expect(loc('#brief')).to_have_value('')
    expect(loc('#plan')).to_have_value('')
    click('#choices [data-medium=image]')
    select('#workflow', 'Reference to image')
    page.set_input_files('#refs', photo(page, 'other', 'purple'))
    expect(loc('.asset .tag')).to_have_text('@image1')
    page.fill('#s0', 'A portrait')
    page.once('dialog', lambda dialog: dialog.dismiss())
    loc('#resetCreate').press('Enter')
    expect(loc('#s0')).to_have_value('A portrait')
    page.once('dialog', lambda dialog: dialog.accept())
    loc('#resetCreate').press('Enter')
    expect(loc('#choices .selected')).to_have_text('Image')
    expect(loc('#workflow')).to_have_value('tool:generate_image')
    expect(loc('#s0')).to_have_value('')
    expect(loc('.asset')).to_have_count(0)
    args = json.loads(page.input_value('#plan'))['input']['steps'][0]['arguments']
    assert args.get('prompt') == '' and args['width'] == args['height'] == 1024
    assert page.evaluate('window.withoutReload && !scrollY && document.documentElement.scrollWidth<=innerWidth')
    assert page.evaluate(SNAPSHOT) == before
    expect(loc('#key')).to_have_value('unsaved-session-only')
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:isomorphic-ws=./socket.js', '--outfile=' + str(bundle)], cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 390 if mobile else 1200, 'height': 850},
                                has_touch=mobile, is_mobile=mobile, service_workers='block')
        exercise(page, bundle, mobile)
        page.close()
    browser.close()
print('PASS · Android touch, Docker mouse, reset defaults, preserved queue, persona and model settings')
