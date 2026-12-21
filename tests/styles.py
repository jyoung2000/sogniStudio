"""Exercise the actual Create panel, queue and renderer without calling Sogni."""
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import json
import os
from pathlib import Path
import subprocess
import threading
from playwright.sync_api import sync_playwright

class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args): pass

server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory='web'))
threading.Thread(target=server.serve_forever, daemon=True).start()
with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page(viewport={'width':392, 'height':860})
    page.set_default_timeout(8000)
    errors = []
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.accept())
    page.route('https://**', lambda route: route.abort())
    page.add_init_script('window.Takechain={}')
    page.goto('http://127.0.0.1:%d/' % server.server_port)
    page.wait_for_selector('#add:enabled')
    click = page.click
    def add(n):
        click('#add')
        page.wait_for_selector('.job:nth-child(%d)' % n)
    def saved(done=False):
        return page.evaluate("""done=>new Promise((ok,no)=>{
          const request=indexedDB.open('Takechain03')
          request.onsuccess=()=>{
            const db=request.result
            const tx=db.transaction('batch','readwrite'),store=tx.objectStore('batch')
            const read=store.get('queue')
            read.onsuccess=()=>{
              if(done){
                read.result[0].state='Done'
                read.result[0].completed=read.result[0].shots.length
                store.put(read.result,'queue')
              }
            }
            tx.oncomplete=()=>{db.close();ok(JSON.parse(JSON.stringify(read.result)))}
            tx.onabort=()=>no(tx.error)
          }
        })""",done)

    # Blank continuation shots inherit the look without gaining extra prompt text.
    page.set_input_files('#refs', Path(os.environ['TEST_DIR'])/'face.png')
    page.wait_for_selector('.asset')
    click('#perShot')
    page.fill('#s0', 'The ship approaches the harbor')
    click('#styleTab')
    assert page.get_attribute('#styleTab','aria-expanded')=='true'
    click('[data-look=film]')
    click('#strengths button:last-child')
    page.fill('#visualNotes','Copper reflections')
    assert 'Copper reflections' in page.inner_text('#stylePreview')
    if os.environ.get('PREVIEW'):
        page.screenshot(path=os.environ['PREVIEW']+'/styles.png')
    for width in (320,392,768):
        page.set_viewport_size({'width':width,'height':860})
        assert page.evaluate('document.body.scrollWidth<=innerWidth')
    click('#applyStyle')
    assert 'Cinematic' in page.inner_text('#styleSummary')
    assert page.input_value('#s0')=='The ship approaches the harbor'
    add(1)
    first=saved(True)[0]
    assert first['visualStyle']['strength']=='Bold' and first['shots'][1]==''
    page.reload()
    page.wait_for_selector('#add:enabled')
    click('[data-tab=history]')
    # Saving a past result copies the original text and style without requeuing.
    click('#historyList .savedHistory button:first-child')
    page.select_option('#savedScope','all')
    assert page.input_value('#savedShot0')==first['shots'][0]
    page.fill('#savedName','The crossing')
    page.check('#savedWithStyle')
    click('#saveEntry')
    page.wait_for_selector('#savedDialog',state='hidden')
    click('#historyList .savedHistory button:last-child')
    assert page.input_value('#savedNotes')=='Copper reflections'
    page.fill('#savedName','Shimmer')
    click('#saveEntry')
    page.wait_for_selector('#savedDialog',state='hidden')
    assert saved()==[first]
    page.locator('#historyList .record button.primary').first.click()
    page.wait_for_selector('#styleSummary')
    assert page.input_value('#s0')==first['shots'][0]
    assert page.input_value('#visualNotes')=='Copper reflections'
    add(2)
    click('[data-tab=create]')
    click('#choices [data-medium=image]')
    click('#editStyle')
    click('#resetStyle')
    page.fill('#visualNotes','Silver paper cutouts')
    click('#applyStyle')
    page.fill('#s0','A fox')
    add(3)
    click('[data-tab=create]')
    click('#clearStyle')
    assert page.is_hidden('#styleSummary')
    add(4)
    click('[data-tab=create]')
    click('#choices [data-medium=video]')
    page.select_option('#workflow','Text to video')
    # Exercise a single-render model alongside the new H3 text timeline.
    click('#browseModel')
    page.fill('#find','ltx23-22b-fp8_t2v_dev')
    page.locator('.modelEntry').first.click()
    click('#styleTab')
    click('[data-look=watercolor]')
    click('#applyStyle')
    add(5)
    click('[data-tab=create]')
    page.select_option('#workflow','tool:generate_image')
    page.fill('#brief','A snowy ridge')
    add(6)
    jobs=saved()
    assert jobs[0]['visualStyle']==jobs[1]['visualStyle']
    assert jobs[2]['visualStyle']['name']=='Custom'
    assert not jobs[3].get('visualStyle')
    assert jobs[4]['mode']=='single' and jobs[4]['media']=='video'
    assert jobs[5]['params']['input']['steps'][0]['arguments']['prompt']=='A snowy ridge'
    click('[data-tab=create]')
    click('#myPrompts')
    click('#savedResults [data-action=use]')
    page.wait_for_selector('#s0')
    assert page.input_value('#s0')==first['shots'][0]
    assert page.input_value('#visualNotes')=='Copper reflections'
    click('#styleTab')
    click('#myStyles')
    click('#savedResults [data-action=edit]')
    page.fill('#savedNotes','An entirely new finish')
    click('#saveEntry')
    click('#savedResults [data-action=use]')
    assert page.input_value('#visualNotes')=='An entirely new finish'
    assert saved()==jobs
    assert not errors,errors
    browser.close()
server.shutdown()

# Pass snapshots across the same JSON boundary used by Docker, then inspect
# the model inputs after visual direction is applied, including retries.
subprocess.run(['node','--input-type=module','-e',"""
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {render} from './engine.mjs'
const jobs=JSON.parse(fs.readFileSync(0,'utf-8'))
let text,workflow
const client={
  projects:{create:async p=>{
    text=p.positivePrompt
    return {waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob(['test'])}]}
  }},
  workflows:{
    start:async p=>{workflow=p.input;return {workflowId:'offline'}},
    get:async()=>({status:'completed',artifacts:[]})
  }
}
const once=(value,needle)=>assert.equal(value.split(needle).length,2)
for(const [n,job] of jobs.entries()){
  for(let i=0;i<job.shots.length;i++){
    const before=JSON.stringify(job)
    await render({...job},i,client,async()=>new Blob(['frame']),async()=>{})
    assert.equal(JSON.stringify(job),before)
    if(n<2)once(text,'Copper reflections')
    if(n===2)once(text,'Silver paper cutouts')
    if(n===3)assert.equal(text,'A fox')
    if(n===4)once(text,'watercolor paper')
    if(n===5)once(workflow.steps[0].arguments.prompt,'watercolor paper')
  }
}
const edited={...jobs[2],singlePrompt:'Qwen character reference'}
await render(edited,0,client,null,async()=>{})
once(text,'Qwen character reference')
once(text,'Silver paper cutouts')
"""],input=json.dumps(jobs),text=True,check=True)
print('PASS · style presets, custom direction, strength, history, per-shot, single and workflow prompts')
