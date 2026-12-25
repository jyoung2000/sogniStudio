"""Offline style capture test against the actual modal with stubbed AI calls."""
from pathlib import Path
from urllib.parse import urlsplit
import os
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]


def exercise(browser):
    page = browser.new_page(viewport={'width': 320, 'height': 640})
    page.set_default_timeout(5000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))

    def serve(route):
        path = urlsplit(route.request.url).path[1:]
        if not path:
            head = (root/'web/index.html').read_text().split('<header')[0]
            if 'style-capture.css' not in head:
                head += '<link rel="stylesheet" href="/style-capture.css">'
            return route.fulfill(body=head+'<button id="start">Start</button>', content_type='text/html')
        if path == 'style-capture.js':
            return route.fulfill(path=root/path, content_type='text/javascript')
        if '/' not in path and path.endswith('.css') and (root/'web'/path).is_file():
            return route.fulfill(path=root/'web'/path)
        if path == 'style-stock.webp':
            return route.fulfill(body='<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="200" height="200" fill="#abc"/></svg>', content_type='image/svg+xml')
        route.abort()

    page.route('**/*', serve)
    page.goto('http://127.0.0.1/')
    page.evaluate("""async () => {
      const {setupStyleCapture}=await import('./style-capture.js')
      const s=window.state={calls:[],live:new Set(),saved:[]}
      const {createObjectURL, revokeObjectURL}=URL
      URL.createObjectURL=blob=>{const url=createObjectURL(blob);s.live.add(url);return url}
      URL.revokeObjectURL=url=>{s.live.delete(url);revokeObjectURL(url)}
      const photo = color => new Promise(resolve=>{
        const c=document.createElement('canvas')
        c.width=140;c.height=160
        const ctx=c.getContext('2d')
        ctx.fillStyle=color
        ctx.fillRect(0,0,c.width,c.height)
        c.toBlob(resolve)
      })
      const input=document.querySelector('#start')
      const ui=window.ui=setupStyleCapture({
        locked:()=>!!s.locked,flash:message=>s.message=message,
        async analyze({file,feedback,prior,signal,preview}){
          if(feedback&&!(preview instanceof Blob))throw Error('Missing previous test')
          s.calls.push(['analyze',file.name,feedback,prior])
          s.signal=signal
          if(s.fail==='analysis')throw Error('Analysis failed')
          if(s.hold==='analysis')await new Promise(done=>s.finish=done)
          return feedback?'Lighter strokes.':'Fine lines and soft shadows.'
        },
        async test(request){
          s.calls.push(['test',request.notes,Object.keys(request).sort().join(',')])
          s.signal=request.signal
          if(s.fail==='test')throw Error('Test failed')
          if(s.hold==='test')await new Promise(done=>s.finish=done)
          return photo('#f0bc84')
        },
        async save(data){
          if(s.fail==='save')throw Error('Name is taken')
          s.saved.push(data)
        }
      })
      input.onclick=()=>ui.open()
      window.choose=async()=>{
        const dt=new DataTransfer()
        dt.items.add(new File([await photo('#55714f')],'mine.png',{type:'image/png'}))
        const field=document.querySelector('#styleCaptureFile')
        field.files=dt.files
        field.dispatchEvent(new Event('change'))
      }
    }""")

    def el(suffix):
        return page.locator('#styleCapture'+suffix)

    def ready():
        page.click('#start')
        page.evaluate('choose()')
        expect(el('Extract')).to_be_visible()

    def width():
        assert el('Dialog').evaluate("d=>d.scrollWidth<=d.clientWidth+1")
        assert el('Body').evaluate("d=>d.scrollWidth<=d.clientWidth+1")

    page.evaluate('state.locked=true')
    page.click('#start')
    expect(el('Dialog')).not_to_be_visible()
    page.evaluate('state.locked=false')
    page.click('#start')
    el('File').set_input_files({'name': 'bad.mp4', 'mimeType': 'video/mp4', 'buffer': b'bad'})
    expect(el('Error')).to_contain_text('JPEG')
    el('File').set_input_files({'name': 'bad.png', 'mimeType': 'image/png', 'buffer': b'bad'})
    expect(el('Error')).to_contain_text('Cannot open')
    page.evaluate('choose()')
    expect(el('Extract')).to_be_visible()
    expect(el('Cost')).to_contain_text('Sparks')
    assert page.evaluate('state.calls.length===0 && state.live.size===1')
    width()
    el('Extract').click()
    expect(el('Notes')).to_have_value('Fine lines and soft shadows.')
    expect(el('Approve')).to_be_visible()
    assert page.evaluate('state.calls') == [['analyze','mine.png','',''],['test','Fine lines and soft shadows.','notes,signal']]
    assert not page.evaluate('state.saved')
    el('Compare').click()
    expect(el('Left').locator('img')).to_have_attribute('src','style-stock.webp')
    el('Right').click()
    expect(el('Zoom')).to_be_visible()
    page.keyboard.press('Escape')
    expect(el('Zoom')).not_to_be_visible()
    width()
    el('Notes').fill('A change with @tag')
    expect(el('Retry')).to_be_disabled()
    el('Notes').fill('Thick brushstrokes.')
    expect(el('Approve')).not_to_be_visible()
    el('Retry').click()
    expect(el('Approve')).to_be_visible()
    assert page.evaluate('state.calls[2]') == ['test','Thick brushstrokes.','notes,signal']
    el('Adjust').locator('summary').click()
    el('Feedback').fill('Lighter')
    expect(el('Approve')).not_to_be_visible()
    el('Retry').click()
    expect(el('Notes')).to_have_value('Lighter strokes.')
    assert page.evaluate('state.calls.slice(3)') == [['analyze','mine.png','Lighter','Thick brushstrokes.'],['test','Lighter strokes.','notes,signal']]
    el('Approve').click()
    width()
    expect(el('Prompt')).to_be_checked()
    el('Save').click()
    expect(el('Error')).to_contain_text('name')
    el('Name').fill(' Dawn ')
    page.evaluate("state.fail='save'")
    el('Save').click()
    expect(el('Error')).to_contain_text('Name is taken')
    el('Prompt').uncheck()
    page.evaluate("state.fail=''")
    el('Save').click()
    expect(el('Dialog')).not_to_be_visible()
    assert page.evaluate('state.saved') == [dict(name='Dawn',notes='Lighter strokes.',savePrompt=False)]
    assert page.evaluate('!state.live.size')
    page.set_viewport_size({'width': 900, 'height': 800})
    ready()
    page.evaluate("state.fail='analysis'")
    el('Extract').click()
    expect(el('Error')).to_have_text('Analysis failed')
    page.evaluate("state.fail='test'")
    el('Extract').click()
    expect(el('Error')).to_have_text('Test failed')
    expect(el('Approve')).not_to_be_visible()
    page.evaluate("state.fail=''")
    el('Retry').click()
    el('Approve').click()
    el('Name').fill('Ink')
    el('Save').click()
    assert page.evaluate('state.saved[1].savePrompt===true && !state.live.size')
    ready()
    page.evaluate("state.hold='analysis'")
    el('Extract').click()
    el('Stop').click()
    page.evaluate('state.finish()')
    assert page.evaluate("state.signal.aborted && state.calls.at(-1)[0]==='analyze'")
    page.evaluate("state.hold='test'")
    el('Extract').click()
    page.wait_for_function("state.calls.at(-1)[0]==='test'")
    page.evaluate("ui.cancel();state.finish()")
    expect(el('Dialog')).not_to_be_visible()
    assert page.evaluate('state.signal.aborted && !state.live.size && state.saved.length===2')
    assert not errors, errors
    page.close()


with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    exercise(browser)
    browser.close()
print('PASS · style approval, comparison, edits, feedback, retry, cancellation and URL cleanup')
