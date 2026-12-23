"""End-to-end Settings test with an isolated Docker server and two browser profiles.

Only the native bridge is simulated. The separate server tests cover TLS and
authorization. Browser buttons and automatic sync use the production bundle.
"""
import os
from pathlib import Path
import re
import subprocess
import tempfile
from time import monotonic
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
# Bind only ephemeral test listeners on loopback, even if another test or a
# production Studio installation already owns ports 8080 and 8787.
LAUNCH = """
const net=require('node:net'), listen=net.Server.prototype.listen
net.Server.prototype.listen=function(port,host,...rest){
  if (port===8080) this.once('listening',()=>console.log(this.address().port))
  return listen.call(this,0,'127.0.0.1',...rest)
}
require('./worker.cjs')
"""

# Shorten just the foreground polling cadence. No test clicks "Sync now".
POLL = """
const nativeInterval=window.setInterval
window.setInterval=(fn,ms,...args)=>nativeInterval(fn,ms===30000?1600:ms,...args)
"""
MOBILE = """
window.Takechain={
  loadApiKey: ()=>'',
  archive: ()=>'{"enabled":false,"running":false,"items":[]}',
  async library(id,action,path,body) {
    const reply=(status,value)=>window.tcLibraryResponse(id,status,
      btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))))
    const saved=()=>JSON.parse(localStorage.getItem('testPair')||'{"enabled":false}')
    if(action==='unlink')localStorage.removeItem('testPair')
    if(action==='unlink'||action==='status')return reply(200,saved())
    const pair=action==='pair'
    if(pair ? !await checkPair(path,body) : action!=='post'||!saved().enabled)
      return reply(401,{error:'Invalid pairing'})
    const res=await fetch(pair?'/library/index':path,{method:'POST',
      headers:{'X-Takechain':'1','Content-Type':'application/json'},body:pair?'{}':body})
    const value=await res.json()
    if(!pair||!res.ok)return reply(res.status,value)
    localStorage.setItem('testPair',JSON.stringify({enabled:true,host:path,hub:value.hub}))
    reply(200,saved())
  }
}
"""


def bundle(tmp):
    web = tmp/'web'
    web.mkdir()
    for file in (ROOT/'web').iterdir():
        if file.name != 'app.js':
            (web/file.name).symlink_to(file)
    for source, target, options in [
        ('client.js', web/'app.js', ['--minify', '--alias:isomorphic-ws=./socket.js']),
        ('server.cjs', tmp/'worker.cjs', ['--platform=node', '--external:bufferutil', '--external:utf-8-validate']),
    ]:
        subprocess.run(['node_modules/.bin/esbuild',source,'--bundle','--log-level=error',
                        '--outfile='+str(target),*options], cwd=ROOT, check=True)


def save(page, name, text, look):
    page.click('[data-tab=create]')
    page.click('#choices [data-medium=image]')
    page.fill('#s0', text)
    page.click('#savePrompt')
    page.fill('#savedName', name)
    page.click('#saveEntry')
    expect(page.locator('#savedDialog')).to_be_hidden()
    page.click('#styleTab')
    page.click('#looks [data-look='+look+']')
    page.click('#strengths button:last-child')
    page.fill('#visualNotes', name+'\nWarm shadows')
    page.click('#saveStyle')
    page.fill('#savedName', name+' palette')
    page.click('#saveEntry')
    expect(page.locator('#savedDialog')).to_be_hidden()
    page.click('#applyStyle')


def use(page, name, text, look):
    page.click('#myPrompts')
    page.locator('.savedEntry').filter(has_text=name).locator('[data-action=use]').click()
    expect(page.locator('#s0')).to_have_value(text)
    page.click('#styleTab')
    page.locator('#myStyles').click()
    page.locator('.savedEntry').filter(has_text=name).locator('[data-action=use]').click()
    expect(page.locator('#activeStyleTitle')).to_have_text(name+' palette')
    expect(page.locator('#visualNotes')).to_have_value(name+'\nWarm shadows')
    expect(page.locator('#looks [data-look='+look+']')).to_have_attribute('aria-pressed','true')
    expect(page.locator('#strengths button:last-child')).to_have_attribute('aria-pressed','true')
    page.click('#applyStyle')


def exercise(desktop, phone, url):
    errors=[]
    code=''
    phone.expose_function('checkPair', lambda host,token: (host=='192.168.1.25' and bool(code) and token==code) or (host=='' and token=='TC1:studio.example.com:bW9jaw=='))
    phone.add_init_script(MOBILE)
    for page in [desktop,phone]:
        page.add_init_script(POLL)
        page.on('pageerror',lambda error: errors.append(str(error)))
        page.on('dialog',lambda dialog: dialog.accept())
        page.set_default_timeout(10000)
        def route(request):
            req=request.request
            if req.url.startswith(url) and (req.method=='GET' or req.url.startswith(url+'library/') or req.url.startswith(url+'assets/')):
                return request.continue_()
            errors.append('unexpected network request')
            request.abort()
        page.route('**/*',route)
        page.goto(url)
        expect(page.locator('#add')).to_be_enabled()
        page.click('[data-tab=settings]')
        expect(page.locator('#libraryBadge')).to_have_text('Off')
        expect(page.locator('#libraryToggle')).to_be_enabled()

    desktop.click('#libraryToggle')
    expect(desktop.locator('#pairReveal')).to_be_visible(timeout=20000)
    code=desktop.input_value('#pairSecret')
    assert re.fullmatch(r'[\w-]{43}\.[\w-]{43}',code)
    desktop.click('#hidePair')
    expect(desktop.locator('#pairSecret')).to_have_value('')
    desktop.click('#newPair')
    expect(desktop.locator('#pairReveal')).to_be_visible()
    assert desktop.input_value('#pairSecret')==code
    phone.click('#manualLink summary')
    phone.fill('#pairHost','192.168.1.25')
    phone.fill('#pairCode','invalid')
    phone.click('#libraryToggle')
    expect(phone.locator('#libraryStatus')).to_contain_text('pairing code')
    expect(phone.locator('#libraryBadge')).to_have_text('Off')
    phone.fill('#pairCode',code)
    phone.click('#libraryToggle')
    expect(phone.locator('#libraryStatus')).to_contain_text('received')
    expect(phone.locator('#pairCode')).to_have_value('')
    for page in [desktop,phone]:
        expect(page.locator('#libraryBadge')).to_have_text('On')
        for width in (320,392):
            page.set_viewport_size({'width':width,'height':844})
            assert page.evaluate('document.body.scrollWidth<=innerWidth')
    a=('Archipelago','A small boat at dusk.','film')
    b=('Glasshouse','Lumière on glass 🌿','watercolor')
    save(desktop,*a)
    expect(desktop.locator('#pairSecret')).to_have_value('')
    save(phone,*b)
    for page,entry in [(desktop,b),(phone,a)]:
        for selector in ['#promptCount','#styleCount']:
            expect(page.locator(selector)).to_have_text('2',timeout=12000)
        use(page,*entry)

    for page,entry in [(desktop,b),(phone,a)]:
        page.reload()
        expect(page.locator('#add')).to_be_enabled()
        expect(page.locator('#libraryBadge')).to_have_text('On')
        expect(page.locator('#libraryStatus')).to_contain_text('received')
        assert code not in page.evaluate('JSON.stringify(localStorage)')
        use(page,*entry)

    # A persona imported while Create is open must be usable immediately.
    desktop.click('#showPersonas')
    desktop.fill('#personaName','Nova')
    desktop.fill('#personaDescription','Copper coat')
    desktop.evaluate("""async()=>{
      const canvas=document.createElement('canvas')
      canvas.getContext('2d').fillRect(0,0,80,80)
      const image=await new Promise(ok=>canvas.toBlob(ok))
      const files=new DataTransfer(), picker=document.querySelector('#personaPhotos')
      files.items.add(new File([image],'cover.png',{type:'image/png'}))
      picker.files=files.files
      picker.dispatchEvent(new Event('change'))
    }""")
    desktop.wait_for_selector('.pp-photo')
    desktop.click('#personaSaveUse')
    desktop.wait_for_selector('#cast .tag')
    expect(phone.locator('#libraryStatus')).to_contain_text('1 received',timeout=12000)
    phone.click('#showPersonas')
    phone.click('.pp-card')
    expect(phone.locator('#personas')).to_contain_text('Copper coat')
    phone.click('#personaUse')
    expect(phone.locator('#cast .tag')).to_have_text('@Nova')
    phone.click('[data-tab=gallery]')
    phone.click('#assetLibrary summary')
    expect(phone.locator('.vaultCard strong')).to_have_text('cover.png')
    expect(phone.locator('.vaultCard button')).to_have_text('Use')
    assert phone.locator('.vaultCard img').evaluate('el=>el.src.startsWith("blob:")')
    desktop.click('[data-tab=gallery]')
    desktop.click('#assetLibrary summary')
    desktop.click('.vaultCard button:text("Delete")')
    expect(phone.locator('.vaultCard')).to_have_count(0,timeout=12000)

    phone.click('[data-tab=settings]')
    phone.click('#libraryToggle')
    expect(phone.locator('#libraryBadge')).to_have_text('Off')
    phone.reload()
    expect(phone.locator('#add')).to_be_enabled()
    expect(phone.locator('#libraryToggle')).to_be_enabled()
    expect(phone.locator('#libraryBadge')).to_have_text('Off')
    phone.click('[data-tab=settings]')
    phone.fill('#pairCode','TC1:studio.example.com:bW9jaw==')
    expect(phone.locator('#manualLink')).to_be_hidden()
    phone.click('#libraryToggle')
    expect(phone.locator('#libraryBadge')).to_have_text('On')
    assert 'TC1:' not in phone.evaluate('JSON.stringify(localStorage)')
    phone.click('#libraryToggle')
    expect(phone.locator('#libraryBadge')).to_have_text('Off')
    save(desktop,'Another','A new scene','mono')
    deadline=monotonic()+12
    while True:
        size=desktop.evaluate("""async()=>{
          const res=await fetch('/library/index',{method:'POST',body:'{}',
            headers:{'X-Takechain':'1','Content-Type':'application/json'}})
          return (await res.json()).entries.length
        }""")
        if size==7:
            break
        assert monotonic()<deadline, size
        desktop.wait_for_timeout(250)
    phone.reload()
    expect(phone.locator('#add')).to_be_enabled()
    expect(phone.locator('#libraryBadge')).to_have_text('Off')
    expect(phone.locator('#promptCount')).to_have_text('2')
    expect(phone.locator('#styleCount')).to_have_text('2')
    use(phone,*a)
    desktop.click('[data-tab=settings]')
    desktop.click('#libraryToggle')
    expect(desktop.locator('#libraryBadge')).to_have_text('Off')
    assert not errors,errors


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as folder:
        tmp=Path(folder)
        bundle(tmp)
        process=subprocess.Popen(['node','-e',LAUNCH],cwd=tmp,env={**os.environ,'DATA_DIR':str(tmp/'data')},
                                 stdout=subprocess.PIPE,text=True)
        try:
            url='http://127.0.0.1:%d/' % int(process.stdout.readline())
            with sync_playwright() as p:
                browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
                try:
                    exercise(browser.new_page(),browser.new_page(),url)
                finally:
                    browser.close()
        finally:
            process.terminate()
            process.wait(timeout=10)
    print('PASS · Settings pairing, automatic prompt, style and persona sync, refresh and unlink')
