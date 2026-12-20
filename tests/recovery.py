from playwright.sync_api import sync_playwright
import os,time
with sync_playwright() as p:
 b=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
 def openapp():
  t=b.new_page(viewport={'width':385,'height':820})
  t.on('pageerror',lambda e:print('error',e))
  t.goto('http://127.0.0.1:8080/')
  t.click('[data-tab=queueTab]');t.wait_for_selector('#run:enabled,#pause:visible',timeout=8000);t.click('[data-tab=create]')
  return t
 t=openapp()
 print(t.inner_text('#summary'))
 t.set_input_files('#refs',os.environ['TEST_DIR']+'/face.png')
 t.fill('#s0','@image1 waves')
 t.click('#add');t.wait_for_selector('.job',timeout=4000)
 t.click('[data-tab=create]');t.click('[data-tab=models]');t.click('#models [data-medium=image]')
 print(t.inner_text('#total'))
 t.fill('#find','z_image_turbo_bf16');t.locator('.modelEntry').first.click()
 t.fill('#s0','mountain')
 t.click('#add');t.wait_for_selector('.job:nth-child(2)',timeout=4000)
 t.reload();t.click('[data-tab=queueTab]');t.wait_for_selector('.job:nth-child(2)')
 t.click('#account');t.fill('#key','dummy-never-stored');t.click('#closeKey')
 t.click('#run');t.wait_for_selector('#pause')
 print('Closing');t.close()
 time.sleep(8)
 t=openapp()
 print(t.inner_text('#msg'),t.inner_text('#summary'))
 t.wait_for_function("document.querySelector('#msg').textContent.match(/Stopped|Batch complete/)",timeout=60000)
 print(t.inner_text('#msg'))
 assert t.locator('#output a').count()==2
 assert 'dummy-never-stored' not in open(os.environ['DATA_DIR']+'/queue.json').read()
 print('PASS')
