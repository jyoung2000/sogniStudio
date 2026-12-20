"""Test the production SDK against synthetic, non-Takechain history and signed media."""
import base64
import json
import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
import struct
import zlib
from pathlib import Path
from playwright.sync_api import expect, sync_playwright


def chunk(kind, data):
    return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind+data))


photo = (Path(os.environ['TEST_DIR'])/'face.png').read_bytes()
result = photo[:-12] + chunk(b'tEXt', b'Sogni\x00' + json.dumps(dict(
    positivePrompt='Lake under starlight with @Rowan', negativePrompt='noisy', modelId='qwen_image_edit_2511_fp8',
    width=1344, height=768, steps=20, guidance=4, seed=83)).encode()) + photo[-12:]
BRIDGE = """
window.requests=[]
window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":false,"items":[]}',rest(id,url,method,key){
 const u=new URL(url), q=u.searchParams, path=u.pathname
 requests.push(url)
 const model={id:'qwen_image_edit_2511_fp8',name:'Qwen Image Edit 2511'}
 const project={id:'web',model,completedWorkerJobs:[{id:'out',status:'jobCompleted',seedUsed:0}],hasContextImage1:true}
 const jobs=[{id:'out',status:'jobCompleted',parentRequest:{id:'web',model,appSource:'sogni-web'}},
  {id:'job2',status:'jobCompleted',parentRequest:{id:'other',model:{id:'z_image_turbo_bf16'},parameters:{prompt:'Typing on a typewriter',width:880,height:1120,steps:12,seed:43}}}]
 const answer={'/v1/account/me':{walletAddress:'0x'+'1'.repeat(40)},
  '/v1/jobs/list':{jobs},'/v2/projects/web':{project},'/v1/creative-agent/workflows':{workflows:[]},
  '/v1/image/downloadUrl':{downloadUrl:'https://storage.example.org/'+q.get('type')+'.png'}}[path]
 setTimeout(()=>tcResponse(id,answer?200:404,btoa(JSON.stringify({status:answer?'success':'error',data:answer}))),10)
}}
"""
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory='web')) as web, sync_playwright() as runner:
    Thread(target=web.serve_forever,daemon=True).start()
    browser = runner.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    page = browser.new_page(viewport={'width':360,'height':800})
    page.set_default_timeout(6500)
    errors = []
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('dialog',lambda d:d.accept())
    page.add_init_script(BRIDGE + """
    const base=window.fetch.bind(window)
    window.storage=[]
    window.fetch=async(url,init)=>{
      if(!url.startsWith('https://storage.example.org/'))return base(url,init)
      if(init.headers||init.credentials!=='omit'||init.redirect!=='error'||init.referrerPolicy!=='no-referrer')
       throw Error('Unexpected credentials or redirect')
      storage.push(url)
      const data=url.endsWith('complete.png')?'%s':'%s'
      return new Response(Uint8Array.from(atob(data),x=>x.charCodeAt(0)),{headers:{'Content-Type':'image/png'}})
    }
    """%(base64.b64encode(result).decode(),base64.b64encode(photo).decode()))
    page.route('https://**',lambda r:r.abort())
    page.goto('http://127.0.0.1:%s/'%web.server_port)
    loc,click = page.locator,page.click
    expect(loc('#add')).to_be_enabled()
    click('#account')
    page.fill('#key','offline-demo')
    click('#closeKey')
    click('[data-tab=history]')
    expect(loc('.record')).to_have_count(2)
    page.fill('#query','sogni-web')
    click('.record .primary')
    expect(loc('#s0')).to_have_value('Lake under starlight with @Rowan')
    expect(loc('#pick')).to_have_value('qwen_image_edit_2511_fp8')
    options=json.loads(loc('#options').input_value())
    assert options['contextImages']==['@image1'] and options['negativePrompt']=='noisy'
    assert options['width']==1344 and options['steps']==20 and options['seed']==0, options
    expect(loc('.asset .tag')).to_have_text('@image1')
    assert page.evaluate("requests.some(x=>x.includes('type=contextImage1'))")
    expect(loc('.job')).to_have_count(0)
    click('#add')
    expect(loc('.job')).to_have_count(1)
    assert page.evaluate("""async()=>await new Promise(resolve=>{
     const r=indexedDB.open('Takechain03')
     r.onsuccess=()=>{const req=r.result.transaction('batch').objectStore('batch').get('queue')
      req.onsuccess=()=>resolve(req.result[0].refs[0].file.size)}
    })""")==len(photo)
    click('[data-tab=history]')
    page.fill('#query','other')
    click('.record .primary')
    expect(loc('#s0')).to_have_value('Typing on a typewriter')
    expect(loc('#width')).to_have_value('880')
    expect(loc('.asset')).to_have_count(0)
    click('[data-tab=history]')
    page.set_input_files('#importResult',dict(name='saved.png',mimeType='image/png',buffer=result))
    expect(loc('#s0')).to_have_value('Lake under starlight with @Rowan')
    assert json.loads(loc('#options').input_value())['seed']==83
    expect(loc('.asset')).to_have_count(0)
    expect(loc('.job')).to_have_count(1)
    assert not errors,errors
    browser.close()
    web.shutdown()
    print('PASS · Sogni SDK history, external prompt metadata, signed input download, stale project fallback and local file import')
