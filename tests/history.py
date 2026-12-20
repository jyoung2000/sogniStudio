import os
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
 t=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server']).new_page(viewport={'width':390,'height':844})
 t.set_default_timeout(9000)
 t.on('pageerror',lambda e:print('ERROR',e))
 t.on('console',lambda e:print(e.text[:90]))
 t.add_init_script("""window.Takechain={rest(id,url,method,k,m,b){
 const u=new URL(url),path=u.pathname;console.log(path)
 if(!k)throw Error('no API key')
 const model={id:'z_image_turbo_bf16',name:'Z Image Turbo'}
 const workflow={workflowId:'wf1',title:'Moonrise',status:'completed',input:{title:'Moonrise',steps:[{toolName:'generate_video',arguments:{prompt:'A quiet moonrise',model:'wan22'}}]}}
 const data={'/v1/account/me':{walletAddress:'0x1111111111111111111111111111111111111111',username:'Demo'},
 '/v1/jobs/list':{jobs:[{id:'job1',status:'jobCompleted',endTime:Date.now(),parentRequest:{id:'proj1',model}}]},
 '/v1/creative-agent/workflows':{workflows:[workflow]},
 '/v1/creative-agent/workflows/wf1':{workflow},
 '/v2/projects/proj1':{project:{id:'proj1',model,status:'completed',finished:true,positivePrompt:'An alpine lake',width:768,height:1024,completedWorkerJobs:[{id:'result',seedUsed:123,status:'jobCompleted'}]}}}
 setTimeout(()=>tcResponse(id,data[path]?200:404,btoa(JSON.stringify({status:'success',data:data[path]}))),15)
 }}""")
 t.goto('http://127.0.0.1:8080/')
 t.click('#account');t.fill('#key','fake');t.click('#closeKey')
 t.click('[data-tab=history]');t.click('#sync')
 t.wait_for_selector('#sync:enabled');print(t.inner_text('#historyState'))
 assert t.locator('.record').count()==2
 t.locator('.record .primary').first.click();t.wait_for_selector('#create')
 assert t.input_value('#s0')=='An alpine lake' and t.input_value('#width')=='768' and t.input_value('#pick')=='z_image_turbo_bf16'
 t.on('dialog',lambda d:d.accept())
 t.click('[data-tab=history]');t.fill('#query','Moonrise')
 t.locator('.record .primary').first.click();t.wait_for_selector('#cloud')
 assert t.input_value('#brief')=='A quiet moonrise' and t.input_value('#cloudModel')=='wan22'
 assert t.locator('.job').count()==0
 print('HISTORY PASS')
