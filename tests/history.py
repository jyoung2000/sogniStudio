"""Exercise account switching, automatic history sync and paging with the bundled SDK."""
import os
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
 t=browser.new_page(viewport={'width':390,'height':844})
 t.set_default_timeout(9000)
 errors=[]
 t.on('pageerror',lambda e:errors.append(str(e)))
 t.on('dialog',lambda d:d.accept())
 t.route('https://**',lambda r:r.abort())
 t.add_init_script("""window.requests=[];window.Takechain={rest(id,url,method,k,m,b){
 const u=new URL(url),path=u.pathname
 if(!k||method!=='GET')throw Error('Invalid account lookup')
 requests.push(path+u.search)
 const model={id:'z_image_turbo_bf16',name:'Z Image Turbo'}
 const video={id:'minimax-h3-fastvideo-omni-int8_r2v_turbo',name:'H3 video'}
 const workflow={workflowId:'wf1',title:'Moonrise',status:'completed',input:{title:'Moonrise',steps:[{toolName:'generate_video',arguments:{prompt:'A quiet moonrise',model:'wan22'}}]}}
 const old={workflowId:'wf2',title:'Earlier work',status:'completed'}
 const earlier=u.searchParams.get('offset')==='40'
 const data={'/v1/account/me':{walletAddress:'0x'+(k==='other'?'2':'1').repeat(40),username:'Demo'},
 '/v1/jobs/list':{jobs:k==='fake'?[
   {id:'job1',status:'jobCompleted',endTime:Date.now(),parentRequest:{id:'proj1',model}},
   {id:'job2',status:'jobCompleted',endTime:Date.now()-1000,parentRequest:{id:'proj2',model:video}}
 ]:[]},
 '/v1/creative-agent/workflows':k==='fake'?(earlier?{workflows:[old],next:null}:{workflows:[workflow],next:40}):{workflows:[],next:null},
 '/v1/creative-agent/workflows/wf1':{workflow},
 '/v2/projects/proj1':{project:{id:'proj1',model,status:'completed',finished:true,positivePrompt:'An alpine lake',width:768,height:1024,completedWorkerJobs:[{id:'result',seedUsed:123,status:'jobCompleted'}]}},
 '/v2/projects/proj2':{project:{id:'proj2',model:video,status:'completed',finished:true,completedWorkerJobs:[{id:'movie',status:'jobCompleted'}]}},
 '/v1/media/downloadUrl':{downloadUrl:'https://media.invalid/movie.mp4'}}
 const failure=window.failLater&&earlier
 setTimeout(()=>tcResponse(id,failure?503:data[path]?200:404,btoa(JSON.stringify({status:'success',data:data[path]}))),window.delayed?500:20)
 }}""")
 t.goto('http://127.0.0.1:8080/')
 def history(key):
  t.click('#account');t.fill('#key',key);t.click('#closeKey')
  if not t.is_visible('#history'):t.click('[data-tab=history]')
  t.wait_for_selector('#sync:enabled')
 t.click('[data-tab=history]')
 assert t.evaluate('requests.length')==0
 history('fake')
 print(t.inner_text('#historyState'))
 assert t.evaluate("requests.some(x=>x.includes('offset=40'))")
 assert t.locator('.record').count()==4 and 'Earlier work' in t.text_content('#historyList')
 t.select_option('#scope','remote')
 t.click('[data-media=video]')
 assert t.locator('.record').count()==2 and 'proj2' in t.text_content('#historyList')
 t.fill('#query','proj2')
 for _ in range(80):
  if t.evaluate("requests.some(x=>x.startsWith('/v1/media/downloadUrl'))"):break
  t.wait_for_timeout(50)
 assert not t.get_by_role('button',name='View',exact=True).count()
 assert t.evaluate("requests.some(x=>x.startsWith('/v1/media/downloadUrl'))")
 t.fill('#query','')
 t.click('[data-media=image]')
 assert t.locator('.record').count()==1 and 'proj1' in t.text_content('#historyList')
 t.locator('.record .primary').first.click();t.wait_for_selector('#create')
 assert t.input_value('#s0')=='An alpine lake' and t.input_value('#width')=='768' and t.input_value('#pick')=='z_image_turbo_bf16'
 t.click('[data-tab=history]');t.click('[data-media=all]');t.fill('#query','Moonrise')
 t.locator('.record .primary').first.click();t.wait_for_selector('#cloud')
 assert t.input_value('#brief')=='A quiet moonrise' and t.input_value('#cloudModel')=='wan22'
 assert t.locator('.job').count()==0
 t.reload()
 history('same-wallet-empty-recent-list')
 assert t.locator('.record').count()==2 and 'Saved record' in t.text_content('#historyList')
 history('other')
 assert t.locator('.record').count()==0 and 'proj1' not in t.text_content('#historyList')
 t.evaluate("window.failLater=true")
 history('fake')
 assert t.locator('.record').count()==3 and 'incomplete' in t.inner_text('#historyState')
 t.evaluate("window.delayed=true;window.failLater=false")
 t.click('#sync')
 t.click('#account');t.fill('#key','other');t.evaluate("window.delayed=false");t.click('#closeKey')
 t.wait_for_selector('#sync:enabled');t.wait_for_timeout(650)
 assert t.locator('.record').count()==0 and 'proj1' not in t.text_content('#historyList')
 assert not errors,errors
 print('PASS · automatic history, workflow pagination, media lookup, saved records, account change and stale responses')
 browser.close()
