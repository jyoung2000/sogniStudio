"""Exercise the real Queue, Gallery and History views with a simulated native bridge."""
from hashlib import sha256
import json
import os
from pathlib import Path
import runpy
import subprocess
import tempfile
from uuid import uuid4
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]
fixture=runpy.run_path(str(ROOT/'tests'/'pair-ui.py'))
OUTPUT='style-stock.webp'
REFERENCE='style-bikes.webp'


def jobs(device):
    def item(number,done):
        uid=str(uuid4())
        return {'uid':uid,'id':number,'model':'qwen_image_edit_2511_fp8','mode':'single',
                'params':{'contextImages':['@image1']},'media':'image','ext':'webp',
                'created':1700000000000,'completed':int(done),'state':'Done' if done else 'Waiting',
                'shots':[device+' '+('result' if done else 'queued')+' @image1'],
                'refs':[{'tag':'@image1','kind':'image','role':'Reference','name':REFERENCE,'mimeType':'image/webp'}]}
    return [item(1,True),item(2,False)]


def seed(data):
    (data/'gallery').mkdir(parents=True)
    queue=jobs('Docker')
    queue[0]['output']='Takechain-docker-test.webp'
    (data/'gallery'/queue[0]['output']).write_bytes((ROOT/'web'/OUTPUT).read_bytes())
    for job in queue:
        directory=data/job['uid']
        directory.mkdir()
        (directory/'asset0').write_bytes((ROOT/'web'/REFERENCE).read_bytes())
    (data/'queue.json').write_text(json.dumps(queue))


SEED_PHONE="""async ([queue,out,ref])=>{
 const input=await (await fetch(ref)).blob()
 const output=await (await fetch(out)).blob()
 for(const job of queue)job.refs[0].file=new File([input],ref,{type:'image/webp'})
 queue[0].output=output
 const db=await new Promise((ok,no)=>{
  const req=indexedDB.open('Takechain03',1)
  req.onsuccess=()=>ok(req.result)
  req.onerror=()=>no(req.error)
 })
 await new Promise((ok,no)=>{
  const tx=db.transaction('batch','readwrite')
  tx.oncomplete=ok
  tx.onabort=()=>no(tx.error)
  tx.objectStore('batch').put(queue,'queue')
 })
 db.close()
}"""


def check_image(image,file):
    expect(image).to_have_count(1,timeout=25000)
    image.scroll_into_view_if_needed()
    digest=image.evaluate("""async el=>{
      await el.decode()
      const bytes=await (await fetch(el.src)).arrayBuffer()
      const value=await crypto.subtle.digest('SHA-256',bytes)
      return Array.from(new Uint8Array(value),n=>n.toString(16).padStart(2,'0')).join('')
    }""")
    assert digest==sha256((ROOT/'web'/file).read_bytes()).hexdigest()


def exercise_handoff(phone):
    # The worker adoption test exercises server authorization independently.
    # Here the synthetic native bridge loses a successful request's response.
    # Only a follow-up receipt can safely remove the phone's waiting entry.
    phone.evaluate("""()=>{
      const bridge=Takechain.library.bind(Takechain)
      const hub=JSON.parse(localStorage.getItem('testPair')).hub
      window.runs=window.checks=0
      window.localExecution=false
      let requestId,uids
      Takechain.beginQueue=()=>true
      Takechain.armQueue=()=>{localExecution=true;return false}
      Takechain.endQueue=(_,result)=>{window.completed=result;document.body.dataset.ended="done"}
      Takechain.rest=(id,url)=>{
        const data={subscription:{active:true,tier:'unlimited_pro'},walletAddress:'0x'+'1'.repeat(40)}
        setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify({status:'success',data}))),5)
      }
      Takechain.library=(id,action,path,body)=>{
        const reply=(status,value)=>setTimeout(()=>window.tcLibraryResponse(id,status,btoa(JSON.stringify(value))),10)
        if(path==='/library/workspace-run'){
          runs++
          const item=JSON.parse(body)
          if(item.hub!==hub||item.uids.length!==1||item.apiKey!=='mock-key')throw Error('Wrong batch')
          requestId=item.requestId;uids=item.uids
          return reply(0,{error:'Reply lost'})
        }
        if(path==='/library/workspace-check'){
          checks++
          const item=JSON.parse(body)
          if(item.requestId!==requestId||item.uids[0]!==uids[0])throw Error('Wrong receipt')
          return reply(200,{hub,accepted:true,uids,pending:[]})
        }
        return bridge(id,action,path,body)
      }
    }""")
    phone.click('[data-tab=settings]')
    expect(phone.locator('#dockerRender')).to_be_checked()
    phone.fill('#key','mock-key')
    phone.click('[data-tab=queueTab]')
    phone.click('#run')
    expect(phone.locator("body")).to_have_attribute("data-ended","done",timeout=15000)
    assert phone.evaluate("runs===1&&checks===1&&!localExecution"),phone.evaluate("[runs,checks,localExecution,completed]")
    expect(phone.locator('#queue .job:not([data-device])')).to_have_count(1)
    print('PASS phone Run batch hands off one waiting job, recovers lost receipt without starting a local execution')


def exercise(browser,url):
    desktop=browser.new_page(viewport={'width':1280,'height':820})
    phone=browser.new_page(viewport={'width':390,'height':844})
    errors=[]
    invite='TC1:studio.example.com:bW9jaw=='
    phone.expose_function('checkPair',lambda host,token:host=='' and token==invite)
    phone.add_init_script(fixture['MOBILE'])

    def local(route):
        req=route.request
        if req.url.startswith(url) and (req.method=='GET' or req.url.startswith(url+'library/')):
            return route.continue_()
        errors.append('Unexpected network request')
        route.abort()

    for page in (desktop,phone):
        page.add_init_script(fixture['POLL'])
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        page.route('**/*',local)
        page.set_default_timeout(20000)
        page.goto(url)
        expect(page.locator('#add')).to_be_enabled(timeout=20000)
    phone.evaluate(SEED_PHONE,[jobs('Android'),OUTPUT,REFERENCE])
    phone.reload()
    expect(phone.locator('#add')).to_be_enabled(timeout=20000)
    for page in (desktop,phone):
        page.click('[data-tab=settings]')
        if page is phone:
            page.fill('#pairCode',invite)
            expect(page.locator('#manualLink')).to_be_hidden()
        page.click('#libraryToggle')
        expect(page.locator('#libraryBadge')).to_have_text('On',timeout=25000)
        page.click('[data-tab=queueTab]')
    for page,source in [(phone,'Docker'),(desktop,'Android')]:
        linked=page.locator('#queue .job[data-device="'+source+'"]')
        expect(linked).to_have_count(2,timeout=25000)
        waiting=linked.filter(has_text=source+' queued')
        expect(waiting.locator('progress')).to_have_count(1)
        expect(linked.locator('.cancelJob')).to_have_count(0)
        expect(linked.get_by_role('button',name='Remove',exact=True)).to_have_count(0)
        expect(page.locator('#queue .job')).to_have_count(4)
        page.click('[data-tab=gallery]')
        linked_tile=page.locator('#output [data-uid^="linked-"]')
        check_image(linked_tile.locator('img'),OUTPUT)
        expect(linked_tile).to_contain_text(source)
        expect(page.locator('#output > [data-uid]')).to_have_count(2)
        page.click('[data-tab=history]')
        page.select_option('#scope','linked')
        record=page.locator('#historyList .record')
        expect(record).to_have_count(1,timeout=20000)
        expect(record).to_contain_text(source+' result')
        check_image(record.locator('img'),OUTPUT)
        record.get_by_role('button',name='Reuse settings',exact=True).click()
        expect(page.locator('#s0')).to_have_value(source+' result @image1',timeout=15000)
        expect(page.locator('#pick')).to_have_value('qwen_image_edit_2511_fp8')
        check_image(page.locator('#assets .asset img'),REFERENCE)
        print('PASS '+source+' jobs, linked-only History, Gallery media, Queue progress and input reuse on the paired device')
    exercise_handoff(phone)
    phone.click('[data-tab=settings]')
    phone.click('#libraryToggle')
    expect(phone.locator('#libraryBadge')).to_have_text('Off')
    phone.click('[data-tab=queueTab]')
    expect(phone.locator('#queue .job')).to_have_count(1)
    expect(phone.locator('#queue .job[data-device]')).to_have_count(0)
    expect(phone.locator('#output > [data-uid]')).to_have_count(1)
    assert not errors,errors


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as folder:
        tmp=Path(folder)
        fixture['bundle'](tmp)
        seed(tmp/'data')
        server=subprocess.Popen(['node','-e',fixture['LAUNCH']],cwd=tmp,env={**os.environ,'DATA_DIR':str(tmp/'data')},
                                stdout=subprocess.PIPE,text=True)
        try:
            url='http://127.0.0.1:%d/'%int(server.stdout.readline())
            with sync_playwright() as runner:
                browser=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
                try:
                    exercise(browser,url)
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
