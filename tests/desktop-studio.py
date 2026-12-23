"""A private standalone container profile on loopback. No Sogni calls."""
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
LAUNCH = """
const net=require('node:net'),listen=net.Server.prototype.listen
net.Server.prototype.listen=function(port,host,...args){
 if(port===8080)this.once('listening',()=>console.log(this.address().port))
 return listen.call(this,0,'127.0.0.1',...args)
}
require('./worker.cjs')
"""

def exercise(page,url,password):
    errors=[]
    page.on('pageerror',lambda err:errors.append(str(err)))
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url) else r.abort())
    page.set_default_timeout(15000)
    page.goto(url)
    def login(pw):
        page.fill('[name=username]','owner')
        page.fill('[name=password]',pw)
        page.click('form button')
        expect(page.locator('#add')).to_be_enabled(timeout=20000)
    login(password)
    for width in (1366,1024,800,760,390,320):
        page.set_viewport_size({'width':width,'height':820})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),width
        if width>=760:
            expect(page.locator('#stage')).to_be_visible()
            assert page.evaluate("""() => {
              const box=id=>document.getElementById(id).getBoundingClientRect()
              return box('director').right<=box('inspector').left && box('generateNow').bottom<=innerHeight
            }""")
        else:
            expect(page.locator('#stage')).to_be_hidden()
    page.click('#navMenu')
    page.click('#shortcutMenu [data-open=library]')
    expect(page.locator('#library #assetControls')).to_be_visible()
    page.click('#libraryCreate')
    page.set_viewport_size({'width':1280,'height':800})
    page.set_input_files('#stagePicker',str(ROOT/'web/style-stock.webp'))
    expect(page.locator('#stageMedia img')).to_be_visible()
    expect(page.locator('#assetStatus')).to_have_text('Saved to library.')
    page.click('[data-tab=library]')
    expect(page.locator('#library .vaultCard')).to_have_count(1)
    page.click('[data-tab=gallery]')
    expect(page.locator('#gallery #assetLibrary summary')).to_be_visible()
    page.click('[data-tab=settings]')
    page.click('#adminChange summary')
    page.fill('#currentPassword',password)
    new=secrets.token_hex(20)
    page.fill('#nextPassword',new)
    page.fill('#confirmPassword','different-pass-123456')
    page.click('#changePassword')
    expect(page.locator('#passwordError')).to_contain_text('match')
    page.fill('#confirmPassword',new)
    page.click('#changePassword')
    expect(page.locator('#changed')).to_be_visible(timeout=20000)
    login(new)
    assert not errors,errors

with tempfile.TemporaryDirectory() as tmp:
    password=secrets.token_hex(20)
    env={**os.environ,'DATA_DIR':tmp,'TAKECHAIN_REQUIRE_LOGIN':'1'}
    env.pop('TAKECHAIN_HTTPS_DIR',None)
    subprocess.run(['node','credentials.cjs'],cwd=ROOT,check=True,text=True,input='owner\n'+password+'\n',
                   env={**env,'TAKECHAIN_HTTPS_DIR':str(Path(tmp)/'.access')})
    worker=subprocess.Popen(['node','-e',LAUNCH],cwd=ROOT,env=env,stdout=subprocess.PIPE,text=True)
    try:
        url='http://127.0.0.1:%d/' % int(worker.stdout.readline())
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
            try:
                exercise(browser.new_page(),url,password)
            finally:
                browser.close()
    finally:
        worker.terminate()
        worker.wait(timeout=10)
print('PASS desktop and tablet workspace, phone menu, assets and password rotation')
