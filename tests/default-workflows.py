"""Defaults apply on startup and media changes, never over an open draft."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'


def serve(route):
    url = urlsplit(route.request.url)
    if url.netloc != 'studio.example':
        return route.abort()
    if url.path == '/status':
        return route.fulfill(json={'running': False, 'message': 'Ready', 'jobs': []})
    if url.path == '/archive/status':
        return route.fulfill(json={'enabled': False, 'items': []})
    asset = WEB / (url.path.lstrip('/') or 'index.html')
    if asset.parent == WEB and asset.is_file():
        return route.fulfill(path=asset)
    route.abort()


def exercise(page, mobile):
    page.route('**/*', serve)
    if mobile:
        page.add_init_script('window.Takechain = {}')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(6000)
    page.goto('https://studio.example/')
    click, loc, select = page.click, page.locator, page.select_option
    workflow = loc('#workflow')
    video, image = '#defaultVideoWorkflow', '#defaultImageWorkflow'
    expect(loc('#add')).to_be_enabled()
    expect(workflow).to_have_value('Reference to video')
    expect(loc('#model')).to_have_value('minimax-h3-fastvideo-omni-int8_r2v_turbo')
    page.fill('#s0', 'Keep my video draft')
    click('#account')
    expect(loc(video)).to_have_value('Reference to video')
    expect(loc(image)).to_have_value('Text to image')
    select(video, 'Text to video')
    select(image, 'Edit image')
    click('#closeKey')
    expect(workflow).to_have_value('Reference to video')
    expect(loc('#s0')).to_have_value('Keep my video draft')
    click('#choices [data-medium=image]')
    expect(workflow).to_have_value('Edit image')
    click('#choices [data-medium=video]')
    expect(workflow).to_have_value('Text to video')
    select('#workflow', 'Reference to video')
    page.reload()
    expect(workflow).to_have_value('Text to video')
    click('#choices [data-medium=image]')
    expect(workflow).to_have_value('Edit image')

    click('#account')
    select(video, 'tool:generate_video')
    select(image, 'tool:generate_image')
    page.reload()
    expect(workflow).to_have_value('tool:generate_video')
    expect(loc('#choices .selected')).to_have_text('Video')
    expect(loc('#brief')).to_be_visible()
    click('#choices [data-medium=image]')
    expect(workflow).to_have_value('tool:generate_image')
    expect(loc('#choices .selected')).to_have_text('Image')
    select('#workflow', 'Text to image')
    click('#account')
    click('#resetWorkflows')
    expect(loc(video)).to_have_value('Reference to video')
    expect(loc(image)).to_have_value('Text to image')
    page.reload()
    expect(workflow).to_have_value('Reference to video')

    # Unavailable preferences fall back locally, including after catalog changes.
    page.evaluate("""localStorage.setItem('takechain.defaultWorkflows',
        JSON.stringify({video:'tool:missing', image:'Old model group'}))""")
    page.reload()
    expect(workflow).to_have_value('Reference to video')
    click('#account')
    expect(loc(image)).to_have_value('Text to image')
    page.evaluate("""() => { Storage.prototype.setItem = () => { throw Error('Out of space') } }""")
    select(video, 'Text to video')
    expect(loc('#feedback')).to_contain_text('Storage unavailable')
    click('#closeKey')
    click('#choices [data-medium=image]')
    click('#choices [data-medium=video]')
    expect(workflow).to_have_value('Text to video')
    assert not errors, errors


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 390 if mobile else 1280, 'height': 840})
        exercise(page, mobile)
        page.close()
    browser.close()
print('PASS · Android and Docker workflow defaults, persistence, reset, cloud tools and unavailable storage')
