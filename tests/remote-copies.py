"""Account-scoped recovery after Sogni signed input links have expired."""
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'

# Both accounts report the same IDs on purpose. Only the first has ever
# obtained the input file. Never treat the output itself as a reference.
BRIDGE = r"""
window.problems=[]
window.reads=[]
function reply(url,method,key){
 const u=new URL(url),path=u.pathname.replace(/^\/sogni/,'')
 if(method!=='GET'||!['demo','other'].includes(key))problems.push(method+' '+path)
 const walletAddress='0x'+(key==='demo'?'1':'2').repeat(40)
 const model={id:'qwen_image_edit_2511_fp8',name:'Qwen Image Edit',mediaType:'image'}
 const project={id:'external',model,positivePrompt:'Keep the original coat',width:1024,height:1024,
  steps:20,hasContextImage1:true,completedWorkerJobs:[{id:sessionStorage.alternate?'second':'selected',status:'jobCompleted'}]}
 const jobs=[{id:sessionStorage.alternate?'second':'selected',status:'jobCompleted',parentRequest:{id:'external',model,appSource:'web'}}]
 const data={
  '/v1/account/me':{walletAddress},'/v2/account/me':{walletAddress},
  '/v1/jobs/list':{jobs},'/v2/projects/external':{project},'/v1/creative-agent/workflows':{workflows:[]},
  '/v1/image/downloadUrl':{downloadUrl:'https://storage.test/'+u.searchParams.get('type')+'.png?signature=fixture'}
 }[path]
 if(!data)problems.push('unexpected API '+path)
 return [data?200:404,{status:data?'success':'error',data}]
}
const network=window.fetch.bind(window)
window.fetch=async(url,init)=>{
 const u=new URL(url,location.href),headers=new Headers(init?.headers)
 if(u.origin==='https://storage.test'){
  if(headers.get('api-key')||headers.get('Authorization')||init.credentials!=='omit'||init.redirect!=='error')
   problems.push('unsafe file request')
  if(u.pathname!=='/contextImage1.png')problems.push('unexpected file '+u.pathname)
  reads.push(u.pathname)
  if(sessionStorage.expired)return new Response(null,{status:403})
  const canvas=document.createElement('canvas')
  canvas.width=32;canvas.height=32
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#3417aa';ctx.fillRect(0,0,32,32)
  return new Response(await new Promise(ok=>canvas.toBlob(ok)))
 }
 if(u.origin===location.origin){
  if(u.pathname.startsWith('/archive-inputs/'))return Response.json({items:[]})
  if(u.pathname.startsWith('/archive-result/'))return new Response(null,{status:404})
  if(u.pathname==='/archive/status')return Response.json({enabled:false,items:[]})
  if(u.pathname==='/status')return Response.json({running:false,jobs:[],message:'Ready'})
  if(u.pathname.startsWith('/sogni/')){
   if(headers.get('x-takechain')!=='1')problems.push('missing transport header')
   const [status,body]=reply(u,init.method,headers.get('api-key'))
   return Response.json(body,{status})
  }
 }
 return network(url,init)
}
"""
ANDROID = """
window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":false,"items":[]}',rest(id,url,method,key){
 const [status,body]=reply(url,method,key)
 setTimeout(()=>tcResponse(id,status,btoa(JSON.stringify(body))),5)
}}
"""
CACHE = """async () => new Promise((resolve,reject)=>{
 const open=indexedDB.open('TakechainReferenceCopies')
 open.onupgradeneeded=()=>open.transaction.abort()
 open.onerror=()=>reject(open.error)
 open.onsuccess=()=>{
  const db=open.result,tx=db.transaction(['files','sizes'])
  const sizes=tx.objectStore('sizes').getAll(),files=tx.objectStore('files').getAll()
  tx.oncomplete=()=>{db.close();resolve({sizes:sizes.result,files:files.result.map(f=>f.size)})}
  tx.onabort=()=>reject(tx.error)
 }
})"""


def exercise(page, bundle, mobile):
    errors = []

    def serve(route):
        url = urlsplit(route.request.url)
        if url.netloc == 'storage.test' and url.path == '/complete.png' and route.request.resource_type == 'image':
            assert not {'api-key','authorization'} & route.request.headers.keys()
            return route.fulfill(status=404)
        asset = WEB / (url.path.lstrip('/') or 'index.html')
        if url.netloc == 'studio.test' and route.request.method == 'GET':
            if url.path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('dialog', lambda dialog: dialog.accept())
    page.add_init_script(BRIDGE + (ANDROID if mobile else ''))
    page.set_default_timeout(7000)
    page.goto('https://studio.test/')
    click, loc = page.click, page.locator

    def reuse(account, available):
        expect(loc('#add')).to_be_enabled()
        click('#account')
        page.fill('#key', account)
        click('#closeKey')
        click('[data-tab=history]')
        expect(loc('#historyList .record')).to_have_count(1)
        click('#historyList .record button.primary')
        expect(loc('#s0')).to_have_value('Keep the original coat')
        expect(loc('#queue .job')).to_have_count(0)
        expect(loc('.asset')).to_have_count(1 if available else 0)
        expect(loc('#missingInputs input')).to_have_count(0 if available else 1)
        assert json.loads(page.input_value('#options'))['contextImages'] == ['@image1']
        if available:
            expect(loc('.asset .tag')).to_have_text('@image1')
            pixel = loc('.asset img').evaluate("""async img=>{
             await img.decode()
             const ctx=document.createElement('canvas').getContext('2d')
             ctx.drawImage(img,0,0)
             return [...ctx.getImageData(0,0,1,1).data]
            }""")
            assert pixel == [52, 23, 170, 255]
        assert not errors and not page.evaluate('problems'), (errors, page.evaluate('problems'))

    reuse('demo', True)
    cache = page.evaluate(CACHE)
    assert len(cache['files']) == len(cache['sizes']) == 1
    assert cache['files'][0] == cache['sizes'][0]['size'] > 0
    assert not any(secret in json.dumps(cache) for secret in ['?signature', 'storage.test', 'original coat', 'demo'])
    assert page.evaluate('reads') == ['/contextImage1.png']
    # A second render with the identical photo needs a new binding only.
    page.evaluate("sessionStorage.alternate='yes'")
    page.reload()
    reuse('demo', True)
    cache = page.evaluate(CACHE)
    assert len(cache['files']) == 1 and len(cache['sizes']) == 2, cache
    page.evaluate("delete sessionStorage.alternate;sessionStorage.expired='yes'")
    page.reload()
    reuse('demo', True)
    assert not page.evaluate('reads'), 'A previously recovered copy should work without a storage request'

    page.reload()
    reuse('other', False)
    assert page.evaluate('reads'), 'The other wallet must request its own copy'
    assert page.evaluate(CACHE) == cache
    page.reload()
    reuse('demo', True)
    click('#account')
    click('#sessionInfo > summary')
    click('#clearCopies')
    page.wait_for_function('async()=>!(await (' + CACHE + ')()).files.length')
    assert page.evaluate(CACHE) == {'files': [], 'sizes': []}
    page.reload()
    reuse('demo', False)
    assert page.evaluate('reads')


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:isomorphic-ws=./socket.js', '--outfile=' + str(bundle)], cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 390 if mobile else 1200, 'height': 850},
                                has_touch=mobile, service_workers='block')
        exercise(page, bundle, mobile)
        page.close()
    browser.close()
print('PASS · Android and Docker signed photo expiry, cache isolation across wallets and manual clearing')
