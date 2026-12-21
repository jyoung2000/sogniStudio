"""Browser regression tests for local prompt and style libraries.

Bundle the web app first. Run with CHROMIUM=/path/to/chromium python tests/saved-ui.py.
Both Android and Docker paths run offline, without an account or test media.
"""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(browser, url, mobile):
    context = browser.new_context(viewport={'width': 392, 'height': 860}, service_workers='block')
    page = context.new_page()
    page.set_default_timeout(7000)
    errors, blocked, confirms = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: blocked.append(socket.url))
    accept = True

    def dialog(box):
        confirms.append((box.type, box.message))
        box.accept() if accept else box.dismiss()

    def route(req):
        request = req.request
        path = urlsplit(request.url).path
        if request.method == 'GET' and request.url.startswith(url):
            if not mobile and path == '/status':
                return req.fulfill(json={'jobs': [], 'running': False, 'message': 'Ready'})
            if not mobile and path == '/archive/status':
                return req.fulfill(json={'enabled': False, 'running': False, 'items': []})
            if path in ('/', '/style-stock.webp', '/style-bikes.webp') or path.endswith(('.html', '.css', '.js', '.wasm', '.json', '.ico')):
                return req.continue_()
        blocked.append((request.method, request.url))
        req.abort()

    page.route('**/*', route)
    page.on('dialog', dialog)
    if mobile:
        page.add_init_script("""
          window.Takechain = {
            loadApiKey: () => '',
            archive: action => {
              if (action !== 'status') throw Error('Unexpected backup action')
              return '{"enabled":false,"running":false,"items":[]}'
            },
            rest: () => { console.error('unexpected remote call') },
            background: () => { console.error('unexpected render') }
          }
        """)
        page.on('console', lambda msg: blocked.append(msg.text) if msg.text.startswith('unexpected ') else None)

    click, fill, loc = page.click, page.fill, page.locator
    modal, cards = loc('#savedDialog'), loc('#savedDialog .savedEntry')

    def reload():
        page.reload()
        expect(loc('#add')).to_be_enabled()
        expect(loc('#s0')).to_be_visible()

    def save(kind, name, scope=None):
        click('#save' + kind)
        expect(modal).to_be_visible()
        if scope is not None:
            page.select_option('#savedScope', scope)
        fill('#savedName', name)
        click('#saveEntry')
        expect(modal).not_to_be_visible()

    def open_library(kind):
        click('#my' + kind + 's')
        expect(modal).to_be_visible()
        expect(loc('#savedSearch')).to_be_visible()
        fill('#savedSearch', '')

    def action(name, what):
        entry = cards.filter(has_text=name)
        expect(entry).to_have_count(1)
        entry.locator('[data-action=' + what + ']').click()

    def check_width():
        for width in (320, 392, 768, 392):
            page.set_viewport_size({'width': width, 'height': 860})
            assert page.evaluate('document.body.scrollWidth <= innerWidth'), width
            assert modal.evaluate('d => d.scrollWidth <= d.clientWidth + 1'), width

    def use(name):
        action(name, 'use')
        expect(modal).not_to_be_visible()

    page.goto(url)
    expect(loc('#add')).to_be_enabled()
    expect(loc('#h3')).to_be_visible()
    click('#perShot')
    click('#custom')
    fill('#minutes', '2')
    fill('#sec', '47')
    click('#applyTime')
    expect(loc('#shotTabs button')).to_have_count(12)
    shots = ['The ship enters the harbor.', 'A red sail unfurls.'] + [''] * 9 + ['Fade to black.']
    continuity = 'Keep the same brass telescope throughout.'
    for i in (0, 1, 11):
        loc('#shotTabs button').nth(i).click()
        fill('#s' + str(i), shots[i])
    click('#createAdvanced > summary')
    fill('#identity', continuity)
    save('Prompt', 'Harbor sequence', 'all')
    # Save a different shot from the one currently open.
    save('Prompt', 'Sail detail', '1')

    reload()
    open_library('Prompt')
    expect(cards).to_have_count(2)
    fill('#savedSearch', 'HARBOR')
    expect(cards).to_have_count(1)
    expect(cards.first).to_contain_text('Harbor sequence')
    fill('#savedSearch', '')
    check_width()
    action('Harbor sequence', 'pin')
    expect(cards.first).to_contain_text('Harbor sequence')

    # A saved shot can be used for a still without switching back to video.
    reload()
    click('#choices [data-medium=image]')
    model = page.input_value('#pick')
    fill('#s0', 'Preserve this unsaved image prompt')
    open_library('Prompt')
    expect(cards.first).to_contain_text('Harbor sequence')
    accept = False
    before = len(confirms)
    action('Sail detail', 'use')
    assert any(kind == 'confirm' for kind, _ in confirms[before:]), confirms
    expect(loc('#s0')).to_have_value('Preserve this unsaved image prompt')
    accept = True
    if not modal.is_visible():
        open_library('Prompt')
    use('Sail detail')
    expect(loc('#s0')).to_have_value(shots[1])
    expect(loc('#kind')).to_have_value('image')
    expect(loc('#pick')).to_have_value(model)

    # Styles combine a built-in look, editable notes and a separate strength.
    click('#styleTab')
    click('[data-look=film]')
    click('#strengths button:last-child')
    custom = 'Copper reflections\nFine blue shadows'
    fill('#visualNotes', custom)
    save('Style', 'Harbor palette')
    expect(loc('#activeStyleTitle')).to_have_text('Harbor palette')
    click('#resetStyle')
    fill('#visualNotes', 'Silver paper cutouts')
    click('#strengths button:first-child')
    save('Style', 'Silver cutouts')

    # Return to H3. The sequence must restore every slot, including blanks.
    reload()
    fill('#s0', 'A different scene')
    click('#createAdvanced > summary')
    fill('#identity', 'This note should be replaced.')
    open_library('Prompt')
    expect(cards).to_have_count(2)
    before = len(confirms)
    use('Harbor sequence')
    assert any(kind == 'confirm' for kind, _ in confirms[before:]), confirms
    expect(loc('#length')).to_have_value('167')
    expect(loc('#shotTabs button')).to_have_count(12)
    expect(loc('#identity')).to_have_value(continuity)
    for i, prompt in enumerate(shots):
        expect(loc('#s' + str(i))).to_have_value(prompt)

    click('#styleTab')
    open_library('Style')
    expect(cards).to_have_count(2)
    check_width()
    use('Harbor palette')
    expect(loc('#styleEditor')).to_be_visible()
    expect(loc('[data-look=film]')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#strengths button:last-child')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#visualNotes')).to_have_value(custom)
    fill('#visualNotes', 'Try a variation')
    open_library('Style')
    use('Silver cutouts')
    expect(loc('[data-look=none]')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#strengths button:first-child')).to_have_attribute('aria-pressed', 'true')
    expect(loc('#visualNotes')).to_have_value('Silver paper cutouts')
    open_library('Style')
    use('Harbor palette')
    expect(loc('#visualNotes')).to_have_value(custom)
    click('#applyStyle')
    expect(loc('#s0')).to_have_value(shots[0])

    open_library('Prompt')
    action('Sail detail', 'edit')
    expect(loc('#savedName')).to_have_value('Sail detail')
    fill('#savedName', 'Sail closeup')
    click('#saveEntry')
    expect(loc('#savedName')).not_to_be_visible()
    reload()
    open_library('Prompt')
    expect(cards.first).to_contain_text('Harbor sequence')
    action('Sail closeup', 'edit')
    before = len(confirms)
    click('#deleteEntry')
    assert any(kind == 'confirm' for kind, _ in confirms[before:]), confirms
    expect(loc('#deleteEntry')).not_to_be_visible()
    reload()
    open_library('Prompt')
    expect(cards).to_have_count(1)
    expect(cards.first).to_contain_text('Harbor sequence')
    click('#savedClose')

    # Include a named style in a cloud prompt, and restore both after a reload.
    page.select_option('#workflow', 'tool:generate_image')
    click('#styleTab')
    open_library('Style')
    use('Harbor palette')
    click('#applyStyle')
    fill('#brief', 'A mariner')
    click('#savePrompt')
    fill('#savedName', 'Portrait')
    page.check('#savedWithStyle')
    click('#saveEntry')
    expect(modal).not_to_be_visible()
    reload()
    page.select_option('#workflow', 'tool:generate_image')
    open_library('Prompt')
    use('Portrait')
    expect(loc('#brief')).to_have_value('A mariner')
    expect(loc('#editStyle')).to_contain_text('Harbor palette')
    expect(loc('#visualNotes')).to_have_value(custom)
    click('#clearStyle')
    fill('#brief', 'By the pier')
    open_library('Prompt')
    action('Portrait', 'append')
    expect(modal).not_to_be_visible()
    expect(loc('#brief')).to_have_value('By the pier\nA mariner')
    assert loc('#plan').evaluate('e=>JSON.parse(e.value).input.steps[0].arguments.prompt') == 'By the pier\nA mariner'
    expect(loc('#styleSummary')).not_to_be_visible()
    expect(loc('.job')).to_have_count(0)
    assert not errors, errors
    assert not blocked, blocked
    context.close()
    print('PASS ·', 'Android' if mobile else 'Docker', 'saved prompts and styles')


if __name__ == '__main__':
    web = Path(__file__).resolve().parents[1] / 'web'
    handler = partial(Handler, directory=str(web))
    with ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as runner:
                chromium = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
                try:
                    for android in (True, False):
                        exercise(chromium, 'http://127.0.0.1:%d/' % server.server_port, android)
                finally:
                    chromium.close()
        finally:
            server.shutdown()
