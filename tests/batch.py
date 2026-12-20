import os
root=os.environ["TEST_DIR"]
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 t=p.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox','--no-proxy-server']).new_page()
 t.on('pageerror',lambda e: print('error',e))
 t.on('console',lambda e:print(e.text[:100]))
 t.route('https://**',lambda r:r.abort())
 t.route_web_socket('**/connect',lambda ws:ws.on_message(lambda data:print('Socket frame',data[:95])))
 t.route("**/app.js",lambda r:r.fulfill(path=root+"/mockapp.js"))
 t.route("**/fixture",lambda r:r.fulfill(path=root+"/test.mp4",content_type="video/mp4"))
 t.add_init_script("""window.saves=[];window.Takechain={background(){},progress(){},start(n){saves.push(n)},write(){},finish(){},rest(id,url,method,key,mime,body){const d=JSON.parse(body);if(d.billing_mode!=="subscription"||d.sogni_tools!==false)throw Error("billing");setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify({choices:[{message:{content:JSON.stringify({shots:["@image1 dances like @video1 in moonlight","@image1 bows"]})}}]}))),40)}}""")
 t.goto('http://127.0.0.1:8080/')
 t.click('#account');t.fill('#key','not-a-real-key');t.click('#closeKey')
 t.set_input_files('#refs',root+'/face.png')
 t.wait_for_selector('#assets img')
 t.set_viewport_size({'width':380,'height':820})
 t.set_input_files('#videos',root+'/motion.mp4')
 t.wait_for_selector('#assets video')
 t.fill('#s0','@')
 t.locator('#shots .tag').first.click()
 assert t.input_value('#s0')=='@image1 '
 t.fill('#s0','@image1 dances like @video1')
 def ai(r):
  d=r.request.post_data_json
  assert d['billing_mode']=='subscription' and d['sogni_tools']==False
  r.fulfill(json={'choices':[{'message':{'content':'{"shots":["@image1 dances like @video1 in moonlight","@image1 bows"]}'}}]})
 t.route('**/sogni/v1/chat/completions',ai)
 t.click('#assistant summary');t.click('#ai');t.wait_for_selector('#undo:enabled');assert 'moonlight' in t.input_value('#s0')
 t.click('#undo');assert t.input_value('#s1')==''
 t.click('#ai');t.wait_for_selector('#undo:enabled')
 t.click('#add');t.wait_for_selector('.job')
 t.click('[data-tab=create]');t.locator('.asset > button:last-child').first.click()
 t.fill('#s0','@image1');t.click('#add');assert 'Unknown' in t.inner_text('#note')
 t.fill('#s0','Camera follows @video1');t.click('[data-secs="60"]');t.locator('#shotTabs button').nth(1).click();t.fill('#s1','Continue')
 t.click('#add');t.wait_for_selector('.job:nth-child(2)');assert t.locator('.job').count()==2
 assert t.evaluate('document.body.scrollWidth<=innerWidth')
 t.click('#run');t.click('#pause')
 t.wait_for_selector('#pause',state='hidden');print(t.inner_text('#msg'))
 t.click('#run')
 t.wait_for_function("document.querySelector('#msg').textContent.match(/Stopped|Batch complete/)",timeout=180000)
 print(t.inner_text('#msg'))
 calls=t.evaluate('window.calls')
 assert [c['n'] for c in calls]==[0,1,0,1,1,1]
 assert '<Subject 1>' in calls[0]['text'] and '<Video 1>' in calls[0]['text']
 assert [c['photo'] for c in calls]==[True,True,False,False,False,False]
 assert t.locator('#output > div').count()==2
 assert t.evaluate('saves.length')==2
 t.reload();t.click('[data-tab=history]');t.wait_for_selector('.record:nth-child(2)')
 t.locator('.record .primary').first.click()
 t.wait_for_selector('#create')
 assert t.input_value('#s0')=='Camera follows @video1'
 assert t.input_value('#length')=='60'
 assert t.locator('.asset video').count()==1
 assert t.locator('.job').count()==2
 print('PASS')
