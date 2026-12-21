"""Cancel selected jobs in a live batch on both platforms, without Sogni."""
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

root = Path(os.environ['TEST_DIR'])
url = os.getenv('TEST_ORIGIN','http://127.0.0.1:8080')
assert urlsplit(url).hostname == '127.0.0.1'

def exercise(page,mobile):
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(15000)
    def route(r):
        path=urlsplit(r.request.url).path
        if not r.request.url.startswith(url+'/') or path.startswith('/sogni/'):
            return r.abort()
        if mobile and path=='/app.js':
            return r.fulfill(path=root/'mockapp.js')
        if mobile and path=='/fixture':
            return r.fulfill(path=root/'test.mp4',content_type='video/mp4')
        r.continue_()
    page.route('**/*', route)
    if mobile:
        page.add_init_script("""window.Takechain={
            beginQueue(){return true},endQueue(){},progress(){},start(){},write(){},finish(){},
            rest(id){setTimeout(()=>tcResponse(id,403,btoa('{}')),1)}}""")
    reject=False
    page.on('dialog',lambda d:d.dismiss() if reject else d.accept())
    page.goto(url)
    loc,click=page.locator,page.click
    expect(loc('#add')).to_be_enabled()
    rows=loc('#queue .job')
    start=rows.count()
    row=lambda i:rows.nth(start+i)
    click('[data-secs="15"]')
    page.set_input_files('#refs',root/'face.png')
    expect(loc('#assets img')).to_have_count(1)
    if mobile:
        page.set_input_files('#videos',root/'motion.mp4')
        expect(loc('#assets video')).to_have_count(1)
    page.fill('#s0','Older waiting job')
    click('#add')
    expect(row(0)).to_contain_text('Waiting')
    click('[data-tab=create]')
    click('#generateNow')
    page.fill('#key','fixture-only')
    click('#closeKey')
    click('#createAdvanced > summary')
    page.fill('#copies','3')
    page.fill('#s0','hold for cancel')
    click('#generateNow')
    expect(rows).to_have_count(start+4)
    click('[data-tab=queueTab]')
    batch=loc('#cancelBatch')
    expect(batch).to_have_text('Cancel batch (3)')
    expect(row(1)).to_contain_text('Sogni ID')
    assert page.evaluate('document.body.scrollWidth<=innerWidth')
    reject=True
    row(2).get_by_text('Cancel job',exact=True).click()
    expect(row(2)).to_contain_text('Waiting')
    reject=False
    row(2).get_by_text('Cancel job',exact=True).click()
    expect(row(2)).to_contain_text('Canceled')
    expect(batch).to_have_text('Cancel batch (2)')
    row(1).get_by_text('Cancel job',exact=True).click()
    expect(row(1)).to_contain_text('Canceled')
    expect(row(3)).to_contain_text('Sogni ID')
    expect(batch).to_have_text('Cancel batch (1)')
    batch.click()
    expect(loc('#pause')).to_be_hidden()
    expect(row(0)).to_contain_text('Waiting')
    expect(loc('#directMessage')).to_contain_text('Batch canceled')
    if mobile:
        assert page.evaluate("canceled.length===2 && calls.length===2")
    else:
        assert (root/'cancel-log').read_text().splitlines()==['test','test']
    click('[data-tab=create]')
    page.fill('#copies','2')
    click('#add')
    expect(rows).to_have_count(start+6)
    row(4).get_by_text('Cancel 2 copies').click()
    expect(row(5)).to_contain_text('Canceled')
    expect(row(0)).to_contain_text('Waiting')
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('[data-tab=queueTab]')
    for i in range(1,6):
        expect(row(i)).to_contain_text('Canceled')
        expect(row(i).locator('.cancelActions')).to_have_count(0)
    expect(batch).to_have_text('Cancel all queued (1)')
    batch.click()
    expect(row(0)).to_contain_text('Canceled')
    expect(batch).to_be_hidden()
    expect(loc('#summary')).to_contain_text('0 renders left')
    if not mobile:
        headers={'x-takechain':'1'}
        status=page.request.get(url+'/status',headers=headers).json()
        for job in status['jobs'][start:]:
            assert job['state']=='Canceled' and not job['output']
            assert page.request.post(url+'/remove/'+job['uid'],headers=headers).ok
    assert not errors,errors
    print('PASS ·', 'Android' if mobile else 'Docker','individual, group and active batch cancellation, scope and restart')

with sync_playwright() as runner:
    browser=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
    for mobile in (True,False):
        page=browser.new_page(viewport={'width':360 if mobile else 1200,'height':840})
        exercise(page,mobile)
        page.close()
    browser.close()
