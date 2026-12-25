"""The highlight is visual only. Exercise programmatic and native edits."""
import os
from playwright.sync_api import sync_playwright,expect

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    page=browser.new_page(viewport={'width':360,'height':800})
    page.set_default_timeout(5000)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.route('https://**',lambda r:r.abort())
    page.goto('http://127.0.0.1:8080/')
    field=page.locator('#s0')
    expect(page.locator('#add')).to_be_enabled()
    marks=page.locator('#shots .refInk mark')
    draft='(@Nova) watches @image1.\n'+'Line of movement.\n'*12+'Follow @video1 and @audio1. test@example.com <img>'
    field.fill(draft)
    expect(marks).to_have_text(['@Nova','@image1','@video1','@audio1'])
    expect(marks.first).to_have_css('color','rgb(255, 255, 255)')
    expect(marks.first).to_have_css('background-color','rgb(9, 102, 202)')
    assert not page.locator('#shots .refInk img').count()
    field.press('Control+End')
    # Let the scroll listener run without compiling a polling expression
    # inside the page. Studio's CSP deliberately rejects unsafe-eval.
    aligned=field.evaluate("""f=>new Promise(resolve=>{
        const deadline=performance.now()+4500
        function check(){
            if(f.scrollTop>0&&f.scrollTop===f.parentElement.querySelector('.refInk').scrollTop)return resolve(true)
            if(performance.now()>=deadline)return resolve(false)
            requestAnimationFrame(check)
        }
        check()
    })""")
    assert aligned
    expect(field).to_have_value(draft)
    field.evaluate("f=>{f.value='Follow ';f.setRangeText('@Guide-2 ',7,7,'end')}")
    expect(marks).to_have_text(['@Guide-2'])
    assert field.evaluate('f=>f.selectionStart===f.value.length')
    field.press('Control+a')
    field.press('Backspace')
    expect(marks).to_have_count(0)
    page.click('#openWriter')
    page.click('#writerMore summary')
    expect(page.locator('#vision')).to_be_checked()
    expect(page.locator('#videoVision')).to_be_checked()
    page.uncheck('#videoVision')
    page.reload()
    expect(page.locator('#add')).to_be_enabled()
    expect(page.locator('#videoVision')).not_to_be_checked()
    expect(page.locator('#vision')).to_be_checked()
    assert not errors,errors
    browser.close()
    print('PASS · reference tags, scroll alignment, native editing and saved vision opt-out')
