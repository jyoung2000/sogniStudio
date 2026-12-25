"""Exercise production editor, actual FFmpeg cuts and both offline LTX transports."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
import threading
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(page, root, tmp):
    src, photo, other = tmp/'source.mp4', tmp/'edit.png', tmp/'look.png'
    ffmpeg = [os.getenv('FFMPEG', 'ffmpeg'), '-loglevel', 'error', '-f', 'lavfi', '-i']
    subprocess.run([*ffmpeg, 'testsrc2=size=160x90:rate=24', '-f', 'lavfi', '-i',
                    'sine=frequency=330', '-threads', '1', '-c:v', 'libx264', '-c:a', 'aac', '-t', '22', src], check=True)
    for pic, size in [(photo, '160x90'), (other, '80x80')]:
        subprocess.run([*ffmpeg, 'color=yellow:size='+size, '-threads', '1', '-frames:v', '1', pic], check=True)
    errors, checks = [], []
    page.set_default_timeout(10000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.route('https://**', lambda route: route.abort())
    page.route('https://result.test/movie.mp4', lambda route: route.fulfill(path=src, headers={'Access-Control-Allow-Origin': '*'}))

    def docker(route):
        h = route.request.headers
        checks.append([h.get('x-ltx-key'), h.get('x-ltx-job'), h.get('x-takechain'), route.request.post_data])
        route.fulfill(json={'status': 'completed', 'result': {'video_url': 'https://result.test/movie.mp4'}})

    page.route('**/ltx-shot', docker)
    page.add_init_script("""window.calls=[]; window.chats=[]
      window.Takechain={
        rest(ref,url,method,key,type,body){
          if(url.includes('chat/completions'))chats.push(body)
          setTimeout(()=>tcResponse(ref,200,btoa('{}')),5)
        },
        shotEdit(ref,id,key,token,body){
          const reply=id?{status:'completed',result:{video_url:'https://result.test/movie.mp4'}}:{id:'demo-shot'}
          calls.push({id,key,token,body})
          const code=calls.length===1?0:id?200:202
          setTimeout(()=>tcResponse(ref,code,btoa(JSON.stringify(reply))),5)
        }
      }""")
    page.goto(root)
    loc, click, fill, upload = page.locator, page.click, page.fill, page.set_input_files
    expect(loc('#add')).to_be_enabled()
    click('#reverseOpen')
    upload('#reverseFile', src)
    click('#reverseRemakeMode')
    fill('#reverseStart', '3')
    fill('#reverseLength', '17')
    click('#editGuides summary')

    def guide(time, file):
        fill('#guideTime', str(time))
        fill('#guideCaption', 'Change the coat to copper.')
        upload('#guideFile', file)
        expect(loc('#guideCompare')).to_be_visible()
        click('#keepGuide')
        expect(loc('#guideCompare')).to_be_hidden()

    guide(13, photo)
    expect(loc('#guideList')).to_contain_text('H3 clip 2')
    click('#reverseBuild')
    fields = loc('#reverseFields textarea')
    expect(fields).to_have_count(3)
    assert 'Change the coat to copper' in fields.first.input_value()
    assert '12s to 20s' in fields.last.input_value()
    fields.last.fill('Follow the copper coat into the mist.')
    click('#reverseLearn')
    expect(loc('#reverseLearned')).to_contain_text('Lesson saved')
    click('#reverseApply')
    expect(loc('#reverseDialog')).to_be_hidden()
    expect(loc('#sourceStart')).to_have_value('3')
    expect(loc('#s1')).to_have_value('Follow the copper coat into the mist.')
    expect(loc('#panels img')).to_have_count(1)
    click('#openWriter')
    click('#teachPanel summary')
    click('#teachCheck')
    expect(loc('#teachExamples')).to_contain_text('Follow the copper coat')
    fill('#teachBefore', 'The camera follows the cyclist.')
    fill('#teachAfter', 'Track beside the cyclist at wheel height.')
    fill('#teachWhy', 'Specify camera height.')
    click('#teachSave')
    expect(loc('#teachStatus')).to_contain_text('Lesson saved')
    click('#teachCheck')
    expect(loc('#teachExamples')).to_contain_text('Specify camera height.')
    click('#openWriter')
    click('#add')
    expect(loc('.job')).to_have_count(1)
    job = page.evaluate("""()=>new Promise(resolve=>{
      const db=indexedDB.open('Takechain03')
      db.onsuccess=()=>{
        const req=db.result.transaction('batch').objectStore('batch').get('queue')
        req.onsuccess=()=>{
          const [j]=req.result,[g]=j.board
          resolve([j.duration,j.refs[0].start,g.clip,g.frameIndex,g.caption,g.file.size>0,j.pin])
          db.result.close()
        }
      }
    })""")
    assert job == [17, 3, 1, 24, 'Change the coat to copper.', True, True], job
    click('[data-tab=create]')
    click('#reverseOpen')
    upload('#reverseFile', photo)
    click('#reverseRemakeMode')
    upload('#remakeLook', other)
    expect(loc('#lookThumb')).to_be_visible()
    expect(loc('#ltxShot')).to_be_hidden()
    click('#reverseBuild')
    expect(fields).to_have_count(1)
    assert 'rendering technique' in fields.first.input_value()
    click('#reverseApply')
    expect(loc('#elementMap')).to_contain_text('@image1 · Composition')
    expect(loc('#elementMap')).to_contain_text('@image2 · Visual style')
    assert page.evaluate('chats.length===0 && calls.length===0')
    click('#reverseOpen')
    upload('#reverseFile', src)
    click('#reverseRemakeMode')
    fill('#reverseStart', '3')
    fill('#reverseLength', '5')
    click('#editGuides summary')
    click('#ltxShot summary')
    fill('#ltxKey', 'mock-ltx')
    click('#ltxSend')
    expect(loc('#ltxStatus')).to_contain_text('Approve')
    guide(3, other)
    click('#ltxSend')
    expect(loc('#ltxStatus')).to_contain_text('aspect ratio', timeout=30000)
    assert page.evaluate('calls.length===0')
    click('#guideList .link')
    guide(3, photo)
    fill('#reverseDirection', 'Keep the rider in frame.')
    assert loc('#reverseDialog').evaluate('d=>d.scrollWidth<=d.clientWidth+2')
    click('#ltxSend')
    expect(loc('#ltxStatus')).to_contain_text('Submission uncertain', timeout=30000)
    expect(loc('#ltxKey')).to_have_value('')
    fill('#ltxKey', 'mock-ltx')
    click('#ltxSend')
    expect(loc('#ltxJob')).to_have_value('demo-shot')
    expect(loc('#ltxSend')).to_be_disabled()
    click('#ltxStop')
    assert page.evaluate("""()=>{
      const [a,b]=calls, x=JSON.parse(a.body)
      return calls.length===2 && a.body===b.body && a.key==='mock-ltx' && a.token===b.token &&
        a.token.length===36 && x.video_uri.startsWith('data:video/mp4;base64,') &&
        x.keyframes[0].image_uri.startsWith('data:image/jpeg;base64,') && x.keyframes[0].time===0 &&
        x.prompt==='Keep the rider in frame. Change the coat to copper.' && x.edit_strength===1
    }""")
    fill('#ltxKey', 'mock-ltx')
    click('#ltxCheck')
    expect(loc('#ltxLink')).to_have_value('https://result.test/movie.mp4')
    assert page.evaluate("calls.length===3 && calls[2].id==='demo-shot' && !calls[2].body")
    page.evaluate('delete window.Takechain')
    with page.expect_download() as jpeg:
        click('#saveGuide')
    assert jpeg.value.suggested_filename == 'Frame-3000ms.jpg'
    assert jpeg.value.path().read_bytes().startswith(b'\xff\xd8')
    fill('#ltxKey', 'mock-ltx')
    click('#ltxCheck')
    expect(loc('#ltxStatus')).to_contain_text('Ready')
    assert checks == [['mock-ltx', 'demo-shot', '1', '{}']], checks
    with page.expect_download() as download:
        click('#ltxSave')
    assert download.value.path().stat().st_size == src.stat().st_size
    click('#reverseClose')
    expect(loc('#ltxLink')).to_have_value('')
    assert not errors, errors
    print('PASS · Local remakes, role separation, timed queue, corrections, real 24 fps cut, Shot Edit recovery and download')


with sync_playwright() as runner, TemporaryDirectory() as tmp:
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=ROOT/'web'))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    try:
        exercise(browser.new_page(viewport={'width': 360, 'height': 780}),
                 'http://127.0.0.1:%d/' % server.server_port, Path(tmp))
    finally:
        browser.close()
        server.shutdown()
