"""Native workflow menus, including rebuilt catalogs and legacy WebViews."""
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


def check(page, selector):
    menu = page.locator(selector)
    expect(menu).to_be_visible()
    assert menu.evaluate("""s => {
        if (!s.options.length || !s.selectedOptions.length) return false
        if (s.dataset.workflowIcons === 'text') {
            return [...s.options].every(o => o.label !== o.text && o.label.endsWith(o.text))
        }
        const face = s.querySelector('selectedcontent')
        return getComputedStyle(s).appearance === 'base-select'
            && [...s.options].every(o => o.querySelector('svg[aria-hidden=true] path[d]'))
            && face.innerHTML === s.selectedOptions[0].innerHTML
    }"""), selector
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')


def exercise(page, legacy):
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', serve)
    page.add_init_script('window.Takechain = {}')
    if legacy:
        page.add_init_script('CSS.supports = () => false')
    page.goto('https://studio.example/')
    expect(page.locator('#add')).to_be_enabled()
    modern = page.evaluate("CSS.supports('appearance','base-select') && 'HTMLSelectedContentElement' in window")
    workflow = page.locator('#workflow')
    expect(workflow).to_have_attribute('data-workflow-icons', 'svg' if modern else 'text')
    check(page, '#workflow')
    if modern:
        workflow.click()
        option = workflow.locator('option[value="Text to video"]')
        expect(option.locator('svg')).to_be_visible()
        option.click()
        expect(workflow).to_have_value('Text to video')
        check(page, '#workflow')
    workflow.select_option('Recreate video · H3 Control')
    check(page, '#workflow')
    workflow.select_option('tool:generate_video')
    check(page, '#workflow')
    page.click('#choices [data-medium=image]')
    workflow.select_option('Reference to image')
    check(page, '#workflow')
    page.click('#browseModel')
    check(page, '#modelWorkflow')
    page.click('#models details summary')
    for media in ['audio', 'model', 'text', 'video']:
        page.click(f'#models [data-medium={media}]')
        check(page, '#modelWorkflow')
    page.click('#account')
    page.select_option('#defaultImageWorkflow', 'Edit image')
    check(page, '#defaultImageWorkflow')
    page.click('#resetWorkflows')
    check(page, '#defaultImageWorkflow')
    check(page, '#defaultVideoWorkflow')
    assert not errors, errors


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for legacy, width in [(False, 320), (True, 390)]:
        page = browser.new_page(viewport={'width': width, 'height': 844})
        page.set_default_timeout(6000)
        exercise(page, legacy)
        page.close()
    browser.close()
print('PASS · Workflow artwork for Create, Models, cloud tools and Settings, including native fallback')
