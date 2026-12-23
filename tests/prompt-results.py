"""Offline browser tests for prompt provenance, browsing, reuse and preview cleanup.

Run with CHROMIUM=/path/to/chromium python tests/prompt-results.py.
"""
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]


def fixture(route):
    """Serve source modules and the real dialog without starting Sogni or a queue."""
    path = urlsplit(route.request.url).path[1:]
    if not path:
        body = (ROOT / 'web/index.html').read_text().split('<script src=app.js>')[0]
        return route.fulfill(content_type='text/html', body=body)
    if '/' not in path and path.endswith('.css'):
        return route.fulfill(path=ROOT / 'web' / path)
    if path in {'saved.js', 'saved-store.js', 'styles.js', 'content-filter.mjs', 'engine.mjs', 'continuity.mjs','h3.mjs', 'storyboard.mjs'}:
        return route.fulfill(content_type='text/javascript', path=ROOT / path)
    route.abort()


def exercise(browser):
    page = browser.new_page(viewport={'width': 320, 'height': 680})
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.route('**/*', fixture)
    page.goto('http://127.0.0.1/')
    page.evaluate("""async () => {
      const {savedLibrary} = await import('/saved.js')
      const {saveEntry} = await import('/saved-store.js')
      const payload = {media:'image', shots:['Harbor at dawn']}
      await saveEntry({kind:'prompt',name:'Unused',payload:{media:'image',shots:['Trees']}})
      await saveEntry({kind:'style',name:'Night',payload:{preset:'film',notes:'blue',strength:'Bold'}})
      window.testState = {saves:[],mounted:0,released:0}
      const s = testState
      window.library = savedLibrary({
        bikes:{paint(){}},
        readPrompt:()=>payload, locked:()=>false, flash:msg=>s.notice=msg,
        onSave:(entry,source)=>s.saves.push([entry,source]),
        applyPrompt:(prompt,append,entry)=>{s.applied={prompt,append,entry}},
        results:entry=>entry.name==='Unused'?[]:Array.from({length:7},(_,i)=>({
          id:String(i),modelName:'Movie '+i,media:i?'image':'video',when:1750000000000,
          exact:!i,text:i?'Harbor <b>at night</b>':payload.shots[0],
          mount:container=>{
            s.mounted++
            container.append(document.createElement(i?'img':'video'))
            return ()=>s.released++
          },
          reuse:()=>{s.reused=i;s.wasOpen=document.querySelector('#savedDialog').open}
        }))
      })
      library.savePrompt(payload,{uid:'from-account'})
    }""")
    loc, click = page.locator, page.click
    modal = loc('#savedDialog')
    page.fill('#savedName', 'Harbor')
    click('#saveEntry')
    expect(modal).to_be_hidden()
    saved, source = page.evaluate('testState.saves[0]')
    assert saved['id'] and saved['name'] == 'Harbor'
    assert source == {'uid': 'from-account'}

    # Use DOM clicks to enter the library since the Create panel is not initialized.
    def open_library(kind='Prompts'):
        loc('#my' + kind).evaluate('button => button.click()')
        expect(loc('.savedEntry').first).to_be_visible()

    open_library()
    page.get_by_role('button', name='0 generations for Unused').click()
    expect(loc('#savedGenerations')).to_contain_text('No matching generations')
    click('[data-action=back]')
    page.fill('#savedSearch', 'harb')
    opener = page.get_by_role('button', name='7 generations for Harbor')
    opener.click()
    cards = loc('.savedGeneration')
    expect(cards).to_have_count(6)
    expect(cards.first).to_contain_text('Video')
    expect(cards.first).to_contain_text('Movie 0')
    expect(cards.first.locator('video')).to_have_count(1)
    expect(cards.nth(1).locator('img')).to_have_count(1)
    cards.nth(1).locator('summary').click()
    expect(cards.nth(1).locator('p')).to_have_text('Harbor <b>at night</b>')
    expect(cards.nth(1).locator('b')).to_have_count(0)
    assert loc('#savedGenerations').evaluate('e=>e.scrollWidth<=e.clientWidth')
    click('[data-action=more]')
    expect(cards).to_have_count(7)
    page.keyboard.press('Escape')
    expect(opener).to_be_focused()
    expect(loc('#savedSearch')).to_have_value('harb')
    assert page.evaluate('testState.mounted===7 && testState.released===7')

    opener.click()
    cards.nth(1).locator('[data-action=reuse]').click()
    expect(modal).to_be_hidden()
    assert page.evaluate('testState.reused===1 && !testState.wasOpen && testState.released===13')
    open_library()
    opener.click()
    click('#savedClose')
    assert page.evaluate('testState.released===19')

    open_library()
    loc('.savedEntry').filter(has_text='Harbor').locator('[data-action=edit]').click()
    page.fill('#savedShot0', 'Harbor after sunset')
    click('#saveEntry')
    loc('.savedEntry').filter(has_text='Harbor after sunset').locator('[data-action=append]').click()
    edited, source = page.evaluate('testState.saves[1]')
    assert edited['id'] == saved['id'] and source is None
    assert page.evaluate('testState.applied') == {'prompt': edited['payload'], 'append': True, 'entry': edited}
    open_library('Styles')
    expect(loc('[data-action=generations]')).to_have_count(0)
    click('#savedClose')

    # Whole-video prompts are always edited as one brief, never as four
    # separate shot slots. Loading one also restores duration and continuity.
    whole = dict(media='video',duration=60,promptMode='whole',shots=['A ferry','','',''],identity='Red flag')
    page.evaluate('p=>library.savePrompt(p)', whole)
    expect(loc('#savedScope')).to_have_count(0)
    expect(loc('#savedShot1')).to_have_count(0)
    expect(loc('#savedIdentity')).to_have_value('Red flag')
    page.fill('#savedName', 'Ferry')
    click('#saveEntry')
    expect(modal).to_be_hidden()
    open_library()
    ferry = loc('.savedEntry').filter(has_text='Ferry')
    expect(ferry).to_contain_text('1:00 · One prompt')
    expect(ferry.locator('select')).to_have_count(0)
    ferry.locator('[data-action=edit]').click()
    expect(loc('#savedShot1')).to_have_count(0)
    page.fill('#savedShot0', 'A ferry at dusk')
    click('#saveEntry')
    ferry.locator('[data-action=use]').click()
    whole['shots'][0]='A ferry at dusk'
    assert page.evaluate('testState.applied.prompt')==whole
    assert not page.evaluate('testState.applied.append')
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    with sync_playwright() as runner:
        browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
        try:
            exercise(browser)
            print('PASS · prompt generation links and browser interactions')
        finally:
            browser.close()
