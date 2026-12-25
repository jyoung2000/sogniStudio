"""Offline integration of the production bundle, WebView bridge and reverse editor."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import threading
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def exercise(page, root, tmp):
    src = tmp / 'coast.mp4'
    photo = tmp / 'sketch.png'
    ffmpeg = [os.getenv('FFMPEG', 'ffmpeg'), '-loglevel', 'error', '-f', 'lavfi', '-i']
    subprocess.run([*ffmpeg, 'testsrc2=size=96x144:rate=4', '-threads', '1', '-c:v', 'libx264',
                    '-t', '22', src], check=True)
    subprocess.run([*ffmpeg, 'color=yellow:size=80x80', '-threads', '1', '-frames:v', '1', photo], check=True)

    errors = []
    page.set_default_timeout(10000)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    page.route('https://**', lambda route: route.abort())
    page.add_init_script("""window.calls=[]
      window.unexpected=[]
      window.Takechain={rest(id,url,m,key,type,payload){
        const reply=body=>setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify(body))),5)
        if (key!=='mock-key') unexpected.push('incorrect key')
        const route=new URL(url).pathname
        if(route==='/v2/account/me')return reply({status:'success',data:{username:'Demo'}})
        if(route==='/v1/subscriptions/status')return reply({status:'success',data:{subscription:{active:true,tier:'unlimited'}}})
        if(route==='/v4/account/balance')return reply({status:'success',data:{spark:{net:'120',premiumCredit:'40'}}})
        if(route!=='/v1/chat/completions'||m!=='POST'){
            unexpected.push(route)
            return reply({})
        }
        const request=JSON.parse(payload), content=request.messages[1].content
        const brief=JSON.parse(Array.isArray(content)?content[0].text:content)
        calls.push(brief)
        const result=brief.ids?
            {observations:Object.fromEntries(brief.ids.map(id=>[id,'Seagull over the cove.']))}:
            {draft:{identity:'Same pier',shots:brief.plan.map(shot=>'Seagull shot '+shot.number)}}
        reply({choices:[{message:{content:JSON.stringify(result)}}]})
      }}""")
    page.goto(root)
    click, fill, loc = page.click, page.fill, page.locator
    expect(loc('#add')).to_be_enabled()
    click('#account')
    fill('#key', 'mock-key')
    expect(loc('#learningShare')).to_be_enabled()
    expect(loc('#learningShare')).to_be_checked()
    loc('#learningShare').uncheck()
    click('#closeKey')

    # Confirm the true source count and edit both fields before applying.
    click('#reverseOpen')
    page.set_input_files('#reverseFile', src)
    click('#reverseEvery')
    fill('#reverseStart', '3')
    fill('#reverseLength', '5')
    click('#reverseAnalyze')
    expect(loc('#reverseCost')).to_contain_text('20 frames')
    assert page.evaluate('calls.length') == 0
    click('#reverseConfirm')
    fields = loc('#reverseFields textarea')
    expect(fields.last).to_have_value('Seagull shot 1')
    assert page.evaluate('calls.length===3 && calls.every(c=>!c.memory)')
    fields.first.fill('Keep the crimson lighthouse')
    fields.last.fill('A gull approaches the lighthouse')
    click('#reverseApply')
    expect(loc('#reverseDialog')).not_to_be_visible()
    expect(loc('#sourceStart')).to_have_value('3')
    expect(loc('#length')).to_have_value('5')
    expect(loc('#s0')).to_have_value('A gull approaches the lighthouse')
    expect(loc('#identity')).to_have_value('Keep the crimson lighthouse')
    expect(loc('.asset')).to_have_count(1)
    expect(loc('.job')).to_have_count(0)
    # Queue only, then read the round-tripped original source and range.
    click('#add')
    expect(loc('.job')).to_have_count(1)
    job = page.evaluate("""()=>new Promise(resolve=>{
      const db=indexedDB.open('Takechain03')
      db.onsuccess=()=>{
        const req=db.result.transaction('batch').objectStore('batch').get('queue')
        req.onsuccess=()=>{
          const [j]=req.result,[ref]=j.refs
          resolve([j.state,j.duration,j.shots,j.identity,j.portrait,ref.timeline,ref.start,ref.file.size,j.model===calls[0].targetModel])
          db.result.close()
        }
      }
    })""")
    assert job == ['Waiting', 5, ['A gull approaches the lighthouse'], 'Keep the crimson lighthouse',
                   True, True, 3, src.stat().st_size, True], job

    # Enabling examples adds the first reverse draft only for the matching model.
    click('[data-tab=settings]')
    loc('#learningShare').check()
    expect(loc('#learningShare')).to_be_enabled()
    click('[data-tab=create]')
    click('#reverseOpen')
    page.set_input_files('#reverseFile', src)
    fill('#reverseStart', '2')
    fill('#reverseLength', '17')
    click('#reverseAnalyze')
    expect(fields).to_have_count(3)
    assert page.evaluate("""calls.length===5&&calls.slice(3).every(c=>
      c.memory?.unrated?.some(e=>e.kind==='reverse'&&e.text==='Seagull shot 1'))""")
    fields.first.fill('Sea mist throughout')
    fields.last.fill('Gull lands on the roof')
    click('#reverseSave')
    expect(loc('#savedShot1')).to_have_value('Gull lands on the roof')
    fill('#savedName', 'Harbor study')
    click('#saveEntry')
    expect(loc('#savedDialog')).not_to_be_visible()
    click('#myPrompts')
    loc('.savedEntry').filter(has_text='Harbor study').locator('[data-action=use]').click()
    expect(loc('#savedDialog')).not_to_be_visible()
    expect(loc('#s0')).to_have_value('Seagull shot 1')
    expect(loc('#s1')).to_have_value('Gull lands on the roof')
    expect(loc('#identity')).to_have_value('Sea mist throughout')
    expect(loc('#length')).to_have_value('17')

    click('#reverseOpen')
    page.set_input_files('#reverseFile', photo)
    loc('#reverseAttach').check()
    click('#reverseAnalyze')
    expect(fields).to_have_count(1)
    assert page.evaluate("""calls.length===7 && calls.slice(5).every(c=>
      c.media==='image'&&c.targetModel!==calls[0].targetModel&&!c.memory)""")
    fields.first.fill('A yellow linocut')
    click('#reverseApply')
    expect(loc('#kind')).to_have_value('image')
    expect(loc('#s0')).to_have_value('A yellow linocut')
    expect(loc('.asset .tag')).to_have_text('@image1')
    expect(loc('.asset')).not_to_contain_text('sketch.png')
    assert loc('.asset img').evaluate('img=>img.complete&&img.naturalWidth>0')
    expect(loc('#elementMap')).to_contain_text('@image1 · Composition')
    page.set_input_files('#refs', photo)
    expect(loc('.asset')).to_have_count(2)
    click('#editRoles')
    loc('#purposeOptions .roleChoices').nth(1).get_by_role('button', name='Visual style', exact=True).click()
    click('#closePurpose')
    expect(loc('#elementMap')).to_contain_text('@image2 · Visual style')
    assert not errors and not page.evaluate('unexpected'), (errors, page.evaluate('unexpected'))
    print('PASS · Reverse editor into Create and saved prompts, queued source offset and opt-in model isolation')


with sync_playwright() as runner, TemporaryDirectory() as tmp:
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=ROOT/'web'))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    try:
        exercise(browser.new_page(viewport={'width': 392, 'height': 850}),
                 'http://127.0.0.1:%d/' % server.server_port, Path(tmp))
    finally:
        browser.close()
        server.shutdown()
