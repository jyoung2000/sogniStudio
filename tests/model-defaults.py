"""Workflow model choices on the production Create and Models panels."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'
REFERENCE = 'minimax-h3-ref2va-fp8_r2v_balanced'
TEXT = 'minimax-h3-fl2va-fp8_t2v'
PHOTO = 'qwen_image_edit_2511_fp8'
FLUX = 'flux3_image_klein_sd_int8_convrot'
FACTORY = 'minimax-h3-fastvideo-omni-int8_r2v_turbo'


def exercise(page, mobile):
    protection = False
    errors = []

    def serve(route):
        nonlocal protection
        url = urlsplit(route.request.url)
        if url.netloc != 'studio.example':
            errors.append('External request')
            return route.abort()
        if url.path in ('/status', '/unlimited-only'):
            if url.path == '/unlimited-only':
                protection = route.request.post_data_json['enabled']
            return route.fulfill(json={'running': False, 'message': 'Ready', 'jobs': [], 'unlimitedOnly': protection})
        if url.path == '/archive/status':
            return route.fulfill(json={'enabled': False, 'items': []})
        asset = WEB / (url.path.lstrip('/') or 'index.html')
        if asset.parent == WEB and asset.is_file():
            return route.fulfill(path=asset)
        route.abort()

    page.route('**/*', serve)
    if mobile:
        page.add_init_script('window.Takechain = {}')
    page.on('dialog', lambda d: d.accept())
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(6500)
    page.goto('https://studio.example/')
    click, loc, select = page.click, page.locator, page.select_option
    workflow = loc('#workflow')
    current = loc('#setDefaultModel')
    cloud = loc('#setDefaultCloud')
    expect(loc('#add')).to_be_enabled()
    expect(loc('#model')).to_have_value(FACTORY)
    page.fill('#s0', 'Keep this scene')

    def row(model):
        return loc('.modelEntry[title="' + model + '"]')

    # Pin without selecting the model or replacing an active draft.
    click('#browseModel')
    star = loc('.modelEntry[title="' + REFERENCE + '"] + .modelDefault')
    expect(star).to_have_attribute('aria-pressed', 'false')
    star.click()
    expect(star).to_have_attribute('aria-pressed', 'true')
    click('#backCreate')
    expect(loc('#model')).to_have_value(FACTORY)
    expect(loc('#s0')).to_have_value('Keep this scene')

    select('#workflow', 'Text to video')
    click('#browseModel')
    row(TEXT).click()
    current.click()
    expect(current).to_have_attribute('aria-pressed', 'true')
    page.reload()
    expect(loc('#model')).to_have_value(REFERENCE)
    expect(current).to_have_attribute('aria-pressed', 'true')
    select('#workflow', 'Text to video')
    expect(loc('#model')).to_have_value(TEXT)
    image = {'name': 'test.png', 'mimeType': 'image/png', 'buffer': current.screenshot()}
    page.set_input_files('#refs', image)
    expect(loc('#model')).to_have_value(REFERENCE)
    expect(workflow).to_have_value('Reference to video')

    # The same Qwen model can belong to two image workflows without
    # overriding the existing Edit image default.
    click('#choices [data-medium=image]')
    expect(workflow).to_have_value('Reference to image')
    expect(loc('#pick')).to_have_value(FLUX)
    click('[aria-label="Remove @image1"]')
    click('#browseModel')
    expect(loc('#modelWorkflow')).to_have_value('Reference to image')
    expect(row(PHOTO)).to_contain_text('Accepts photos')
    row(PHOTO).click()
    expect(workflow).to_have_value('Reference to image')
    current.click()
    select('#workflow', 'Edit image')
    expect(loc('#pick')).to_have_value('qwen_image_edit_2511_fp8_lightning')
    select('#workflow', 'Reference to image')
    expect(loc('#pick')).to_have_value(PHOTO)
    expect(current).to_have_attribute('aria-pressed', 'true')
    click('#browseModel')
    loc('.modelEntry[title="seedream-5-5"] + .modelDefault').click()
    click('#backCreate')
    expect(loc('#pick')).to_have_value(PHOTO)

    # Hosted choices are validated against the tool's own model options.
    select('#workflow', 'tool:generate_image')
    select('#cloudModel', 'krea-2-turbo')
    cloud.click()
    select('#workflow', 'tool:generate_video')
    select('#cloudModel', 'wan22')
    args = json.loads(page.input_value('#plan'))['input']['steps'][0]['arguments']
    assert args['videoModel'] == 'wan22' and 'model' not in args, args
    cloud.click()
    select('#workflow', 'tool:generate_image')
    expect(loc('#cloudModel')).to_have_value('krea-2-turbo')
    steps = json.loads(page.input_value('#plan'))['input']['steps']
    assert steps[0]['arguments']['model'] == 'krea-2-turbo'
    cloud.click()
    select('#workflow', 'tool:generate_video')
    expect(loc('#cloudModel')).to_have_value('wan22')
    args = json.loads(page.input_value('#plan'))['input']['steps'][0]['arguments']
    assert args['videoModel'] == 'wan22' and 'model' not in args, args
    select('#cloudModel', '')
    args = json.loads(page.input_value('#plan'))['input']['steps'][0]['arguments']
    assert 'videoModel' not in args and 'model' not in args, args
    select('#workflow', 'tool:generate_image')
    expect(loc('#cloudModel')).to_have_value('')
    # Check the other hosted selector families. Alias validation is local
    # to a tool, even when they share the same argument key.
    for tool, field, alias in (
        ('edit_image', 'model', 'qwen'),
        ('animate_photo', 'videoModel', 'minimax-h3-i2v-balanced'),
        ('generate_music', 'model', 'sft'),
    ):
        select('#workflow', 'tool:' + tool)
        select('#cloudModel', alias)
        cloud.click()
        select('#workflow', 'tool:generate_image')
        expect(loc('#cloudModel')).to_have_value('')
        select('#workflow', 'tool:' + tool)
        args = json.loads(page.input_value('#plan'))['input']['steps'][0]['arguments']
        assert args[field] == alias, args
        expect(cloud).to_have_attribute('aria-pressed', 'true')
    select('#workflow', 'tool:generate_video')
    select('#cloudModel', 'seedance2-6')
    expect(loc('#cloudCost')).to_contain_text('Premium Spark')

    # A protected session excludes paid-only workflows and hosted tools
    # without overwriting a configured preference or replacing the draft.
    click('#choices [data-medium=video]')
    select('#workflow', 'Multi-input video')
    click('#browseModel')
    row('happywan-prime').click()
    current.click()
    page.fill('#s0', 'A boat at dawn')
    click('#account')
    loc('#unlimitedOnly').check()
    expect(loc('#unlimitedOnly')).to_be_enabled()
    click('#closeKey')
    expect(loc('#s0')).to_have_value('A boat at dawn')
    assert not loc('#workflow option[value^="tool:"]').count()
    assert not loc('#workflow option[value="Multi-input video"]').count()
    click('#browseModel')
    click('#allModels')
    expect(loc('#includedOnly')).to_be_checked()
    expect(loc('#includedOnly')).to_be_disabled()
    assert not loc('.modelEntry .planBadge:not([data-coverage=included])').count()
    click('#backCreate')
    select('#workflow', 'Reference to video')
    expect(loc('#model')).to_have_value(REFERENCE)
    page.set_input_files('#refs', image)
    click('#choices [data-medium=image]')
    expect(workflow).to_have_value('Reference to image')
    expect(loc('#pick')).to_have_value(FLUX)
    expect(current).to_have_attribute('aria-pressed', 'false')
    assert not loc('#workflow option[value^="tool:"]').count()
    click('#browseModel')
    expect(row('seedream-5-5')).to_have_count(0)
    click('#backCreate')
    click('#account')
    loc('#unlimitedOnly').uncheck()
    expect(loc('#unlimitedOnly')).to_be_enabled()
    click('#closeKey')
    click('#choices [data-medium=video]')
    select('#workflow', 'Multi-input video')
    expect(loc('#pick')).to_have_value('happywan-prime')

    # Clearing a model preference leaves the selected model alone.
    select('#workflow', 'Reference to video')
    current.click()
    expect(current).to_have_attribute('aria-pressed', 'false')
    expect(loc('#model')).to_have_value(REFERENCE)
    page.reload()
    expect(loc('#model')).to_have_value(FACTORY)
    page.evaluate("""() => localStorage.setItem('takechain.defaultModels', JSON.stringify({
        'video:Reference to video':'missing-id', 'video:Text to video':'happywan-prime',
        'cloud:generate_video':'not-an-available-model'
    }))""")
    page.reload()
    expect(loc('#model')).to_have_value(FACTORY)
    select('#workflow', 'Text to video')
    expect(loc('#model')).to_have_value('minimax-h3-fastvideo-int8_t2v_turbo')
    select('#workflow', 'tool:generate_video')
    expect(loc('#cloudModel')).to_have_value('')
    assert not errors, errors


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 390 if mobile else 1280, 'height': 844})
        exercise(page, mobile)
        page.close()
    browser.close()
print('PASS · Android and Docker model defaults by workflow, reference images, protection, reset and unavailable models')
