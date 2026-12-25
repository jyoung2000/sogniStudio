"""Isolated learning checks in a real browser using only synthetic results."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/':
            mime, body = 'text/html', b'''<!doctype html>
              <link rel="stylesheet" href="/learning.css">
              <article id="learningSettings"></article>
              <section id="first"></section><section id="copy"></section>
              <section id="second"></section><section id="external"></section>'''
        elif self.path == '/learning.js':
            mime, body = 'application/javascript', (root/'learning.js').read_bytes()
        elif self.path == '/learning.css':
            mime, body = 'text/css', (root/'web/learning.css').read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def boot(page, url):
    page.goto(url)
    page.evaluate("""async () => {
      const {setupLearning}=await import('./learning.js')
      window.owner='alice'
      window.memory=setupLearning({scope:()=>owner})
      window.base={model:'h3',media:'video',kind:'generation'}
      window.ask=()=>memory.context({...base,text:'panda'})
      window.firstItem={...base,id:'first',text:'panda in snow'}
      memory.mount(document.getElementById('first'),firstItem)
      memory.mount(document.getElementById('copy'),firstItem)
      memory.mount(document.getElementById('second'),{...base,id:'second',text:'blurry panda'})
      window.lookups=0
      memory.mount(document.getElementById('external'),{id:'third',media:'video',resolve:async()=>{
        lookups++
        return {model:'h3',text:'panda in neon',apiKey:'private'}
      }})
      await memory.refresh()
    }""")


def exercise(browser, url):
    context = browser.new_context(viewport={'width': 340, 'height': 740})
    page = context.new_page()
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.set_default_timeout(3500)
    boot(page, url)
    up, down = '[aria-label="Thumbs up"]', '[aria-label="Thumbs down"]'
    share, pause = page.locator('#learningShare'), page.locator('#learningPause')
    assert share.is_checked() and not pause.is_checked()
    share.uncheck()
    page.wait_for_selector('#learningShare:enabled')
    page.click('#first '+up)
    page.wait_for_selector('#copy '+up+'[aria-pressed=true]')
    page.click('#copy .learningNote')
    page.fill('#copy textarea', 'keep texture and lighting')
    page.click('#copy button:text("Save note")')
    page.wait_for_selector('#first button:text("Edit note")')
    page.click('#second '+down)
    page.wait_for_selector('#second '+down+'[aria-pressed=true]')
    page.evaluate("""async () => {
      await memory.record(firstItem)
      await memory.record({...base,id:'fourth',kind:'reverse',
        text:'panda in red https://image.test/private?auth=private api_key=private',
        notes:'slow pan blob:https://link/private data:image/png;base64,private',apiKey:'private'})
      await memory.record({...base,id:'fifth',kind:'prompt',text:'panda in grass'})
      await memory.record({...base,id:'sixth',model:'other',text:'private panda'})
      await memory.record({...base,id:'seventh',media:'image',text:'private panda'})
    }""")
    assert page.inner_text('#learningCount') == '6 examples · 2 rated'
    assert page.evaluate('ask()') is None
    assert page.evaluate('lookups') == 0
    page.click('#learningReview summary')
    page.wait_for_selector('#learningList button')
    assert 'keep texture and lighting' in page.inner_text('#learningList')
    page.select_option('#learningModel', 'other')
    assert page.locator('#learningList button').count() == 1
    assert 'private panda' in page.inner_text('#learningList')
    page.select_option('#learningModel', 'h3')
    assert 'image.test' not in page.inner_text('#learningList')
    page.click('#learningReview summary')
    share.check()
    result = page.evaluate('ask()')
    assert result['prefer'] == [{'kind':'generation','text':'panda in snow','feedback':'keep texture and lighting'}]
    assert result['avoid'] == [{'kind':'generation','text':'blurry panda'}]
    assert {r['kind'] for r in result['unrated']} == {'reverse','prompt'}
    assert 'private' not in str(result)
    assert 'slow pan' in str(result)
    # An external result fetches missing details only after a user gesture.
    page.click('#external '+up)
    page.wait_for_selector('#external '+up+'[aria-pressed=true]')
    assert page.evaluate('lookups') == 1
    assert len(page.evaluate('ask()')['prefer']) == 2
    assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')

    boot(page, url)
    assert share.is_checked() and page.inner_text('#learningCount') == '7 examples · 3 rated'
    assert page.get_attribute('#first '+up, 'aria-pressed') == 'true'
    page.click('#copy '+up)
    page.wait_for_selector('#first '+up+'[aria-pressed=false]')
    page.click('#first '+down)
    page.wait_for_selector('#copy '+down+'[aria-pressed=true]')
    pause.check()
    page.wait_for_selector('#first button:disabled')
    page.evaluate("memory.record({...base,id:'ignored',text:'panda'})")
    assert page.evaluate('ask()') is None
    assert page.inner_text('#learningCount') == '7 examples · 3 rated'
    pause.uncheck()
    assert len(page.evaluate('ask()')['avoid']) == 2

    # Empty/changed account keys never reuse active data or consent.
    for owner in ['', 'bob']:
        page.evaluate("async value=>{owner=value;await memory.refresh()}", owner)
        assert page.evaluate('ask()') is None
        assert share.is_checked() == bool(owner)
        assert page.is_disabled('#copy '+down)
        assert page.input_value('#copy textarea') == ''
        assert page.get_attribute('#copy '+down, 'aria-pressed') == 'false'
    page.evaluate("async ()=>{owner='alice';await memory.refresh()}")
    assert share.is_checked()
    # Consent changes in another tab apply even before reloading.
    other = context.new_page()
    boot(other, url)
    other.uncheck('#learningShare')
    other.wait_for_selector('#learningShare:enabled')
    assert page.evaluate('ask()') is None
    other.close()
    page.evaluate("memory.refresh()")
    share.check()
    page.evaluate("""async () => {
      await memory.record({...base,id:'long',text:'panda '+'blue '.repeat(1000)})
      await memory.record({...base,id:'long2',text:'panda '+'green '.repeat(1000)})
      await memory.record({...base,id:'dupe',text:'PANda   in Snow'})
    }""")
    result = page.evaluate('ask()')
    assert len(page.evaluate('ask().then(r=>JSON.stringify(r))')) <= 3000
    assert all(x['text'].lower() != 'panda in snow' for x in result.get('unrated', []))
    page.once('dialog', lambda dialog: dialog.dismiss())
    page.click('#learningClear')
    assert page.evaluate('ask()') is not None
    page.click('#learningReview summary')
    page.wait_for_selector('#learningList button')
    page.once('dialog', lambda dialog: dialog.accept())
    page.locator('#learningList>div').filter(has_text='panda in neon').locator('button').click()
    page.wait_for_selector('#external '+up+'[aria-pressed=false]')
    assert 'panda in neon' not in str(page.evaluate('ask()'))
    page.once('dialog', lambda dialog: dialog.accept())
    page.click('#learningClear')
    page.wait_for_selector('#learningClear:disabled')
    assert page.inner_text('#learningCount') == '0 examples · 0 rated'
    assert page.evaluate('ask()') is None
    assert not share.is_checked()
    # Explicit corrections are local until sharing is enabled and later
    # revisions supersede earlier changes to the same long passage.
    page.evaluate("""async () => {
      const prefix='Wave breaks. '.repeat(130)
      for(const word of ['old','preferred']){
        await memory.teach({...base,before:prefix+'first',text:prefix+word,
          feedback:'Keep the last beat. https://private.test/api'})
      }
    }""")
    assert page.evaluate('ask()') is None
    share.check()
    page.wait_for_selector('#learningShare:enabled')
    row, = page.evaluate('ask()')['corrections']
    assert row['preferred'].endswith('preferred') and row['before'].endswith('first')
    assert row['why'] == 'Keep the last beat.'
    assert page.evaluate("memory.context({...base,media:'image'})") is None
    assert page.evaluate("memory.context({...base,model:'other'})") is None
    pause.check()
    page.wait_for_selector('#learningPause:enabled')
    assert page.evaluate("memory.teach({...base,text:'blocked'}).catch(e=>e.message)") == 'Learning is paused in Settings.'
    assert page.evaluate('ask()') is None
    assert not errors, errors
    context.close()


with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        with sync_playwright() as runner:
            browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
            exercise(browser, 'http://127.0.0.1:%d/' % server.server_port)
            browser.close()
    finally:
        server.shutdown()
print('PASS · Per-output ratings, consent, sanitized model examples, remote results, pause and clear')
