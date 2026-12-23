"""Run only the current copies from Create, using check.sh's offline SDKs."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(os.environ['TEST_DIR'])
ORIGIN = os.getenv('TEST_ORIGIN', 'http://127.0.0.1:8080')
assert urlsplit(ORIGIN).hostname == '127.0.0.1'
OLDER = 'Leave this sailboat waiting.'
CURRENT = 'Follow the ferry out of the harbor.'


def exercise(page, mobile):
    errors, dialogs, runs = [], [], []
    page.set_default_timeout(10000)
    page.on('pageerror', lambda e: errors.append(str(e)))

    def intercept(route):
        request = route.request
        path = urlsplit(request.url).path
        if not request.url.startswith(ORIGIN + '/'):
            return route.abort()
        if path.startswith('/sogni/'):
            return route.fulfill(status=403, json={})
        if mobile and path == '/app.js':
            return route.fulfill(path=ROOT / 'mockapp.js')
        if mobile and path == '/fixture':
            return route.fulfill(path=ROOT / 'test.mp4', content_type='video/mp4')
        if path in ('/run', '/run-selected'):
            runs.append((path, request.post_data_json))
        route.continue_()

    def answer(dialog):
        dialogs.append(dialog.message)
        if cancel:
            dialog.dismiss()
        else:
            dialog.accept()

    cancel = False
    page.route('**/*', intercept)
    page.on('dialog', answer)
    if mobile:
        page.add_init_script("""window.saves=[]
        window.Takechain={
          background(){},progress(){},start(name){saves.push(name)},write(){},finish(){},
          rest(id){setTimeout(()=>tcResponse(id,403,btoa('{}')),5)}
        }""")
    page.goto(ORIGIN)
    loc, click = page.locator, page.click
    generate = loc('#generateNow')
    jobs = loc('#queue .job')
    expect(generate).to_be_enabled()
    expect(generate).to_contain_text('Generate now', ignore_case=True)
    expect(loc('#workflow')).to_have_value('Reference to video')
    assert page.evaluate("""() => {
        const a=document.getElementById('add').getBoundingClientRect()
        const b=document.getElementById('generateNow').getBoundingClientRect()
        return Math.abs(a.top-b.top)<4 && (a.right<=b.left || b.right<=a.left)
            && document.documentElement.scrollWidth<=innerWidth
    }""")

    initial = jobs.count()
    click('[data-secs="15"]')
    page.fill('#s0','An empty harbor @')
    expect(loc('#mentionMenu')).to_be_visible()
    with page.expect_file_chooser() as chooser:
        loc('#mentionMenu button.mentionAdd').first.click()
    chooser.value.set_files(ROOT / 'face.png')
    expect(loc('#s0')).to_have_value('An empty harbor @image1 ')
    page.fill('#s0','On the pier @im')
    page.press('#s0','Enter')
    expect(loc('#s0')).to_have_value('On the pier @image1 ')
    expect(loc('#assets img')).to_have_count(1)
    if mobile:
        # The Android SDK fixture requires a video reference on every request.
        page.set_input_files('#videos', ROOT / 'motion.mp4')
        expect(loc('#assets video')).to_have_count(1)
    page.fill('#s0', OLDER)
    click('#add')
    expect(loc('#queueTab')).to_be_visible()
    expect(jobs).to_have_count(initial + 1)
    expect(jobs.nth(initial)).to_contain_text('Waiting')
    click('[data-tab=create]')
    page.fill('#s0', CURRENT)

    # A missing key and a cancelled high-cost request must not enqueue anything.
    generate.click()
    expect(loc('#settings')).to_be_visible()
    expect(jobs).to_have_count(initial + 1)
    expect(loc('#contentFilter')).not_to_be_checked()
    loc('#contentFilter').check()
    expect(loc('#filterState')).to_contain_text('off requested')
    page.fill('#key', 'fixture-only')
    click('#closeKey')
    click('#custom')
    page.fill('#minutes', '5')
    page.fill('#sec', '0')
    click('#applyTime')
    dialogs.clear()
    cancel = True
    generate.click()
    expect(generate).to_be_enabled()
    assert dialogs and not runs
    expect(jobs).to_have_count(initial + 1)
    cancel = False

    click('[data-secs="15"]')
    click('#createAdvanced > summary')
    page.fill('#copies', '2')
    if mobile:
        # Watch every update, even when Chromium finishes a short fixture
        # between two Playwright polls.
        page.evaluate('''()=>{
          window.progressSeen=[]
          const bar=document.querySelector('#directMeter')
          new MutationObserver(()=>progressSeen.push([bar.value,bar.getBoundingClientRect().width,
            document.querySelector('#queue').textContent])).observe(bar,{attributes:true})
        }''')
    generate.click()
    expect(generate).to_be_disabled()
    expect(loc('#create')).to_be_visible()
    expect(jobs).to_have_count(initial + 3)
    expect(jobs.nth(initial + 2)).to_contain_text('Done', timeout=90000)
    if mobile:
        assert page.evaluate("progressSeen.some(([v,w,text])=>v===0.43 && w>0 && text.includes('43%'))")
    expect(generate).to_be_enabled()
    expect(loc('#create')).to_be_visible()
    expect(loc('#s0')).to_have_value(CURRENT)
    expect(loc('#directMessage')).to_contain_text('Saved to Gallery', ignore_case=True)
    click('#directLink')
    expect(loc('#gallery')).to_be_visible()
    expect(jobs.nth(initial)).to_contain_text('Waiting')
    expect(jobs.nth(initial)).to_contain_text(OLDER)
    for index in (initial + 1, initial + 2):
        expect(jobs.nth(index)).to_contain_text(CURRENT)
        expect(jobs.nth(index)).to_contain_text('Done')

    if mobile:
        calls = page.evaluate('window.calls')
        assert len(calls) == 2 and all(CURRENT in call['text'] for call in calls)
        assert page.evaluate('new Set(saves).size') == 2
        expect(loc('#output video')).to_have_count(2)
    else:
        # Check the worker's own durable queue rather than only the UI.
        headers = {'x-takechain': '1'}
        status = page.request.get(ORIGIN + '/status', headers=headers).json()
        prior, first, second = status['jobs'][initial:]
        assert not prior['disableNSFWFilter'] and first['disableNSFWFilter'] and second['disableNSFWFilter']
        assert [j['shots'] for j in (prior, first, second)] == [[OLDER], [CURRENT], [CURRENT]]
        assert prior['state'] == 'Waiting' and not prior['completed'] and not prior['output']
        assert first['output'] and second['output'] and first['output'] != second['output']
        assert runs == [('/run-selected', {'uids': [first['uid'], second['uid']]})], runs
    click('[data-tab=queueTab]')
    waiting = jobs.nth(initial)
    waiting.get_by_role('button',name='Apply filter off to this job').click()
    expect(waiting).to_contain_text('Filter off requested')
    # Decode the actual saved exports both immediately and after reopening.
    for reopen in (False, True):
        if reopen:
            page.reload()
            expect(generate).to_be_enabled()
        click('[data-tab=queueTab]')
        expect(waiting).to_contain_text('Filter off requested')
        expect(jobs.nth(initial).locator('.queueThumb')).to_have_count(0)
        for index in (initial + 1, initial + 2):
            tile=jobs.nth(index).locator('.queueThumb')
            tile.scroll_into_view_if_needed()
            expect(tile.locator('img')).to_be_visible(timeout=16000)
            assert tile.locator('img').evaluate('i=>i.complete && i.naturalWidth>0 && i.naturalWidth<=360')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        tile.click()
        player=loc('#queuePlayer video')
        expect(player).to_be_visible()
        expect(player).to_have_js_property('paused',False)
        expect(player).not_to_have_js_property('currentTime',0)
        assert player.get_attribute('src')==tile.get_attribute('data-src')
        click('#queuePlayer button')
        expect(loc('#queuePlayer')).to_be_hidden()
        expect(player).not_to_have_attribute('src',tile.get_attribute('data-src'))
        expect(loc('#queueTab')).to_be_visible()
    if not mobile:
        for item in (prior, first, second):
            assert page.request.post(ORIGIN + '/remove/' + item['uid'], headers=headers).ok
    assert not errors, errors
    print('PASS ·', 'Android' if mobile else 'Docker',
          'Generate now runs only the current copies and respects missing keys and cancellation')


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 360 if mobile else 1200, 'height': 840})
        exercise(page, mobile)
        page.close()
    browser.close()
