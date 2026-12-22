"""Exercise storyboard planning, approved stills, visual review and local queue storage."""
from playwright.sync_api import sync_playwright, expect
import os, json
from pathlib import Path

ROOT=Path(os.environ['TEST_DIR'])
URL=os.environ.get('TEST_URL','http://127.0.0.1:8080/')
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    for mobile in (False,True):
        page=browser.new_page(viewport={'width':360,'height':812})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        page.set_default_timeout(7500)
        page.route('https://**',lambda r:r.abort())
        page.route('**/sogni/**',lambda r:r.fulfill(status=401,json={}))
        if mobile:
            page.add_init_script("""window.Takechain={background(){},rest(id){setTimeout(()=>tcResponse(id,401,btoa('{}')),5)}}""")
        page.goto(URL)
        page.evaluate("""() => {window.calls=[]
        const network=window.fetch.bind(window)
        window.fetch=async (input,init)=>{
          if(!String(input).endsWith('/v1/chat/completions'))return network(input,init)
          const body=JSON.parse(init.body)
          const name=body.response_format.json_schema.name
          calls.push(name)
          const result=name==='takechain_panels'?{panels:['Hand at door','Inside office']}:
           name==='takechain_review'?{review:'Matched office.'}:{shots:['@image1 enters the office.']}
          return Response.json({choices:[{message:{content:JSON.stringify(result)}}]})
        }}""")
        click,loc=page.click,page.locator
        expect(loc('#add')).to_be_enabled()
        click('#account')
        page.fill('#key','sheet-test')
        click('#closeKey')
        page.set_input_files('#refs',ROOT/'face.png')
        page.fill('#s0','@image1 enters.')
        click('[data-secs="15"]')
        click('#openWriter')
        page.select_option('#writerMode','Studio')
        click('#storyboard summary')
        click('#planBoard')
        expect(loc('#panels article')).to_have_count(2)
        if mobile:
            loc('#panels input[type=file]').first.set_input_files(ROOT/'face.png')
        else:
            loc('#panels .generateStill').first.click()
            expect(loc('#swStill')).to_be_visible(timeout=12000)
            click('#swStill button:text("Use this still")')
        expect(loc('#panels img')).to_have_count(1)
        loc('#panels input[type=file]').last.set_input_files(ROOT/'face.png')
        expect(loc('#panels img')).to_have_count(2)
        loc('#panels input[type=checkbox]').last.check()
        click('#ai')
        expect(loc('#s0')).to_have_value('@image1 enters the office.')
        assert page.evaluate('calls')==['takechain_panels','takechain_shots','takechain_shots']
        click('#previewH3')
        expect(loc('#h3Requests')).to_contain_text('00:10.000')
        click('#closeH3')
        for width in (320,390,780):
            page.set_viewport_size({'width':width,'height':820})
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        if os.getenv('STORYBOARD_SCREENSHOT'):
            page.set_viewport_size({'width':390,'height':844})
            page.evaluate("document.getElementById('storyboard').scrollIntoView()")
            page.screenshot(path=os.environ['STORYBOARD_SCREENSHOT'])
        click('#add')
        expect(loc('#queueTab')).to_be_visible()
        if not mobile:
            record=json.loads((Path(os.environ['DATA_DIR'])/'queue.json').read_text())[-1]
            assert [p['frameIndex'] for p in record['board']]==[120,240]
            assert 'file' not in record['board'][0]
            click('#run')
            expect(loc('#msg')).to_contain_text('Batch complete',timeout=45000)
            click('[data-tab=gallery]')
            loc('#output button:text("Review against script")').first.click()
            expect(loc('.swReport').first).to_contain_text('Matched office.')
            loc('#output button:text("Revise in Screenwriter")').first.click()
            expect(loc('#writerMode')).to_have_value('Precision')
            expect(loc('#writerNotes')).to_have_value('Address the visual review where compatible with the original brief:\nVisual review · 2 samples · no audio\nMatched office.')
        if mobile:
            # Simulate a completed native job without sending it to Sogni.
            page.evaluate('''() => new Promise((resolve,reject)=>{
              const open=indexedDB.open('Takechain03')
              open.onsuccess=()=>{
                const tx=open.result.transaction('batch','readwrite'),store=tx.objectStore('batch')
                const q=store.get('queue')
                q.onsuccess=()=>{
                  const job=q.result.at(-1)
                  if(job.board[0].file.size<1||job.board[1].frameIndex!==240)return reject(Error('Missing keyframe'))
                  Object.assign(job,{state:'Done',completed:1,finished:Date.now()})
                  store.put(q.result,'queue')
                }
                tx.oncomplete=()=>resolve()
              }
            })''')
        page.reload()
        click('[data-tab=history]')
        loc('.record .primary').first.click()
        expect(loc('#create')).to_be_visible()
        expect(loc('#writerMode')).to_have_value('Studio')
        expect(loc('#panels img')).to_have_count(2)
        assert not errors, errors
        page.close()
        print('PASS', 'Android' if mobile else 'Docker','storyboard, Studio, preview, queue and reuse')
