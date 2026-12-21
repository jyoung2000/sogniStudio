"""Check image presets, full manual control, and queue dimensions offline."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'


def serve(route):
    url = urlsplit(route.request.url)
    asset = WEB / (url.path.lstrip('/') or 'index.html')
    if url.netloc == 'studio.example' and asset.parent == WEB and asset.is_file():
        return route.fulfill(path=asset)
    route.abort()


def exercise(page):
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', serve)
    page.add_init_script('window.Takechain = {}')
    page.goto('https://studio.example/')
    click, loc, fill = page.click, page.locator, page.fill
    expect(loc('#add')).to_be_enabled()
    expect(loc('#dimensions')).to_be_hidden()
    click('#choices [data-medium=image]')
    expect(loc('#imageRatios svg')).to_have_count(5)
    expect(loc('#imageResolutions svg')).to_have_count(4)

    def check(w, h):
        options = json.loads(page.input_value('#options'))
        assert (options['width'], options['height']) == (w, h)
        expect(loc('#width')).to_have_value(str(w))
        expect(loc('#height')).to_have_value(str(h))
        expect(loc('#imagePixels')).to_have_text(f'{w} × {h} px')
        expect(loc('#imageResolutions [aria-pressed=true]')).to_have_attribute('data-image-size', f'{w}x{h}')
        expect(loc('#customDimensions')).to_be_hidden()
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    check(1024, 1024)
    click('[data-image-ratio="9:16"]')
    check(720, 1280)
    click('[data-image-size="1152x2048"]')
    check(1152, 2048)
    click('[data-image-ratio="16:9"]')
    check(2048, 1152)
    click('#imageCustom')
    expect(loc('#imageResolutionPanel')).to_be_hidden()
    fill('#width', '1120')
    fill('#height', '840')
    assert json.loads(page.input_value('#options')) == {'width': 1120, 'height': 840}

    # Restored projects use modelFields(), the same path as the advanced editor.
    click('#browser details summary')
    imported = {'width': 1152, 'height': 768, 'seed': 0, 'steps': 20, 'sizePreset': 'saved'}
    fill('#options', json.dumps(imported))
    expect(loc('#imageCustom')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#width')).to_be_visible()
    assert json.loads(page.input_value('#options')) == imported
    fill('#width', '1184')
    assert 'sizePreset' not in json.loads(page.input_value('#options'))
    fill('#options', json.dumps(imported))
    click('[data-image-ratio="4:3"]')
    check(1152, 864)
    expected = {'width': 1152, 'height': 864, 'seed': 0, 'steps': 20}
    assert json.loads(page.input_value('#options')) == expected
    fill('#options', '{"seed":')
    click('[data-image-ratio="1:1"]')
    expect(loc('#options')).to_have_value('{"seed":')
    fill('#options', json.dumps(expected))
    check(1152, 864)
    fill('#s0', 'A lighthouse')
    click('#add')
    expect(loc('.job')).to_have_count(1)
    saved = page.evaluate("""() => new Promise(resolve => {
        const r=indexedDB.open('Takechain03')
        r.onsuccess=()=>{
            const jobs=r.result.transaction('batch').objectStore('batch').get('queue')
            jobs.onsuccess=()=>resolve(jobs.result[0].params)
        }
    })""")
    assert saved == expected, saved
    click('nav [data-tab=create]')
    # These models enforce tighter output dimensions than the default.
    for model, ratio_count, size_count in [
        ('moss_image_sft_int8_convrot_steppe_2x', 1, 2),
        ('ming_image_02_design_int8_convrot', 5, 2),
        ('seedream-5-5', 5, 3),
    ]:
        click('#browseModel')
        click('#allModels')
        click(f'.modelEntry[title="{model}"]')
        expect(loc('#imageRatios button:visible')).to_have_count(ratio_count)
        expect(loc('#imageResolutions button:visible')).to_have_count(size_count)
        check(1024, 1024)
    page.select_option('#workflow', 'tool:generate_image')
    click('[data-image-ratio="16:9"]')
    def hosted():
        return json.loads(page.input_value('#plan'))['input']['steps'][0]['arguments']
    assert hosted()['width'] == 1280 and hosted()['height'] == 720
    click('#imageCustom')
    fill('#width', '1056')
    fill('#height', '704')
    assert hosted()['width'] == 1056 and hosted()['height'] == 704
    page.select_option('#workflow', 'tool:generate_video')
    expect(loc('#dimensions')).to_be_hidden()
    click('#choices [data-medium=image]')
    check(1024, 1024)
    click('#choices [data-medium=video]')
    expect(loc('#dimensions')).to_be_hidden()
    assert not errors, errors


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for width in (320, 1280):
        page = browser.new_page(viewport={'width': width, 'height': 844})
        page.set_default_timeout(6000)
        exercise(page)
        page.close()
    browser.close()
print('PASS · Image ratio and resolution icons, custom sizing, advanced settings and queued parameters')
