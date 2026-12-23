"""Offline integration of the production UI and persistent WebView stores."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import os
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import threading
from functools import partial
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory="web"))
threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
    page=browser.new_page(viewport={'width':392,'height':884})
    page.set_default_timeout(8500)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    page.add_init_script("""window.requests=[];window.Takechain={rest(id,url,m,key,type,payload){
      const body=JSON.parse(payload); requests.push(body)
      let result=body.response_format.json_schema.name==='takechain_description'?
      {description:'Explorer with copper helmet.'}:{shots:Array.from({length:12},(_,i)=>'@Nova approaches the ridge '+(i+1))}
      setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify({choices:[{message:{content:JSON.stringify(result)}}]}))),35)
    }}""")
    page.goto('http://127.0.0.1:%s/'%server.server_port)
    page.wait_for_selector('#add:enabled')
    def snap(name):
        if os.environ.get('PREVIEW'):
            page.screenshot(path=os.environ['PREVIEW']+'/'+name+'.png')
    click=page.click
    snap('create')
    page.select_option('#workflow','Reference to video')
    click('#perShot')
    click('#browseModel')
    assert page.locator('.modelEntry').count()>=7
    snap('models')
    page.fill('#find','balanced')
    page.locator('.modelEntry').first.click()
    assert 'Balanced' in page.inner_text('#currentModel')
    click('#custom');page.fill('#minutes','10');page.fill('#sec','1')
    assert page.is_disabled('#applyTime')
    page.fill('#minutes','3');page.fill('#sec','0');click('#applyTime')
    assert page.locator('#shotTabs button').count()==12
    click('#account');page.fill('#key','demo-key');click('#closeKey')
    click('#showPersonas');page.fill('#personaName','Nova')
    page.fill('#personaDescription','Explorer')
    photo=Path(os.environ['TEST_DIR'])/'face.png'
    page.set_input_files('#personaPhotos',[photo,photo])
    page.wait_for_selector('.pp-photo')
    page.check('#personaIncludePhotos')
    click('#personaEnhance')
    page.wait_for_selector('#personaApply')
    assert page.input_value('#personaDescription')=='Explorer'
    click('#personaApply')
    assert 'copper' in page.input_value('#personaDescription')
    click('#personaSaveUse')
    page.wait_for_selector('#cast .tag')
    click('#cast .fileChoice')
    page.locator('.castGrid input').last.uncheck()
    click('#castFiles .primary')
    page.fill('#s0','@Nova climbs a ridge')
    click('#openWriter');click('#ai')
    page.wait_for_selector('#undo:enabled')
    assert 'ridge 12' in page.input_value('#s11')
    assert page.evaluate("JSON.parse(requests[1].messages[1].content[0].text).personas[0].name")=='Nova'
    assert page.evaluate("requests[1].messages[1].content.filter(x=>x.type==='image_url').length") == 1
    click('#add')
    page.wait_for_selector('.job')
    def saved():
        return page.evaluate("""()=>new Promise(resolve=>{let r=indexedDB.open('Takechain03')
        r.onsuccess=()=>{let t=r.result.transaction('batch').objectStore('batch').get('queue')
        t.onsuccess=()=>resolve(t.result.map(j=>({shots:j.shots,secs:j.duration,text:j.personaText,photos:j.refs.filter(a=>a.file.size).length,prompt:j.singlePrompt,params:j.params})))}})""")
    j=saved()[0]
    assert len(j['shots'])==12 and j['secs']==180 and 'copper' in j['text'] and j['photos']==1
    page.reload();page.wait_for_selector('#add:enabled')
    click('#choices [data-medium=image]')
    page.select_option('#workflow','Edit image')
    click('#showPersonas');click('.pp-card');click('#personaUse')
    assert page.input_value('#s0').strip()=='@Nova'
    click('#add');page.wait_for_selector('.job:nth-child(2)')
    second=saved()[1]
    assert len(second['params']['contextImages'])==2 and 'copper' in second['prompt']
    # Both autocomplete and manually typed handles can switch the default
    # text workflow to reference mode without moving the caret to shot 1.
    page.reload();page.wait_for_selector('#add:enabled')
    page.select_option('#workflow','Text to video')
    click('#perShot')
    page.fill('#s0','Start')
    page.locator('#shotTabs button').nth(1).click()
    page.fill('#s1','Now @No')
    click('#shots .tag')
    assert page.input_value('#s0')=='Start'
    assert page.input_value('#s1').strip()=='Now @Nova'
    assert page.is_visible('#s1') and page.input_value('#workflow')=='Reference to video'
    page.reload();page.wait_for_selector('#add:enabled')
    page.select_option('#workflow','Text to video')
    page.fill('#s0','@Nova travels north.')
    click('#add');page.wait_for_selector('.job:nth-child(3)')
    assert page.input_value('#workflow')=='Reference to video'
    assert saved()[2]['photos']==2
    assert not errors,errors
    print('PASS · model filtering, 3 min, persona creation, vision, 12-shot Screenwriter, persistent queue, Qwen Edit')
    browser.close()
server.shutdown()
