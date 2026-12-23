"""No paid calls. Exercise the real Docker relay and an Android bridge fixture."""
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import os

root = Path(os.environ['TEST_DIR'])
url = 'http://127.0.0.1:8080/'
key = 'private-test-key'
errors = []

def open_page(context):
    p = context.new_page()
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.set_default_timeout(12000)
    p.goto(url)
    expect(p.locator('#add')).to_be_enabled()
    p.click('#account')
    p.fill('#key', key)
    p.click('#closeKey')
    return p

def start(p):
    p.click('[aria-controls=refHint]')
    expect(p.locator('#refHint')).to_be_visible()
    p.click('[aria-controls=refHint]')
    expect(p.locator('#refHint')).to_be_hidden()
    p.click('[data-secs="60"]')
    p.fill('#s0','secret story about roses')
    p.click('#openWriter')
    p.click('[data-mode=Studio]')
    p.click('#expandShots')

with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    context = browser.new_context(viewport={'width':360,'height':830},permissions=['clipboard-read','clipboard-write'])
    page = open_page(context)
    start(page)
    expect(page.locator('#writerBackground')).to_contain_text('close this tab')
    assert page.eval_on_selector('#writerMeter','e=>e.value>0 && e.value<e.max')
    page.close()
    (root/'release-draft').touch()
    page = open_page(context)
    loc = page.locator
    expect(loc('#writerTrack textarea')).to_have_count(4)
    expect(loc('#s0')).to_have_value('')
    assert (root/'writer-calls').read_text()=='draft\nreview\n'
    assert page.eval_on_selector('#writerMeter','e=>e.value===e.max')
    for i in range(4):
        expect(loc('#writerIndex')).to_have_text(f'{i+1} of 4')
        field=loc('#writerTrack textarea').nth(i)
        expect(field).to_have_value('Checked scene '+str(i+1))
        assert field.evaluate('e=>e.readOnly')
        if i<3: page.click('#writerNext')
    page.click('#writerPrev')
    expect(loc('#writerIndex')).to_have_text('3 of 4')
    loc('#writerTrack button').nth(2).click()
    assert page.evaluate('navigator.clipboard.readText()')=='Checked scene 3'
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.click('#account')
    page.click('#diagnostics summary')
    expect(loc('#logView')).to_contain_text('recovered')
    page.click('#copyLog')
    logs=page.evaluate('navigator.clipboard.readText()')
    assert 'prepare' in logs and 'complete' in logs and 'recovered' in logs
    assert all(x not in logs for x in (key,'roses','Checked scene','Bearer','http://'))
    with page.expect_download() as result:
        page.click('#exportLog')
    assert result.value.path().read_text()==logs
    page.click('#clearLog')
    expect(loc('#logView')).not_to_contain_text('recovered')
    page.click('#closeKey')
    page.click('[data-secs="60"]')
    page.click('#useResults')
    expect(loc('#s3')).to_have_value('Checked scene 4')
    page.click('#discardResults')
    expect(loc('#writerResults')).to_be_hidden()
    print('PASS · Closed-tab Studio, isolated editor, timed carousel, safe clipboard and file export')
    context.add_init_script("""window.calls=[]
      window.Takechain={
       beginWriter(id){calls.push(['begin',id]);return true},
       endWriter(id,ok){calls.push(['end',id,ok])},
       progress(s){calls.push(['progress',s])},
       exportLog(text){window.saved=text;return true},
       rest(id,url,method,key,type,body){
        if(!url.endsWith('/chat/completions'))return tcResponse(id,401,btoa('{}'))
        const ordered=['First','Second','Third','Fourth']
        const shots=window.fail?[]:window.beats?[ordered]:ordered
        setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify({choices:[{message:{content:JSON.stringify({shots})}}]}))),200)
       }
      }""")
    page = open_page(context)
    start(page)
    expect(page.locator('#writerTrack textarea')).to_have_count(4)
    expect(page.locator('#undo')).to_be_enabled()
    assert page.evaluate("calls[0][0]==='begin'&&calls.at(-1)[0]==='end'&&calls[0][1]===calls.at(-1)[1]&&calls.at(-1)[2]&&calls.some(c=>c[1].includes('Reviewing'))")
    page.evaluate('window.fail=true')
    page.click('#ai')
    expect(page.locator('#writerStatus')).to_contain_text('wrong number')
    expect(page.locator('#ai')).to_be_enabled()
    assert page.evaluate("calls.at(-1)[0]==='end'&&!calls.at(-1)[2]")
    expect(page.locator('#s0')).to_have_value('First')
    page.evaluate('window.fail=false;window.beats=true')
    page.click('#wholePrompt')
    page.click('#ai')
    expect(page.locator('#writerTrack textarea').last).to_have_value('Fourth')
    expect(page.locator('#undo')).to_be_enabled()
    assert 'Beat 4: Fourth' in page.input_value('#s0')
    page.eval_on_selector('#writerTrack','e=>e.scrollLeft=e.scrollWidth')
    expect(page.locator('#writerIndex')).to_have_text('4 of 4')
    print('PASS · H3 beats stay together in the master editor and scroll as separate timed prompts')
    page.click('#account')
    page.click('#diagnostics summary')
    page.click('#exportLog')
    assert page.evaluate("saved.includes('writer_failed')&&!saved.includes('private-test-key')&&!saved.includes('First')")
    print('PASS · Android service lifecycle, progress stages, failure cleanup and diagnostics')
    assert not errors,errors
    browser.close()
