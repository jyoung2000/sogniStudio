"""Exercise the persona editor with deterministic, local image generation."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
# Reuse the actual page styles and editor modules without loading the app or SDK.
PAGE = ((ROOT/'web/index.html').read_text().split('<header>')[0].replace('href="', 'href="web/')
        + '<section id="personas"></section>').encode()


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        if self.path == '/':
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.end_headers()
            self.wfile.write(PAGE)
        elif self.path in ['/personas.js', '/persona-preview.js'] or (
                self.path.startswith('/web/') and self.path.endswith('.css')):
            super().do_GET()
        else:
            self.send_error(404)


SETUP = """async () => {
  window.photo=async n=>{
    const canvas=document.createElement('canvas')
    canvas.width=n; canvas.height=80
    const ctx=canvas.getContext('2d')
    ctx.fillStyle='rgb('+n+',60,110)'
    ctx.fillRect(0,0,n,80)
    const png=await new Promise(ok=>canvas.toBlob(ok,'image/png'))
    return new File([png],'sample.png',{type:png.type})
  }
  window.load=async (id,images)=>{
    const dt=new DataTransfer(),input=document.getElementById(id)
    for(const n of images)dt.items.add(await photo(n))
    input.files=dt.files
    input.dispatchEvent(new Event('change'))
  }
  window.requests=[]
  window.people=await (await import('/personas.js')).initPersonas({
    flash:message=>window.notice=message,onClose(){},onUse(){},
    async generateSheet({photos,...fields}){
      const widths=[]
      for(const file of photos){
        const image=await createImageBitmap(file)
        widths.push(image.width)
        image.close()
      }
      requests.push({...fields,widths})
      return new Promise((ok,no)=>window.respond=n=>{
        if(n===-1)no(Error('Simulated provider failure.'))
        else ok(n?photo(n):null)
      })
    }
  })
  window.savedWidth=async()=>{
    await people.refresh()
    const image=await createImageBitmap(people.list()[0].sheet)
    const width=image.width
    image.close()
    return width
  }
  await people.open()
}"""


def exercise(browser, url):
    page = browser.new_page(viewport={'width': 320, 'height': 740}, has_touch=True, is_mobile=True)
    page.set_default_timeout(5500)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto(url)
    page.evaluate(SETUP)
    loc, click = page.locator, page.click
    run = loc('#sheetGenerate')
    sources = loc('#sheetSources input')
    preview = loc('#sheetCandidate .inspectPhoto')
    summary = '#personaSheetBuilder summary'

    def generate(n):
        count = page.evaluate('requests.length')
        run.click()
        page.wait_for_function('n=>requests.length===n+1', arg=count)
        expect(run).to_be_disabled()
        expect(loc('#personaSave')).to_be_disabled()
        page.evaluate('n=>respond(n)', n)
        expect(run).to_be_enabled()

    def upload(id, widths):
        page.evaluate('([id,images])=>load(id,images)', [id, widths])
        expect(loc('#personaSave')).to_be_enabled()

    def check_preview(width):
        preview.tap()
        expect(loc('#previewLabel')).to_contain_text('Character sheet')
        expect(loc('#previewLabel')).to_contain_text(str(width)+' × 80')
        click('#previewPrev')
        expect(loc('#previewLabel')).to_contain_text('104 × 80')
        click('#previewClose')

    page.fill('#personaName', 'Nova')
    page.fill('#personaDescription', 'Silver glasses')
    page.fill('#personaWardrobe', 'Copper jacket')
    click(summary)
    expect(run).to_be_disabled()
    upload('personaPhotos', [101, 102, 103, 104])
    upload('personaSheet', [115])
    click('#personaSave')
    assert page.evaluate('savedWidth()') == 115
    click('#personaEdit')
    click(summary)
    expect(sources).to_have_count(4)
    expect(sources.last).to_be_disabled()
    sources.nth(1).uncheck()
    sources.last.check()
    page.fill('#sheetDirection', 'Back and side views')
    assert not page.evaluate('requests.length')
    generate(180)
    request = page.evaluate('requests[0]')
    assert request == dict(widths=[101, 103, 104], name='Nova', description='Silver glasses',
                           wardrobe='Copper jacket', personality='', backstory='', relationship='',
                           direction='Back and side views'), request
    expect(run).to_have_text('Regenerate sheet')
    assert page.evaluate('document.body.scrollWidth<=innerWidth')
    check_preview(180)
    click('#personaSave')
    expect(preview).to_be_visible()
    assert page.evaluate('savedWidth()') == 115
    page.fill('#sheetDirection', 'Front and side views')
    expect(loc('#sheetCandidate small').last).to_be_visible()
    generate(-1)
    expect(loc('#sheetStatus')).to_contain_text('Simulated provider failure')
    check_preview(180)
    generate(0)
    check_preview(180)
    click('#sheetDiscard')
    expect(preview).to_have_count(0)
    assert page.evaluate('savedWidth()') == 115

    generate(202)
    generate(210)
    check_preview(210)
    click('#sheetUse')
    assert page.evaluate('savedWidth()') == 115
    expect(preview).to_have_count(0)
    click('#personaSave')
    expect(loc('#personaEdit')).to_be_visible()
    assert page.evaluate('savedWidth()') == 210

    click('#personaEdit')
    click(summary)
    click('#personaSheetBuilder .pp-delete')
    upload('personaPhotos', [120, 121, 122, 123, 124])
    expect(run).to_be_disabled()
    expect(loc('#personaSheetBuilder')).to_contain_text('Remove one photo')
    assert page.evaluate('savedWidth()') == 210
    assert not errors, errors
    page.context.close()
    print('PASS · Sheet sources, generation, preview, retry, cancel, discard, explicit save and reference limit')


if __name__ == '__main__':
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(ROOT))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as runner:
                browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
                exercise(browser, 'http://127.0.0.1:%d/' % server.server_port)
                browser.close()
        finally:
            server.shutdown()
