"""Offline, full-size persona previews from editing through queue submission."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


# Inspect Docker's submitted FormData, including the actual files. For Android
# read the persistent queue directly instead of reaching into the app's state.
DOCKER = """
const network=window.fetch.bind(window)
window.submitted=[]
window.fetch=async (url,init)=>{
  if(url==='/archive/status')return Response.json({enabled:false,running:false,items:[]})
  if(url==='/add'){
    const form=init.body,job=JSON.parse(form.get('job'))
    job.refs.forEach((r,i)=>r.file=form.get('asset'+i))
    submitted.push(job)
  }
  if(url==='/status'||url==='/add')return Response.json({jobs:submitted,running:false,message:'Ready'})
  return network(url,init)
}
"""
MOBILE = """
window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":false,"running":false,"items":[]}',
 rest(){console.error('Unexpected API request')},background(){console.error('Unexpected render')}}
"""
QUEUED = """
async () => {
 const jobs=window.submitted||await new Promise((resolve,reject)=>{
   const open=indexedDB.open('Takechain03')
   open.onsuccess=()=>{
     const db=open.result
     const req=db.transaction('batch').objectStore('batch').get('queue')
     req.onsuccess=()=>{db.close();resolve(req.result)}
     req.onerror=()=>reject(req.error)
   }
 })
 if(jobs.length!==1)throw Error('Unexpected queue length')
 return Promise.all(jobs[0].refs.map(async ref=>{
   const image=await createImageBitmap(ref.file)
   const ctx=document.createElement('canvas').getContext('2d')
   ctx.drawImage(image,0,0)
   const pixel=[...ctx.getImageData(0,0,1,1).data].slice(0,3)
   image.close()
   return [ref.persona,ref.sheet,pixel]
 }))
}
"""


def photo(page, name, color, width, height):
    png = page.evaluate("""([color,w,h])=>{
        const canvas=document.createElement('canvas')
        canvas.width=w;canvas.height=h
        const ctx=canvas.getContext('2d')
        ctx.fillStyle=color;ctx.fillRect(0,0,w,h)
        return canvas.toDataURL().split(',')[1]
    }""", [color, width, height])
    return {'name': name+'.png', 'mimeType': 'image/png', 'buffer': base64.b64decode(png)}


def exercise(browser, url, mobile):
    page = browser.new_page(viewport={'width': 320 if mobile else 860, 'height': 740},
                            has_touch=mobile, service_workers='block')
    page.set_default_timeout(7000)
    unexpected = []
    page.on('pageerror', lambda err: unexpected.append(str(err)))
    page.on('console', lambda msg: unexpected.append(msg.text) if msg.text.startswith('Unexpected') else None)
    page.on('websocket', lambda socket: unexpected.append(socket.url))

    def local_only(route):
        request = route.request
        if request.url.startswith(url) and request.method == 'GET':
            return route.continue_()
        unexpected.append(request.url)
        route.abort()

    page.route('**/*', local_only)
    page.add_init_script(MOBILE if mobile else DOCKER)
    page.goto(url)
    loc, click = page.locator, page.click
    preview, image, include = loc('#personaPreview'), loc('#previewImage'), loc('#previewInclude')

    def open_image(selector, idx=0):
        target = loc(selector).nth(idx)
        target.tap() if mobile else target.click()
        expect(preview).to_be_visible()

    def check_image(label, width, height):
        expect(loc('#previewLabel')).to_contain_text(label)
        expect(image).to_be_visible()
        page.wait_for_function('''([w,h])=>{
          const img=document.getElementById('previewImage')
          return img.complete&&img.naturalWidth===w&&img.naturalHeight===h
        }''', arg=[width, height])
        assert preview.evaluate('d=>d.scrollWidth<=d.clientWidth+1')
        assert page.evaluate('document.body.scrollWidth<=innerWidth')

    expect(loc('#add')).to_be_enabled()
    click('#showPersonas')
    page.fill('#personaName', 'Nova')
    page.fill('#personaDescription', 'Copper flight suit')
    page.set_input_files('#personaPhotos', [
        photo(page, 'cover', 'red', 400, 800), photo(page, 'side', 'blue', 640, 480)])
    expect(loc('.pp-photo')).to_have_count(2)
    page.set_input_files('#personaSheet', photo(page, 'sheet', 'lime', 1280, 360))
    expect(loc('#personas summary').first).to_contain_text('Added')

    # Preview the unsaved draft and navigate without changing the cover or form.
    open_image('.pp-photo img', 1)
    check_image('Photo 2', 640, 480)
    expect(include).to_be_hidden()
    initial = image.bounding_box()['width']
    click('#previewZoomIn')
    page.wait_for_function("w=>document.querySelector('#previewImage').getBoundingClientRect().width>w+1",
                           arg=initial)
    click('#previewFit')
    page.wait_for_function("w=>Math.abs(document.querySelector('#previewImage').getBoundingClientRect().width-w)<1",
                           arg=initial)
    page.keyboard.press('ArrowRight')
    check_image('Character sheet', 1280, 360)
    page.keyboard.press('ArrowLeft')
    check_image('Photo 2', 640, 480)
    click('#previewPrev')
    check_image('Photo 1', 400, 800)
    page.keyboard.press('Escape')
    expect(preview).to_be_hidden()
    expect(loc('#personaDescription')).to_have_value('Copper flight suit')
    expect(loc('.pp-photo')).to_have_count(2)
    click('#personaSave')
    expect(loc('#personaUse')).to_be_visible()
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('#showPersonas')
    click('.pp-card')
    open_image('.pp-hero img')
    check_image('Photo 1', 400, 800)
    expect(include).to_be_hidden()
    click('#previewClose')
    click('#personaUse')

    # A canceled selection has no effect. The saved profile itself stays intact.
    open_image('#cast .photo')
    expect(include).to_be_checked()
    include.uncheck()
    click('#previewNext')
    include.uncheck()
    click('#previewNext')
    check_image('Character sheet', 1280, 360)
    include.uncheck()
    if loc('#previewApply').is_enabled():
        click('#previewApply')
    expect(preview).to_be_visible()
    click('#previewClose')
    click('#cast .fileChoice')
    checks = loc('.castGrid input')
    expect(checks).to_have_count(3)
    for check in checks.all():
        expect(check).to_be_checked()
    checks.first.uncheck()
    open_image('#cast .photo')
    check_image('Photo 2', 640, 480)
    click('#previewClose')
    expect(checks.first).not_to_be_checked()
    checks.first.check()
    open_image('.castGrid img', 1)
    check_image('Photo 2', 640, 480)
    expect(include).to_be_checked()
    click('#previewPrev')
    include.uncheck()
    click('#previewApply')
    expect(preview).to_be_hidden()
    open_image('#cast .photo')
    check_image('Photo 2', 640, 480)
    expect(include).to_be_checked()
    click('#previewClose')
    page.fill('#s0', '@Nova smiles')
    click('#add')
    expect(loc('.job')).to_have_count(1)
    assert page.evaluate(QUEUED) == [['@Nova', False, [0, 0, 255]], ['@Nova', True, [0, 255, 0]]]
    click('[data-tab=create]')
    click('#showPersonas')
    click('.pp-card')
    open_image('.pp-hero img')
    check_image('Photo 1', 400, 800)
    expect(include).to_be_hidden()
    click('#previewClose')
    assert not unexpected, unexpected
    page.context.close()
    print('PASS ·', 'Android' if mobile else 'Docker', 'persona preview, sheet, navigation and queued selection')


if __name__ == '__main__':
    web = Path(__file__).resolve().parents[1] / 'web'
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(web))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as runner:
                browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
                for mobile in (True, False):
                    exercise(browser, 'http://127.0.0.1:%d/' % server.server_port, mobile)
                browser.close()
        finally:
            server.shutdown()
