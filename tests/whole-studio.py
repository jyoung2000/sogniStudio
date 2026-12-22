"""Exercise one-prompt video, timed shot drafts and the Android queue offline."""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

WEB = Path(__file__).resolve().parents[1] / 'web'
ORIGIN = 'https://studio.example/'
MASTER = 'Follow a gull from the harbor to the lighthouse.'
IMPROVED = 'Track the gull from the harbor toward a lighthouse in warm evening light.'
T2V = 'minimax-h3-fastvideo-int8_t2v_turbo'

BRIDGE = """
window.calls = []
window.unexpected = []
window.Takechain = {
  loadApiKey: () => '',
  archive: () => '{"enabled":false,"items":[]}',
  background: () => unexpected.push('unexpected render'),
  rest(id, url, method, key, type, payload) {
    const reply = body => setTimeout(() => tcResponse(id, 200, btoa(JSON.stringify(body))), 5)
    if (key !== 'mock-key') unexpected.push('incorrect key')
    const path = new URL(url).pathname
    const account = {
      '/v2/account/me': {username:'Demo'},
      '/v1/subscriptions/status': {subscription:{active:true, tier:'unlimited'}},
      '/v4/account/balance': {spark:{net:'120', premiumCredit:'40'}}
    }
    if (method === 'GET' && account[path]) return reply({status:'success', data:account[path]})
    if (method !== 'POST' || path !== '/v1/chat/completions') {
      unexpected.push(path)
      return reply({})
    }
    const request = JSON.parse(payload)
    const brief = JSON.parse(request.messages[1].content)
    calls.push(brief)
    const shots = brief.shots.length === 1 ? [window.improved] :
        brief.shots.map((shot, i) => 'The gull flies over marker ' + (i + 1))
    if (window.truncate) shots.pop()
    reply({choices:[{message:{content:JSON.stringify({shots})}}]})
  }
}
"""


def queue(page):
    return page.evaluate("""() => new Promise((resolve, reject) => {
      const db = indexedDB.open('Takechain03')
      db.onsuccess = () => {
        const request = db.result.transaction('batch').objectStore('batch').get('queue')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
        db.result.close()
      }
      db.onerror = () => reject(db.error)
    })""")


def exercise(page):
    errors = []

    def intercept(route):
        request = route.request
        if request.method == 'GET' and request.url.startswith(ORIGIN):
            asset = WEB / (urlsplit(request.url).path.lstrip('/') or 'index.html')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
        errors.append(request.url)
        return route.abort()

    page.route('**/*', intercept)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    dialogs = []
    def answer(dialog):
        dialogs.append(dialog.message)
        dialog.accept()
    page.on('dialog', answer)
    page.set_default_timeout(7000)
    page.add_init_script(BRIDGE)
    page.goto(ORIGIN)
    click, loc, fill = page.click, page.locator, page.fill
    whole, separate = loc('#wholePrompt'), loc('#perShot')
    tabs = loc('#shotTabs button:visible')
    expect(loc('#add')).to_be_enabled()
    page.select_option('#workflow', 'Text to video')
    expect(loc('#workflow')).to_have_value('Text to video')
    expect(loc('#model')).to_have_value(T2V)
    expect(whole).to_have_attribute('aria-pressed', 'true')
    click('[data-secs="60"]')
    expect(loc('#length')).to_have_value('60')
    expect(tabs).to_have_count(0)
    fill('#s0', MASTER)

    for width in (320, 392, 768, 392):
        page.set_viewport_size({'width': width, 'height': 830})
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), width
    for shape in ('square', 'landscape', 'portrait'):
        icon = loc('#formatIcons [data-shape=' + shape + ']')
        icon.click()
        expect(icon).to_have_attribute('aria-pressed', 'true')

    # The two working drafts are independent, including the first shot.
    separate.click()
    expect(tabs).to_have_count(4)
    fill('#s0', 'Show the morning harbor.')
    tabs.nth(2).click()
    fill('#s2', 'The gull passes the pier.')
    whole.click()
    expect(loc('#s0')).to_have_value(MASTER)
    expect(tabs).to_have_count(0)
    separate.click()
    expect(loc('#s0')).to_have_value('Show the morning harbor.')
    expect(loc('#s2')).to_have_value('The gull passes the pier.')
    whole.click()

    # Saving the master prompt should preserve timing without exposing empty slots.
    click('#savePrompt')
    expect(loc('#savedShot0')).to_have_value(MASTER)
    expect(loc('#savedScope')).to_have_count(0)
    expect(loc('#savedShot1')).to_have_count(0)
    fill('#savedName', 'Coastal minute')
    click('#saveEntry')
    expect(loc('#savedDialog')).to_be_hidden()
    click('#add')
    expect(loc('.job')).to_have_count(1)
    job, = queue(page)
    assert job['mode'] == 'sequence' and job['promptMode'] == 'whole'
    assert job['model'] == T2V and job['duration'] == 60 and job['state'] == 'Waiting'
    assert job['shots'] == [MASTER, '', '', '']
    assert job['portrait'] and not job['square'] and not job['pin']
    assert not job['refs'] and job['promptIds']
    assert not page.evaluate('calls.length || unexpected.length'), page.evaluate('unexpected')

    # Reload from the real saved library over an unrelated per-shot draft.
    page.reload()
    expect(loc('#add')).to_be_enabled()
    page.select_option('#workflow', 'Text to video')
    click('[data-secs="30"]')
    separate.click()
    fill('#s0', 'Replace this scene')
    whole.click()
    expect(loc('#s0')).to_have_value('')
    dialogs.clear()
    click('#myPrompts')
    entry = loc('.savedEntry').filter(has_text='Coastal minute')
    expect(entry.locator('.savedGenerationCount')).to_contain_text('0')
    entry.locator('[data-action=use]').click()
    assert any('Replace the current sequence' in q for q in dialogs), dialogs
    expect(loc('#savedDialog')).to_be_hidden()
    expect(whole).to_have_attribute('aria-pressed', 'true')
    expect(loc('#length')).to_have_value('60')
    expect(loc('#s0')).to_have_value(MASTER)
    expect(tabs).to_have_count(0)

    # A polish uses the full minute. Splitting the improved prompt uses four slots.
    click('#account')
    fill('#key', 'mock-key')
    expect(loc('#learningShare')).to_be_enabled()
    click('#closeKey')
    page.evaluate('value => { window.improved = value }', IMPROVED)
    click('#openWriter')
    click('#previewH3')
    expect(loc('#h3Requests details')).to_have_count(4)
    expect(loc('#h3Requests pre').first).to_contain_text('integrated_multimodal_description')
    click('#closeH3')
    assert not page.evaluate('calls.length')
    click('#ai')
    expect(loc('#s0')).to_have_value(IMPROVED)
    expect(whole).to_have_attribute('aria-pressed', 'true')
    expect(tabs).to_have_count(0)
    first, = page.evaluate('calls')
    assert first['targetModel'] == T2V
    shot, = first['shots']
    assert shot['seconds'] == 60 and shot['prompt'] == MASTER
    click('#expandShots')
    expect(separate).to_have_attribute('aria-pressed', 'true')
    expect(tabs).to_have_count(4)
    for i in range(4):
        expect(loc('#s' + str(i))).to_have_value('The gull flies over marker ' + str(i + 1))
    _, second = page.evaluate('calls')
    assert second['targetModel'] == T2V
    assert [shot['seconds'] for shot in second['shots']] == [15] * 4
    assert [shot['start'] for shot in second['shots']] == [0, 15, 30, 45]
    assert second['shots'][0]['prompt'] == IMPROVED
    click('#undo')
    expect(whole).to_have_attribute('aria-pressed', 'true')
    expect(loc('#s0')).to_have_value(IMPROVED)
    expect(tabs).to_have_count(0)
    # An incomplete response must leave both the master and an existing shot script intact.
    separate.click()
    tabs.nth(3).click()
    fill('#s3', 'Land on the lighthouse roof.')
    whole.click()
    page.evaluate('window.truncate = true')
    click('#expandShots')
    expect(loc('#writerStatus')).to_contain_text('wrong number of shots')
    expect(whole).to_have_attribute('aria-pressed', 'true')
    expect(loc('#s0')).to_have_value(IMPROVED)
    separate.click()
    expect(loc('#s3')).to_have_value('Land on the lighthouse roof.')
    assert page.evaluate('calls.length') == 3
    click('#choices [data-medium=image]')
    expect(loc('#wholePrompt')).to_be_hidden()
    expect(loc('#perShot')).to_be_hidden()
    expect(loc('#expandShots')).to_be_hidden()
    expect(loc('#formatIcons')).to_be_hidden()
    assert queue(page) == [job]
    assert not errors and not page.evaluate('unexpected'), (errors, page.evaluate('unexpected'))


with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    try:
        exercise(browser.new_page(viewport={'width': 392, 'height': 830}, service_workers='block'))
    finally:
        browser.close()
print('PASS · Reference-free minute, format icons, independent drafts, saved prompt, AI polish, shot expansion and undo')
