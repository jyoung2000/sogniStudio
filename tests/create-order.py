"""Check the setup-first Create flow against the production bundle, offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'
ORIGIN = 'https://studio.example/'
PHOTO = Path(os.environ['TEST_DIR']) / 'face.png'


def serve(route):
    request = route.request
    if request.method == 'GET' and request.url.startswith(ORIGIN):
        asset = WEB / (urlsplit(request.url).path.lstrip('/') or 'index.html')
        if asset.parent == WEB and asset.is_file():
            return route.fulfill(path=asset)
    route.abort()


def check_flow(page, prompt, *controls):
    # Keyboard and visual order must agree. The queue button follows the
    # whole prompt card and must not float over the setup controls.
    for selector in (*controls, prompt, '#add'):
        expect(page.locator(selector)).to_be_visible()
    order = page.evaluate("""([controls, prompt]) => {
        const before = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
            && a.getBoundingClientRect().bottom <= b.getBoundingClientRect().top
        const card = document.querySelector('#director')
        const add = document.querySelector('#add')
        return card.contains(document.querySelector(prompt))
            && controls.every(selector => before(document.querySelector(selector), card))
            && before(card, add)
            && [add, add.closest('.addBar')].every(el => !['sticky', 'fixed'].includes(getComputedStyle(el).position))
    }""", [controls, prompt])
    assert order, (controls, prompt, page.viewport_size)
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def exercise(page):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    page.add_init_script('window.Takechain = {}')
    page.goto(ORIGIN)
    expect(page.locator('#add')).to_be_enabled()
    controls = ('#modelCard', '#workflow', '#references', '#styleTab', '#createAdvanced')
    check_flow(page, '#s0', *controls, '#h3')

    # Configure everything first, then revisit the setup after writing.
    page.select_option('#workflow', 'Reference to video')
    page.set_input_files('#refs', PHOTO)
    expect(page.locator('.asset')).to_have_count(1)
    page.click('#styleTab')
    expect(page.locator('#s0')).to_be_visible()
    page.click('[data-look=film]')
    page.click('#applyStyle')
    expect(page.locator('#s0')).to_have_value('')
    expect(page.locator('#styleSummary')).to_contain_text('Cinematic')
    page.fill('#s0', 'Follow the ship into the harbor.')
    page.set_input_files('#refs', PHOTO)
    expect(page.locator('.asset')).to_have_count(2)
    page.click('#editStyle')
    page.click('[data-look=watercolor]')
    page.click('#applyStyle')
    expect(page.locator('#s0')).to_have_value('Follow the ship into the harbor.')
    check_flow(page, '#s0', *controls, '#styleSummary')

    # Opening Screenwriter keeps its settings above the final prompt.
    page.click('#openWriter')
    expect(page.locator('#ai')).to_be_visible()
    assert page.evaluate("document.querySelector('#ai').getBoundingClientRect().bottom < document.querySelector('#s0').getBoundingClientRect().top")
    page.click('#openWriter')
    page.click('#choices [data-medium=image]')
    check_flow(page, '#s0', *controls)
    page.select_option('#workflow', 'tool:generate_image')
    check_flow(page, '#brief', '#workflow', '#cloudModel', '#styleTab', '#createAdvanced')
    page.fill('#brief', 'A ship at dawn')
    assert 'A ship at dawn' in page.input_value('#plan')
    assert not errors, errors


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for width in (390, 1280):
        page = browser.new_page(viewport={'width': width, 'height': 844})
        page.set_default_timeout(6000)
        exercise(page)
        page.close()
    browser.close()
print('PASS · Workflow, references and style before video, image and hosted prompts on phone and desktop')
