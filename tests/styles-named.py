"""Named looks on the production Create controls, without network or a bundle."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
origin = 'https://studio.test/'
assets = {
    origin: ('text/html', (root/'web/index.html').read_text().split('<script')[0]),
    origin+'styles.js': ('text/javascript', (root/'styles.js').read_text()),
    origin+'content-filter.mjs': ('text/javascript', (root/'content-filter.mjs').read_text()),
    origin+'engine.mjs': ('text/javascript', (root/'engine.mjs').read_text()),
    origin+'h3.mjs': ('text/javascript', (root/'h3.mjs').read_text()),
    origin+'continuity.mjs': ('text/javascript', (root/'continuity.mjs').read_text()),
    origin+'storyboard.mjs': ('text/javascript', (root/'storyboard.mjs').read_text()),
}

def respond(route):
    if route.request.url not in assets:
        return route.abort()
    mime, body = assets[route.request.url]
    route.fulfill(content_type=mime, body=body)

with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page()
    errors = []
    page.on('pageerror',lambda e: errors.append(str(e)))
    page.route('**/*', respond)
    page.goto(origin)
    page.evaluate("""async()=>{
      const {styleControls,styleSnapshot,styleTitle}=await import('./styles.js')
      window.testStyle={styleSnapshot,styleTitle}
      window.visual=styleControls(selection=>{window.lastPaint=selection})
      visual.sync()
    }""")
    ev=page.evaluate
    assert ev("testStyle.styleTitle('film')")=='Cinematic'
    assert ev("testStyle.styleSnapshot({preset:'none',notes:' '},'Blank')") is None
    payload={'preset':'film','strength':'Bold','notes':'  Gold   highlights\r\n\n  Film grain  '}
    base=ev('data=>testStyle.styleSnapshot(data)',payload)
    named=ev("data=>testStyle.styleSnapshot(data,'Harbor light')",payload)
    assert named==dict(base,name='Harbor light',customName='Harbor light')
    assert named['notes']==payload['notes']
    assert named['direction'].endswith('Gold highlights Film grain')
    assert 'Harbor light' not in named['direction']
    ev('data=>visual.restore(data)',named)
    assert ev('lastPaint')==named==ev('visual.snapshot()')
    assert 'Harbor light' in page.inner_text('#styleSummary')
    page.click('#styleTab')
    page.click('[data-look=film]')
    assert ev('visual.snapshot()')==named
    for selector in ('[data-look=natural]','#strengths button:first-child','#visualNotes'):
        ev('data=>visual.restore(data)',named)
        if selector=='#visualNotes':
            page.fill(selector,'Cool morning light')
        else:
            page.click(selector)
        edited=ev('visual.snapshot()')
        assert 'customName' not in edited and edited['name']!='Harbor light' and ev('lastPaint')==edited
    page.fill('#visualNotes','Include @Nova')
    assert ev('lastPaint') is None
    assert page.get_attribute('#visualNotes','aria-invalid')=='true'
    assert ev("()=>{try{visual.snapshot()}catch(e){return e.message.includes('@mentions')}}")
    page.click('#resetStyle')
    assert ev('lastPaint') is None and ev('visual.snapshot()') is None
    ev("visual.restore({preset:'none',strength:'Subtle',notes:'Low light',customName:'Midnight'})")
    assert ev("visual.snapshot().name")=='Midnight'
    assert not errors, errors
    browser.close()
print('PASS · named style restore, exact notes, stable prompt, edit detection and mention validation')
