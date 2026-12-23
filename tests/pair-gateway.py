"""Exercise the Unraid owner UI and the pinned phone endpoint on loopback."""
import base64
import hashlib
import http.client
import json
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import tempfile
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
LAN = '192.168.8.119'
HOST = LAN + ':18443'
LAUNCH = """
const net=require('node:net'),listen=net.Server.prototype.listen
net.Server.prototype.listen=function(port,host,...args){
 if(port===8443)this.once('listening',()=>console.log(this.address().port))
 return listen.call(this,0,'127.0.0.1',...args)
}
require('./worker.cjs')
"""

def exercise(p,port,password,cert):
    origin='https://'+HOST
    errors=[]
    p.on('pageerror',lambda err:errors.append(str(err)))
    p.on('dialog',lambda dialog:dialog.accept())
    p.route('**/*',lambda r:r.continue_() if r.request.url.startswith(origin+'/') else r.abort())
    p.context.grant_permissions(['clipboard-read','clipboard-write'],origin=origin)
    p.set_default_timeout(20000)
    p.goto(origin+'/')
    p.fill('[name=username]','owner')
    p.fill('[name=password]',password)
    p.click('form button')
    expect(p.locator('#add')).to_be_enabled()
    p.click('#account')
    expect(p.locator('#libraryBadge')).to_have_text('Off')
    expect(p.locator('#quickPair')).to_be_visible()
    expect(p.locator('#libraryToggle')).to_be_hidden()
    expect(p.locator('#rotatePair')).to_be_hidden()
    expect(p.locator('#pairReveal')).to_be_hidden()
    expect(p.locator('#serviceSetup')).to_be_hidden()
    p.click('#quickPair')
    expect(p.locator('#copyState')).to_contain_text('Copied')
    expect(p.locator('#libraryBadge')).to_have_text('On')
    code=p.evaluate('navigator.clipboard.readText()')
    assert code.startswith('TC2:'+LAN+':')
    pin,ticket=base64.b64decode(code.split(':')[2]).decode().split('.')
    der=ssl.PEM_cert_to_DER_cert(cert.read_text())
    assert pin==base64.urlsafe_b64encode(hashlib.sha256(der).digest()).rstrip(b'=').decode()
    tls=ssl.create_default_context(cafile=str(cert))
    tls.check_hostname=False  # Loopback transport only. Verify the precise certificate below.
    def phone(path,token,status):
        c=http.client.HTTPSConnection('127.0.0.1',port,context=tls,timeout=8)
        try:
            c.connect()
            assert c.sock.getpeercert(True)==der
            c.request('POST',path,'{}',{'Host':HOST,'Content-Type':'application/json','Authorization':'Bearer '+token})
            r=c.getresponse()
            assert r.status==status,(path,r.status)
            return json.loads(r.read())
        finally:
            c.close()
    phone('/access/invite',ticket,403)
    phone('/library/index',ticket,401)
    device=phone('/library/pair',ticket,200)['device']
    phone('/library/pair',ticket,401)
    phone('/library/index',device,200)
    phone('/library/config',device,404)
    phone('/access/password',device,403)
    assert phone('/library/assets',device,200)['writable']
    p.click('#syncDetails summary')
    p.click('#rotatePair')
    expect(p.locator('#copyState')).to_contain_text('revoked')
    phone('/library/index',device,401)
    print('PASS LAN code, clipboard, TLS pin, one-time redemption, device scope and revocation')
    p.click('#accessPanel summary')
    p.fill('#cf_hostname','studio.example.org')
    p.fill('#cf_team','example')
    p.fill('#cf_audience','1'*64)
    p.click('#cfSave')
    expect(p.locator('#remoteAddress')).to_have_text('https://studio.example.org/mcp')
    expect(p.locator('#phoneRoute')).to_have_value('lan')
    expect(p.locator('#phoneSecret')).to_be_hidden()
    p.select_option('#phoneRoute','tunnel')
    test_id='example.phone'
    secret=secrets.token_hex(24)
    p.fill('#phoneId',test_id)
    p.fill('#phoneSecret',secret)
    p.check('#rememberPhone')
    with p.expect_request('**/access/invite') as event:
        p.click('#quickPair')
    assert event.value.post_data_json=={'kind':'tunnel','host':'studio.example.org'}
    expect(p.locator('#copyState')).to_contain_text('Copied')
    invite=p.evaluate('navigator.clipboard.readText()')
    assert invite.startswith('TC1:studio.example.org:')
    fields=base64.b64decode(invite.split(':')[2]).decode().split(':')
    assert fields[1:]==[test_id,secret]
    phone('/library/pair',fields[0].split('.')[1],401)
    assert secret not in p.evaluate('JSON.stringify(localStorage)')
    assert secret not in p.locator('#logView').inner_text()
    p.reload()
    expect(p.locator('#add')).to_be_enabled()
    p.click('#account')
    expect(p.locator('#phoneRoute')).to_have_value('tunnel')
    expect(p.locator('#forgetPhone')).to_be_hidden()
    p.click('#quickPair')
    expect(p.locator('#copyState')).to_contain_text('Copied')
    other=p.evaluate('navigator.clipboard.readText()')
    assert invite!=other and other.startswith('TC1:studio.example.org:')
    assert base64.b64decode(other.split(':')[2]).decode().split(':')[1:]==fields[1:]
    p.click('#serviceDetails summary')
    p.click('#forgetPhone')
    expect(p.locator('#phoneSecret')).to_have_value('')
    p.select_option('#phoneRoute','lan')
    p.evaluate("""() => {
      Object.defineProperty(navigator,'clipboard',{value:undefined})
      document.execCommand=()=>false
    }""")
    p.click('#quickPair')
    expect(p.locator('#pairSecret')).to_be_visible()
    assert p.input_value('#pairSecret').startswith('TC2:'+LAN+':')
    assert not errors,errors
    print('PASS tunnel code, no token sent to Studio, browser remember/forget and clipboard fallback')

with tempfile.TemporaryDirectory() as folder:
    tmp=Path(folder)
    env={**os.environ,'DATA_DIR':str(tmp/'data'),'TAKECHAIN_LAN_IP':LAN,'TAKECHAIN_HTTPS_DIR':folder}
    password=secrets.token_hex(20)
    cert=tmp/'lan.crt'
    subprocess.run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',tmp/'lan.key',
                    '-out',cert,'-days','1','-subj','/CN=Takechain','-addext','subjectAltName=IP:'+LAN],
                   check=True,stderr=subprocess.DEVNULL)
    subprocess.run(['node','credentials.cjs'],cwd=ROOT,check=True,text=True,input='owner\n'+password+'\n',env=env)
    worker=subprocess.Popen(['node','-e',LAUNCH],cwd=ROOT,env=env,stdout=subprocess.PIPE,text=True)
    try:
        port=int(worker.stdout.readline())
        with sync_playwright() as pw:
            browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server',
                '--host-resolver-rules=MAP '+HOST+' 127.0.0.1:'+str(port)])
            try:
                exercise(browser.new_page(ignore_https_errors=True),port,password,cert)
            finally:
                browser.close()
    finally:
        worker.terminate()
        worker.wait(timeout=10)
