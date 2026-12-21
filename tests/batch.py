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
 t.add_init_script("""
  window.saves=[]
  window.completedRenders=0
  window.balanceReads=[]
  // Only a successful mock SDK result changes the simulated account balance.
  const network=window.fetch.bind(window)
  window.fetch=async(input,init)=>{
   const response=await network(input,init)
   if(response.ok&&new URL(response.url).pathname==='/fixture')completedRenders++
   return response
  }
  window.Takechain={
   background(){},progress(){},start(n){saves.push(n)},write(){},finish(){},
   rest(id,url,method,key,mime,body){
    const path=new URL(url).pathname
    const reply=(payload,delay=40)=>setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify(payload))),delay)
    if(method==='GET'){
     if(key!=='not-a-real-key')throw Error('Wrong account key')
     const data={
      '/v2/account/me':{username:'Nova'},
      '/v1/subscriptions/status':{subscription:{active:true,status:'active',tier:'unlimited_pro'}},
      '/v4/account/balance':{spark:{net:String(1000-completedRenders*10),premiumCredit:'4.50'}}
     }[path]
     if(!data)throw Error('Unexpected account request: '+path)
     if(data.spark)balanceReads.push(completedRenders)
     // A balance response may still be pending when another shot finishes.
     reply({status:'success',data},data.spark&&completedRenders?450:20)
     return
    }
    const d=JSON.parse(body)
    if(d.billing_mode!=="subscription"||d.sogni_tools!==false)throw Error("billing")
    reply({choices:[{message:{content:JSON.stringify({shots:["@image1 dances like @video1 in moonlight","@image1 bows"]})}}]})
   }
  }
 """)
 t.goto('http://127.0.0.1:8080/')
 t.click('#account');t.fill('#key','not-a-real-key');t.click('#testKey')
 t.wait_for_selector('#keyPanel[data-state=verified]')
 assert t.inner_text('#sparkBalance')=='1,000'
 assert t.inner_text('#planName')=='Unlimited Pro'
 t.click('#closeKey')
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
 t.click('#perShot');t.click('#openWriter');t.click('#ai');t.wait_for_selector('#undo:enabled');assert 'moonlight' in t.input_value('#s0')
 t.click('#undo');assert t.input_value('#s1')==''
 t.click('#ai');t.wait_for_selector('#undo:enabled')
 t.click('#add');t.wait_for_selector('.job')
 t.click('[data-tab=create]');t.locator('.asset > button:last-child').first.click()
 t.fill('#s0','@image1');t.click('#add');assert 'Unknown' in t.inner_text('#note')
 t.fill('#s0','Camera follows @video1');t.click('[data-secs="60"]');t.locator('#shotTabs button').nth(1).click();t.fill('#s1','Continue')
 t.click('#add');t.wait_for_selector('.job:nth-child(2)');assert t.locator('.job').count()==2
 assert t.evaluate('document.body.scrollWidth<=innerWidth')
 t.click('#run')
 t.wait_for_selector('.job:first-child .shotState.live')
 t.click('#pause')
 t.wait_for_selector('#pause',state='hidden');print(t.inner_text('#msg'))
 t.wait_for_selector('.job:first-child .shotList .queueThumb img')
 assert t.locator('.job:first-child .shotList .queueThumb').count()==1
 assert t.locator('.job:first-child .shotState').count()==1
 assert t.locator('#output video, #preview video').count()==0
 t.click('#run')
 t.wait_for_selector('#msg:text-matches("Stopped|Batch complete")',state="attached",timeout=180000)
 print(t.inner_text('#msg'))
 calls=t.evaluate('window.calls')
 assert [c['n'] for c in calls]==[0,1,0,1,1,1]
 assert '<Subject 1>' in calls[0]['text'] and '<Video 1>' in calls[0]['text']
 assert [c['photo'] for c in calls]==[True,True,False,False,False,False]
 assert t.locator('#output > div').count()==2
 assert t.evaluate('saves.length')==2
 assert t.locator('.shotList .queueThumb').count()==6
 assert t.locator('#output video').count()==2
 assert t.locator('#output .movieLabel').all_inner_texts()==['Full video · 1:00 · 4 shots','Full video · 0:30 · 2 shots']
 assert all(abs(a-b)<.05 for a,b in zip(t.locator('#output video').evaluate_all('vs=>vs.map(v=>v.duration)'),[60,30]))
 # Check the automatic refresh before navigation can trigger a new lookup.
 # Coalesced requests need only reflect the last successful render.
 assert t.evaluate('completedRenders')==6
 t.wait_for_selector('#sparkBalance:has-text("940")',state='attached',timeout=15000)
 assert t.evaluate('balanceReads.includes(6)')
 t.click('[data-tab=settings]')
 assert t.inner_text('#sparkBalance')=='940'
 assert t.inner_text('#premiumSpark')=='4.5'
 assert t.inner_text('#accountName')=='Nova'
 print('PASS · Android automatic Spark refresh after six renders',t.evaluate('balanceReads'))
 t.reload();t.click('[data-tab=history]');t.wait_for_selector('.record:nth-child(2)')
 t.locator('.record .primary').first.click()
 t.wait_for_selector('#create')
 assert t.input_value('#s0')=='Camera follows @video1'
 assert t.input_value('#length')=='60'
 assert t.locator('.asset video').count()==1
 assert t.locator('.job').count()==2
 print('PASS')
