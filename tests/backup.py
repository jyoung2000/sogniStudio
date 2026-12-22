"""Test backup controls, authenticated transport and local-only browsing on both UIs."""
from playwright.sync_api import sync_playwright, expect
import os, json, subprocess
from urllib.parse import urlsplit

def generate(*args):
 return subprocess.check_output([os.getenv('FFMPEG','ffmpeg'),'-loglevel','error','-f','lavfi','-i','testsrc2=s=320x180:r=12:d=3','-threads','1',*args,'pipe:1'])

image=generate('-frames:v','1','-c:v','png','-f','image2pipe')
movie=generate('-c:v','libvpx','-f','webm')

with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
 for mobile in [False,True]:
  t=browser.new_page(viewport=dict(width=390,height=844))
  t.set_default_timeout(6500)
  errors=[]
  t.on('pageerror',lambda e:errors.append(str(e)))
  t.route('https://**',lambda r:r.abort())
  # Isolate the archive from Studio exports created by earlier queue tests.
  t.route('**/status',lambda r:r.fulfill(json=dict(running=False,jobs=[],message='Ready')))
  def saved(route):
   req=route.request
   path=urlsplit(req.url).path
   assert req.method=='GET' and not {'api-key','authorization'} & req.headers.keys()
   if path==('/archive-gallery/'+'a'*32 if mobile else '/gallery/Takechain-a.png'):
    return route.fulfill(body=image,content_type='image/png')
   if path==('/archive-gallery/'+'b'*32 if mobile else '/gallery/Takechain-b.webm'):
    return route.fulfill(body=movie,content_type='video/webm')
   errors.append(path)
   route.abort()
  t.route('**/gallery/*',saved)
  t.route('**/archive-gallery/*',saved)
  t.add_init_script("""
   const mobile=IS_ANDROID
   const network=window.fetch.bind(window)
   const fake='backup-test-only'
   window.calls=[]
   const reply=(path,key)=>{
    if(key!==fake)throw Error('Unexpected key')
    const data={
     '/v2/account/me':{username:'Indigo'},
     '/v4/account/balance':{spark:{net:'555',premiumCredit:'0'}},
     '/v1/subscriptions/status':{subscription:{active:true,status:'active',tier:'unlimited'}}
    }[path]
    return JSON.stringify({status:'success',data})
   }
   function action(verb){
    calls.push(verb)
    const store=sessionStorage
    if(verb==='disable')store.removeItem('auto')
    if(verb==='enable')store.auto='on'
    if(verb==='resume')store.removeItem('restarted')
    if(verb==='sync'||verb==='enable')store.imported='yes'
    const result={enabled:!!store.auto,running:false,needsResume:!!(store.auto&&store.restarted),
     referenceCount:store.imported?3:0,added:store.imported?2:0,skipped:42,failed:0,saved:store.imported?2:0,lastSync:store.imported?Date.now():0}
    if(store.imported){
     const image={media:'image',file:'Takechain-a.png',name:'Takechain-a.png',token:'a'.repeat(32),mime:'image/png',time:1}
     const movie={media:'video',file:'Takechain-b.webm',name:'Takechain-b.webm',token:'b'.repeat(32),mime:'video/webm',time:2}
     if(mobile&&verb==='list'){result.items=[image];result.next=1}
     if(mobile&&verb==='list:1'){result.items=[movie];result.next=null}
     if(!mobile)result.items=[image,movie,image,{media:'video',file:'../secret.mp4'}]
     if(verb==='open:'+'b'.repeat(32))result.opened=true
    }
    return JSON.stringify(result)
   }
   if(mobile){
    window.Takechain={
     loadApiKey(){return sessionStorage.hasKey?fake:''},
     saveApiKey(key){if(key!==fake)throw Error();sessionStorage.hasKey='yes';return true},
     forgetApiKey(){sessionStorage.removeItem('hasKey');action('disable');return true},
     archive:action,
     rest(id,url,method,key){const data=reply(new URL(url).pathname,key);setTimeout(()=>tcResponse(id,200,btoa(data)),5)}
    }
   }else window.fetch=async(url,init)=>{
    if(String(url).startsWith('/sogni/'))return new Response(reply(url.slice(6),init.headers['api-key']))
    if(String(url).startsWith('/archive/')){
     const verb=url.split('/').pop()
     if(init.headers['x-takechain']!=='1')throw Error('Missing app header')
     if(init.method!==(verb==='status'?'GET':'POST'))throw Error('Wrong method')
     if(init.headers['api-key']!==(['enable','resume','sync'].includes(verb)?fake:undefined))throw Error('Credential routing error')
     return new Response(action(verb))
    }
    return network(url,init)
   }
  """.replace('IS_ANDROID',json.dumps(mobile)))
  t.goto(os.getenv('BACKUP_URL','http://127.0.0.1:8080/'))
  t.wait_for_selector('#add:enabled')
  t.click('[data-tab=history]')
  t.click('#historyBackup')
  assert t.is_disabled('#backupNow') and t.is_disabled('#backupToggle')
  t.fill('#key','backup-test-only');t.click('#saveKey')
  t.wait_for_selector('#backupToggle:enabled')
  assert t.evaluate("calls.every(x=>x==='status')"),t.evaluate('calls')
  t.click('#backupNow')
  t.wait_for_selector('#backupTotal:has-text("2")')
  assert t.get_attribute('#backupToggle','aria-checked')=='false'
  t.click('#backupToggle')
  t.wait_for_selector('#backupToggle[aria-checked=true]')
  assert t.inner_text('#backupSkipped')=='42'
  t.locator('#backupPanel').scroll_into_view_if_needed()
  if os.getenv('PREVIEW'):t.screenshot(path=os.environ['PREVIEW']+'/backup-'+str(mobile)+'.png')
  for width in [320,390,760]:
   t.set_viewport_size(dict(width=width,height=844))
   assert t.evaluate('document.body.scrollWidth<=innerWidth')
  t.set_viewport_size(dict(width=390,height=844))
  if not mobile:t.evaluate("sessionStorage.restarted='yes'")
  t.reload()
  t.wait_for_selector('#account.ready')
  t.click('[data-tab=settings]')
  t.wait_for_selector('#backupToggle[aria-checked=true]')
  if not mobile:assert t.evaluate("calls.filter(x=>x==='resume').length")==1
  t.click('#viewBackups')
  img=t.locator('.savedPreview img')
  expect(img).to_have_js_property('naturalWidth',320)
  if mobile:t.click('#moreFiles')
  expect(t.locator('.backupFile')).to_have_count(2)
  player=t.locator('.savedPreview video')
  player.scroll_into_view_if_needed()
  expect(player).to_have_js_property('videoWidth',320)
  assert player.evaluate('v=>v.controls&&v.playsInline&&v.paused')
  assert not t.evaluate("calls.some(x=>x.startsWith('open:'))")
  assert not t.locator('#backupFiles').get_by_role('button',name='View',exact=True).count()
  for width in [320,390,760]:
   t.set_viewport_size(dict(width=width,height=844))
   assert t.evaluate('document.body.scrollWidth<=innerWidth')
   assert img.bounding_box()['width']>200 and player.bounding_box()['width']>200
  t.set_viewport_size(dict(width=390,height=844))
  if os.getenv('PREVIEW'):t.screenshot(path=os.environ['PREVIEW']+'/gallery-'+str(mobile)+'.png')
  player.evaluate('async v=>{v.muted=true;v.loop=true;await v.play()}')
  t.click('[data-saved=video]')
  expect(img).to_have_count(0)
  expect(player).to_have_js_property('paused',False)
  if mobile:
   t.click('.backupFile button')
   assert t.evaluate("calls.includes('open:'+'b'.repeat(32))")
  else:assert t.locator('.backupFile a').get_attribute('download')=='Takechain-b.webm'
  t.click('[data-saved=image]')
  expect(player).to_have_count(0)
  expect(img).to_have_js_property('naturalWidth',320)
  t.click('[data-saved=all]')
  expect(player).to_have_js_property('videoWidth',320)
  t.click('#manageBackup')
  expect(t.locator('.savedPreview')).to_have_count(0)
  t.click('#backupToggle')
  t.wait_for_selector('#backupToggle[aria-checked=false]')
  t.click('#backupToggle')
  t.wait_for_selector('#backupToggle[aria-checked=true]')
  t.click('#clearKey')
  t.wait_for_selector('#saveStatus:has-text("removed")')
  t.wait_for_selector('#backupToggle[aria-checked=false]:disabled')
  assert t.evaluate("!sessionStorage.auto")
  assert t.inner_text('#backupTotal')=='2'
  assert t.inner_text('#backupReferences')=='3'
  assert 'backup-test-only' not in t.inner_text('body')
  assert not errors,errors
  print('PASS · opt in, manual transfer, re-open, inline image/video playback, filters and stop on forget', 'Android' if mobile else 'Docker')
  t.close()
 browser.close()
