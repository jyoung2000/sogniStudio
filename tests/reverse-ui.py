"""Offline reverse editor tests. Exercise real media and dialog, with no AI calls."""
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]


def exercise(browser, directory):
    mp4 = directory / 'sample.mp4'
    subprocess.run([os.getenv('FFMPEG', 'ffmpeg'), '-loglevel', 'error', '-f', 'lavfi',
                    '-i', 'color=c=orange:s=160x90:r=4', '-t', '18', '-c:v', 'libx264',
                    '-threads', '1', str(mp4)], check=True)

    def fixture(route):
        path = urlsplit(route.request.url).path[1:]
        if not path:
            head = (ROOT/'web/index.html').read_text().split('<header>')[0]
            assert 'reverse.css' in head
            return route.fulfill(content_type='text/html', body=head+'<button id="open">Start</button>')
        if '/' not in path and path.endswith('.css'):
            return route.fulfill(path=ROOT/'web'/path)
        if path in {'reverse-ui.js', 'remake-editor.js', 'remake.mjs', 'content-filter.mjs', 'engine.mjs', 'continuity.mjs','h3.mjs', 'storyboard.mjs', 'reverse-engine.js', 'screenwriter.js'}:
            return route.fulfill(content_type='text/javascript', path=ROOT/path)
        route.abort()

    page = browser.new_page(viewport={'width': 320, 'height': 640})
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.route('**/*', fixture)
    page.goto('http://127.0.0.1/')
    page.evaluate("""async () => {
      const {setupReverse}=await import('./reverse-ui.js')
      window.state={attempts:0,aborted:0}
      const s=state
      window.ui=setupReverse({
        async run(opts){
          s.opts=opts
          s.attempts++
          opts.signal.addEventListener('abort',()=>s.aborted++)
          opts.onProgress('Inspecting…')
          if(opts.mode==='frames'&&!await opts.confirmFrames({frames:40,calls:4}))return
          if(s.fail)throw Error('Please retry')
          if(s.wait)await new Promise(r=>{s.finish=r})
          return opts.file.type.startsWith('image')?
            {media:'image',shots:['Image text'],frames:1,notes:'<b>notes</b>'}:
            {media:'video',shots:['Video text'],identity:'Subject',duration:opts.duration,frames:40,
             timestamps:Array.from({length:40},(_,i)=>opts.start+i/4),
             notes:Array.from({length:40},(_,i)=>'Observation '+(i+1)).join('\\n')}
        },
        target:media=>({id:media+'-id',name:'Test model',requiresAttach:media==='video'}),
        locked:()=>false,flash:msg=>s.message=msg,
        save:(result,opts)=>{s.saved={result,opts}},
        apply:async (result,opts)=>{if(s.reject)return false;s.used={result,opts}}
      })
      document.querySelector('#open').onclick=()=>ui.open()
      window.openImage=async()=>{
        const image=await new Promise(r=>document.createElement('canvas').toBlob(r))
        ui.open(new File([image],'sample.png'))
      }
    }""")
    loc = lambda suffix: page.locator('#reverse'+suffix)
    page.evaluate('openImage()')
    expect(loc('Analyze')).to_be_enabled()
    expect(loc('Video')).to_be_hidden()
    expect(loc('Attach')).not_to_be_checked()
    expect(loc('Cost')).to_contain_text('Sogni')
    loc('Attach').check()
    loc('Direction').fill('Preserve the framing')
    loc('Analyze').click()
    expect(loc('Review')).to_be_visible()
    expect(loc('Notes')).to_be_hidden()
    loc('Details summary').click()
    expect(loc('Notes')).to_have_text('<b>notes</b>')
    loc('Fields textarea').fill('My edited prompt')
    loc('Adjust').click()
    page.evaluate('state.fail=true')
    loc('Analyze').click()
    expect(loc('Error')).to_contain_text('Please retry')
    loc('Previous').click()
    expect(loc('Fields textarea')).to_have_value('My edited prompt')
    loc('Save').click()
    expect(loc('Dialog')).to_be_hidden()
    assert page.evaluate("""state.saved.result.shots[0]==='My edited prompt'&&
        state.saved.opts.targetModel==='image-id'&&state.saved.opts.direction==='Preserve the framing'&&
        state.saved.opts.attach&&state.saved.opts.file.type==='image/png'""")
    page.evaluate('state.fail=false')
    page.click('#open')
    loc('File').set_input_files(str(mp4))
    expect(loc('Length')).to_have_value('18')
    expect(loc('Attach')).to_be_checked()
    expect(loc('Attach')).to_be_disabled()
    loc('Every').click()
    expect(loc('Length')).to_have_value('15')
    loc('Start').fill('8')
    expect(loc('Analyze')).to_be_disabled()
    loc('Length').fill('10')
    expect(loc('Cost')).to_contain_text('480 frames')
    assert loc('Body').evaluate('el=>el.scrollWidth<=el.clientWidth')
    loc('Analyze').click()
    expect(loc('Cost')).to_contain_text('40 frames')
    loc('Stop').click()
    expect(loc('Setup')).to_be_visible()
    assert page.evaluate('state.aborted===1')
    loc('Analyze').click()
    loc('Confirm').click()
    expect(loc('Review')).to_be_visible()
    expect(loc('Fields')).to_contain_text('0:08')
    loc('Details summary').click()
    expect(loc('PrevFrame')).to_be_disabled()
    loc('NextFrame').click()
    expect(loc('Notes')).to_have_text('Observation 2')
    assert abs(loc('Viewer video').evaluate('v=>v.currentTime') - 8.25) < .02
    loc('Fields textarea').last.fill('Edited motion')
    page.evaluate('state.reject=true')
    loc('Apply').click()
    expect(loc('Review')).to_be_visible()
    page.evaluate('state.reject=false')
    loc('Apply').click()
    assert page.evaluate("""state.used.result.shots[0]==='Edited motion'&&
        state.used.opts.start===8&&state.used.opts.mode==='frames'&&state.used.opts.duration===10""")
    tiny = directory / 'short.mp4'
    subprocess.run([os.getenv('FFMPEG', 'ffmpeg'), '-loglevel', 'error', '-i', str(mp4),
                    '-t', '1.25', '-c:v', 'libx264', '-threads', '1', str(tiny)], check=True)
    page.click('#open')
    loc('File').set_input_files(str(tiny))
    expect(loc('Warning')).to_contain_text('at least 2 seconds')
    expect(loc('Attach')).not_to_be_checked()
    expect(loc('Attach')).to_be_disabled()
    expect(loc('Length')).to_have_value('5')
    expect(loc('Analyze')).to_be_enabled()
    page.evaluate('ui.cancel()')
    page.set_viewport_size({'width': 1180, 'height': 850})
    page.evaluate('state.wait=true;openImage()')
    loc('Analyze').click()
    expect(loc('Work')).to_be_visible()
    page.keyboard.press('Escape')
    expect(loc('Dialog')).to_be_hidden()
    assert page.evaluate('state.aborted===2')
    page.click('#open')
    page.evaluate('state.finish()')
    expect(loc('Empty')).to_be_visible()
    expect(loc('Viewer img')).to_have_count(0)
    page.mouse.click(20, 40)
    expect(loc('Dialog')).to_be_hidden()
    assert not errors, errors


with sync_playwright() as playwright, TemporaryDirectory() as tmp:
    browser = playwright.chromium.launch(
        executable_path=os.getenv('CHROMIUM', '/usr/bin/chromium'), args=['--no-sandbox'])
    exercise(browser, Path(tmp))
    browser.close()
    print('Reverse engineer preview, pricing, retry, editing, apply, save and cancellation passed')
