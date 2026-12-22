"""Two independent browser profiles, real IndexedDB stores and the Docker sync hub.

The companion sync-server.cjs test exercises the separate TLS transport and
pairing credentials. This one faults individual operations in the client.
"""
import os
from pathlib import Path
import subprocess
import tempfile
import wave
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
HOST = """
const http=require('node:http'),fs=require('node:fs')
const hub=require('./sync-server.cjs').createSyncHub({dir:process.argv[1],port:0})
const server=http.createServer((req,res)=>{
  if(req.url.startsWith('/library/'))return hub.handle(req,res)
  if(req.url==='/'){
    res.setHeader('Content-Type','text/html')
    return res.end('<!doctype html><section id="personas"></section>')
  }
  if(!/^\\/[a-z0-9-]+\\.m?js$/.test(req.url)){res.statusCode=404;return res.end()}
  res.setHeader('Content-Type','text/javascript')
  res.end(fs.readFileSync('.'+req.url))
})
server.listen(0,'127.0.0.1',()=>console.log(server.address().port))
"""
SETUP = """async () => {
  window.saved=await import('/saved-store.js')
  window.people=await (await import('/personas.js')).initPersonas({
    onClose:()=>{},onUse:()=>{},flash:text=>window.notice=text
  })
  const {syncLibraries}=await import('/library-sync.js')
  window.post=async (path,data={})=>{
    const res=await fetch('/library/'+path,{method:'POST',headers:{
      'content-type':'application/json','x-takechain':'1'
    },body:JSON.stringify(data)})
    const json=await res.json()
    if(!res.ok)throw Object.assign(Error(json.error),{status:res.status})
    return json
  }
  window.sync=async fault=>{
    const {hub}=await post('config',{action:'status'})
    return syncLibraries(fault==='otherHub'?crypto.randomUUID():hub,async (path,data)=>{
      if(fault===path&&['chunk','read'].includes(path)&&data.index===1)throw new TypeError('offline')
      const reply=await post(path,data)
      if(fault==='commit'&&path==='commit')throw new TypeError('lost reply')
      return reply
    })
  }
  window.snapshot=async ()=>{
    await people.refresh()
    const person=people.list()[0]
    if(!person)return null
    const {name,id,handle,description,photos,sheet,voice,voiceSeconds}=person
    const files=await Promise.all([...photos,sheet,voice].map(async f=>[
      f.type,f.size,Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await f.arrayBuffer())))
    ]))
    return {id,name,handle,description,files,voiceSeconds}
  }
  window.prompts=()=>saved.listSaved('prompt')
  window.styles=()=>saved.listSaved('style')
  window.rename=async name=>saved.saveEntry({...((await prompts())[0]),name})
}"""


def open_profile(browser,url):
    page=browser.new_page()
    page.set_default_timeout(5000)
    page.on('dialog',lambda d:d.accept())
    page.goto(url)
    page.evaluate(SETUP)
    return page


def make_persona(page,folder):
    # Use the real photo, sheet and WAV preparation path, including a voice
    # sample large enough for multiple HTTP chunks.
    audio=folder/'clip.wav'
    with wave.open(str(audio),'wb') as w:
        w.setparams((1,2,32000,0,'NONE','NONE'))
        w.writeframes(bytes(7*64000))
    page.evaluate('people.open()')
    page.fill('#personaName','Nova')
    page.fill('#personaDescription','Umber jacket, cropped hair')
    for control,colors in [('personaPhotos',['teal','gold']),('personaSheet',['navy'])]:
        page.evaluate("""async ([id,colors])=>{
          const dt=new DataTransfer(),input=document.getElementById(id)
          for(const color of colors){
            const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d')
            ctx.fillStyle=color
            ctx.fillRect(0,0,canvas.width,canvas.height)
            const blob=await new Promise(ok=>canvas.toBlob(ok,color==='gold'?'image/jpeg':'image/png'))
            dt.items.add(new File([blob],color,{type:blob.type}))
          }
          input.files=dt.files
          input.dispatchEvent(new Event('change'))
        }""",[control,colors])
        page.wait_for_selector('fieldset:enabled')
    page.set_input_files('#personaVoice',audio)
    page.click('#personaSave')
    page.wait_for_selector('#personaEdit')
    persona=page.evaluate('snapshot()')
    assert len(persona['files'])==4 and persona['voiceSeconds']==7
    return persona


def run(page,**expected):
    result=page.evaluate('sync()')
    assert result['failed']==0, result
    assert all(result[k]==v for k,v in expected.items()),result


def exercise(browser,url,folder):
    a,b=open_profile(browser,url),open_profile(browser,url)
    assert a.evaluate("post('config',{action:'enable'}).then(x=>x.enabled)")
    assert b.evaluate("sync('otherHub').then(()=>false,()=>true)")
    item=a.evaluate("""saved.saveEntry({kind:'prompt',name:'Crossing',pinned:true,payload:{
      shots:['@Nova arrives.',...Array(38).fill(''),'End on the bay.'],duration:600,
      media:'video',identity:'Dark coat.\\nBlue hat.',style:{
        preset:'film',notes:'Amber',strength:'Bold',customName:'Dusk'
      }
    }})""")
    palette=b.evaluate("""saved.saveEntry({kind:'style',name:'Rain',payload:{
      preset:'none',notes:'Hard light\\nMuted blues',strength:'Subtle'
    }})""")
    original=make_persona(a,folder)
    assert a.evaluate("sync('chunk').then(()=>false,e=>e.message==='offline')")
    assert a.evaluate("post('index').then(x=>x.entries.map(e=>e.kind))")==['prompt']
    run(b,sent=1,received=1)
    assert b.evaluate('snapshot()') is None
    assert b.evaluate('prompts().then(rows=>rows[0].payload)')==item['payload']
    assert b.evaluate('prompts().then(rows=>rows[0].pinned)')
    # Partial upload markers survive a restart. Retrying must be idempotent.
    a.reload()
    a.evaluate(SETUP)
    run(a,sent=1,received=1)
    assert a.evaluate('styles().then(rows=>rows[0].payload)')==palette['payload']
    assert b.evaluate("sync('read').then(()=>false,e=>e.message==='offline')")
    assert b.evaluate('snapshot()') is None
    run(b,received=1)
    assert b.evaluate('snapshot()')==original

    # Edit the synced persona from the other profile, then drop the commit
    # response. On restart the published version should be recognized.
    b.evaluate('id=>people.open(id)',original['id'])
    b.click('#personaEdit')
    b.fill('#personaDescription','A red scarf')
    b.click('#personaSave')
    b.wait_for_selector('#personaEdit')
    assert b.evaluate("sync('commit').then(()=>false,e=>e.message==='lost reply')")
    b.reload()
    b.evaluate(SETUP)
    run(b,sent=0,received=0,copies=0)
    run(a,received=1)
    assert a.evaluate('snapshot()')=={**original,'description':'A red scarf'}

    # Concurrent edits to the same prompt keep the local draft as a copy.
    a.evaluate("rename('Main timeline')")
    b.evaluate("rename('Offline draft')")
    run(a,sent=1)
    run(b,copies=1,received=1)
    run(b,sent=1)
    run(a,received=1)
    names="prompts().then(rows=>rows.map(r=>r.name).sort())"
    assert a.evaluate(names)==b.evaluate(names)
    main,copy=a.evaluate(names)
    assert main=='Main timeline' and copy.startswith('Offline draft')
    run(b,sent=0,received=0)

    # Only explicit deletions should propagate. An empty third profile
    # restores the surviving records without resurrecting any removed ones.
    a.evaluate('styles().then(rows=>saved.deleteEntry(rows[0]))')
    a.evaluate('id=>people.open(id)',original['id'])
    a.click('#personaDelete')
    a.wait_for_selector('#personaName')
    run(a,sent=2)
    run(b,received=2)
    assert b.evaluate('snapshot()') is None and not b.evaluate('styles()')
    c=open_profile(browser,url)
    run(c,received=2,sent=0)
    assert c.evaluate(names)==[main,copy]
    assert c.evaluate('snapshot()') is None and not c.evaluate('styles()')
    run(a,sent=0,received=0)

    # Independent records with identical names and @handles must resolve to
    # the same identities on all devices, regardless of the import order.
    style_ids=[]
    persona_ids=[]
    for page,note in [(a,'Warm tones'),(b,'Cool tones')]:
        entry=page.evaluate("""notes=>saved.saveEntry({name:'Noon',kind:'style',
          payload:{preset:'none',strength:'Bold',notes}})""",note)
        style_ids.append(entry['id'])
        persona_ids.append(make_persona(page,folder)['id'])
    for page in [a,b,a,b,c,a,b,c]:
        run(page,copies=0)
    for page in [a,b,c]:
        run(page,sent=0,received=0)
        styles=page.evaluate("styles().then(rows=>rows.map(r=>[r.id,r.name]).sort())")
        people=page.evaluate("async ()=>{await people.refresh();return people.list().map(p=>[p.id,p.handle]).sort()}")
        low,high=sorted(style_ids)
        assert styles==[[low,'Noon'],[high,'Noon ('+high[:8]+')']],styles
        low,high=sorted(persona_ids)
        assert people==[[low,'Nova'],[high,'Nova_'+high[:8]]],people
    a.evaluate("styles().then(rows=>saved.deleteEntry(rows.find(s=>s.name==='Noon')))")
    run(a,sent=1)
    fresh=open_profile(browser,url)
    run(fresh,copies=0)
    assert fresh.evaluate("styles().then(rows=>rows.map(s=>s.name))")==['Noon ('+max(style_ids)[:8]+')']

    # Sync the generated preset, its separate prompt, and a single video brief
    # through the actual Docker hub into an independent browser database.
    whole=fresh.evaluate("""saved.saveEntry({name:'Sailing',kind:'prompt',payload:{
      media:'video',duration:60,promptMode:'whole',shots:['Cross the bay','','',''],identity:'Blue sails'}})""")
    capture=fresh.evaluate("""saved.saveCapturedStyle({name:'Sea glass',notes:'Irregular blue facets',savePrompt:true})""")
    run(fresh,sent=3)
    other=open_profile(browser,url)
    run(other,copies=0)
    for item in (whole,capture['style'],capture['prompt']):
        payload=other.evaluate("""record=>saved.listSaved(record.kind).then(rows=>rows.find(r=>r.id===record.id).payload)""",item)
        assert payload==item['payload']
    # A script with blank later shots is still a different mode. Verify
    # that matching linked jobs across devices uses the saved mode too.
    links=other.evaluate("""async entry=>{
      const {generationLinks}=await import('/generation-links.js')
      const job={...entry.payload,uid:'movie',state:'Done',mode:'sequence'}
      const legacy={...job,uid:'script',promptMode:undefined}
      const links=generationLinks({jobs:[job,legacy],scope:()=>'example',remote:()=>[],label:()=>'H3'})
      return [await links.promptIds(job),await links.promptIds(legacy),links.results(entry).map(r=>r.id)]
    }""",whole)
    assert links==[[whole['id']],[],['movie']],links


with tempfile.TemporaryDirectory() as directory:
    with subprocess.Popen(['node','-e',HOST,directory],cwd=ROOT,stdout=subprocess.PIPE,text=True) as proc:
        try:
            port=int(proc.stdout.readline())
            with sync_playwright() as runner:
                chromium=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
                exercise(chromium,f'http://127.0.0.1:{port}/',Path(directory))
                chromium.close()
        finally:
            proc.terminate()
print('PASS · Independent profiles, multi-part persona transfer, prompts, styles, retries, offline edits and deletions')
