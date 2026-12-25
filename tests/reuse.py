"""Restore saved jobs into editable drafts, then verify the actual resubmitted inputs."""
import base64
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
from threading import Thread
from playwright.sync_api import expect, sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


# Android writes Takechain03 itself. The fake Docker worker has its own persistent
# store so reloads drop all in-page references, just as with a real /status call.
STORAGE = """
window.queue = change => new Promise((ok,no)=>{
 const open=indexedDB.open(window.Takechain?'Takechain03':'FixtureDocker',1)
 open.onupgradeneeded=()=>open.result.createObjectStore('batch')
 open.onsuccess=()=>{
  const db=open.result,tx=db.transaction('batch',change?'readwrite':'readonly')
  const store=tx.objectStore('batch'),request=store.get('queue')
  let rows
  request.onsuccess=()=>{
   rows=request.result||[]
   if(change){change(rows);store.put(rows,'queue')}
  }
  tx.oncomplete=()=>{db.close();ok(rows)}
  tx.onabort=()=>no(tx.error)
 }
 open.onerror=()=>no(open.error)
})
"""
ANDROID = """
window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":false,"items":[]}',
 rest(){console.error('Unexpected account lookup')},background(){console.error('Unexpected render')}}
"""
DOCKER = """
const network=window.fetch.bind(window)
window.inputs=[]
window.fetch=async(url,init)=>{
 if(url==='/archive/status')return Response.json({enabled:false,items:[]})
 if(url==='/assets/upload'){
  if(init.method!=='POST'||!(init.body instanceof Blob)||new Headers(init.headers).get('x-takechain')!=='1')
   throw Error('Invalid local asset upload')
  return Response.json({ok:true})
 }
 if(url==='/add'||url==='/status'){
  const rows=await queue(url==='/add'?jobs=>{
   const form=init.body,job=JSON.parse(form.get('job'))
   job.refs.forEach((ref,i)=>{
    ref.file=form.get('asset'+i)
    ref.mimeType=ref.file.type
   })
   jobs.push({...job,id:jobs.length+1})
  }:null)
  const jobs=rows.map(j=>({...j,refs:j.refs.map(({file,...rest})=>rest)}))
  return Response.json({running:false,message:'Ready',jobs})
 }
 if(typeof url==='string'&&url.startsWith('/input/')){
  if(new Headers(init?.headers).get('x-takechain')!=='1'||(init?.method||'GET')!=='GET')
   throw Error('Missing input request protection')
  const [,,uid,index]=url.split('/')
  const file=(await queue()).find(x=>x.uid===uid)?.refs[index]?.file
  if(!file||index===window.missingIndex)return new Response(null,{status:404})
  inputs.push(url)
  return new Response(file)
 }
 return network(url,init)
}
"""
# Compare every file byte, not just the number of rendered thumbnails.
SNAPSHOT = """
async () => Promise.all((await queue()).map(async j=>({
 uid:j.uid, mode:j.mode, model:j.model, params:j.params, shots:j.shots,
 singlePrompt:j.singlePrompt, personaText:j.personaText, identity:j.identity,
 duration:j.duration, pin:j.pin, portrait:j.portrait, square:j.square,
 seeds:j.mode==='sequence'?j.seeds:undefined,
 visualStyle:j.visualStyle, genre:j.genre, writerNotes:j.writerNotes,
 refs:await Promise.all(j.refs.map(async a=>({
  kind:a.kind, tag:a.tag, role:a.role, name:a.file.name, type:a.file.type,
  persona:a.persona, sheet:a.sheet,
  bytes:btoa(String.fromCharCode(...new Uint8Array(await a.file.arrayBuffer())))
 })))
})))
"""


def photo(page, name, color):
    payload = page.evaluate("""color=>{
      const c=document.createElement('canvas')
      c.width=64;c.height=80
      const ctx=c.getContext('2d')
      ctx.fillStyle=color;ctx.fillRect(0,0,c.width,c.height)
      return c.toDataURL().split(',')[1]
    }""", color)
    return dict(name=name+'.png', mimeType='image/png', buffer=base64.b64decode(payload))


def exercise(browser, url, mobile):
    page = browser.new_page(viewport={'width': 380 if mobile else 920, 'height': 820},
                            has_touch=mobile, service_workers='block')
    page.set_default_timeout(8000)
    errors = []
    cancel = False
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', lambda dialog: dialog.dismiss() if cancel else dialog.accept())
    page.on('console', lambda msg: errors.append(msg.text) if msg.text.startswith('Unexpected') else None)
    page.on('websocket', lambda socket: errors.append(socket.url))

    def local_only(route):
        if route.request.url.startswith(url) and route.request.method == 'GET':
            return route.continue_()
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', local_only)
    page.add_init_script(STORAGE + (ANDROID if mobile else DOCKER))
    page.goto(url)
    click, loc = page.click, page.locator
    expect(loc('#add')).to_be_enabled()

    def add(n):
        click('#add')
        expect(loc('.job')).to_have_count(n)
        expect(loc('#queueTab')).to_be_visible()
        click('[data-tab=create]')

    # Queue a multi-shot H3 job with a standalone reference and just the side
    # photo and character sheet selected from a larger saved persona.
    page.set_input_files('#refs', photo(page, 'rooftop', 'red'))
    expect(loc('.asset')).to_have_count(1)
    expect(loc('.asset select')).to_have_count(0)
    assert page.evaluate('''()=>{
      const preview=document.querySelector('.asset img').getBoundingClientRect()
      const remove=document.querySelector('.asset > button:last-child').getBoundingClientRect()
      const tag=document.querySelector('.asset .tag').getBoundingClientRect()
      return preview.bottom<=Math.min(remove.top,tag.top) && Math.abs(tag.top-remove.top)<2 && tag.right<=remove.left
    }''')
    expect(loc('.asset')).not_to_contain_text('rooftop.png')
    click('#editRoles')
    loc('#purposeOptions').get_by_role('button',name='Setting',exact=True).click()
    click('#closePurpose')
    click('#showPersonas')
    page.fill('#personaName', 'Nova')
    page.fill('#personaDescription', 'Copper flight suit')
    page.set_input_files('#personaPhotos', [photo(page, 'cover', 'green'), photo(page, 'side', 'blue')])
    expect(loc('.pp-photo')).to_have_count(2)
    page.set_input_files('#personaSheet', photo(page, 'angles', 'yellow'))
    expect(loc('#personas summary').first).to_contain_text('Added')
    click('#personaSaveUse')
    expect(loc('#personaPick option').filter(has_text='@Nova')).to_have_count(1)
    click('#cast .remove')
    page.fill('#s0','')
    page.select_option('#personaPick',index=1)
    expect(loc('#s0')).to_have_value('@Nova ')
    click('#cast .fileChoice')
    loc('.castGrid input').first.uncheck()
    click('#castFiles .primary')
    click('[data-secs="30"]')
    click('#perShot')
    shots = ['@Nova descends toward @image1', 'Cut to @Nova on the roof.']
    page.fill('#s0', shots[0])
    loc('#shotTabs button').nth(1).click()
    page.fill('#s1', shots[1])
    click('#createAdvanced > summary')
    page.fill('#identity', 'Keep the copper suit and blue sky')
    click('[data-shape=portrait]')
    expect(loc('#shape')).to_have_js_property('selectedIndex', 1)
    page.uncheck('#continuous')
    page.uncheck('#pin')
    click('#openWriter')
    page.select_option('#genre', 'Cinematic')
    page.fill('#writerNotes', 'Use a smooth tracking shot')
    click('#styleTab')
    click('[data-look=film]')
    page.fill('#visualNotes', 'Soft rim light')
    click('#applyStyle')
    add(1)

    click('#choices [data-medium=image]')
    image_prompt = 'Place @Nova at @image1\nKeep the logo on her sleeve.'
    page.fill('#s0', image_prompt)
    click('#browser details summary')
    advanced = {'width': 1152, 'height': 768, 'seed': 0, 'negativePrompt': 'blur',
                'guidance': 3.5, 'steps': 20, 'sampler': 'euler'}
    page.fill('#options', json.dumps(advanced))
    add(2)

    page.select_option('#workflow', 'tool:generate_image')
    workflow = {'input': {'title': 'Blue hour', 'steps': [
        {'id': 'source', 'toolName': 'inspect_asset', 'arguments': {'assetId': 'skyline'}},
        {'id': 'first', 'toolName': 'generate_image', 'arguments': {'prompt': 'Blue skyline', 'model': 'krea-2-turbo'}},
        {'id': 'second', 'toolName': 'generate_video', 'arguments': {'prompt': 'Pan to the right'}}]},
        'mediaReferences': [{'url': 'https://example.invalid/hosted.png'}]}
    loc('#advancedPlan').evaluate('el=>el.open=true')
    page.fill('#plan', json.dumps(workflow))
    loc('#plan').dispatch_event('change')
    add(3)
    originals = page.evaluate(SNAPSHOT)
    video, image, hosted = originals
    assert video['shots'] == shots and video['portrait'] and not video['pin']
    assert video['refs'][0]['role'] == 'Setting' and video['refs'][2]['sheet']
    assert len({r['bytes'] for r in video['refs']}) == 3
    assert image['model'].startswith('qwen_image_edit_2511') and image['shots'] == [image_prompt]
    assert image['params'] == dict(advanced, contextImages=['@image1', '@image2', '@image3'])
    assert hosted['params'] == workflow

    # Delete the original profile. Its selected files must come from history.
    click('#choices [data-medium=video]')
    click('#showPersonas')
    click('.pp-card')
    click('#personaDelete')
    expect(loc('#personaDelete')).to_have_count(0)
    page.evaluate("""()=>queue(rows=>rows.forEach(j=>{
     j.state='Done';j.completed=j.shots.length;j.finished=Date.now()
     if(j.mode==='sequence')j.seeds=[27483,0]
    }))""")
    video['seeds'] = [27483, 0]
    page.reload()
    expect(loc('#add')).to_be_enabled()
    page.fill('#s0', 'Unrelated text to replace')

    # Canceling the replacement preserves the active draft and does not
    # silently enqueue anything, even if the original inputs already loaded.
    click('[data-tab=history]')
    page.fill('#query', 'logo on her sleeve')
    cancel = True
    loc('.record button.primary').click()
    expect(loc('.record button.primary')).to_be_enabled()
    expect(loc('#history')).to_be_visible()
    cancel = False
    click('[data-tab=create]')
    expect(loc('#s0')).to_have_value('Unrelated text to replace')
    expect(loc('.asset')).to_have_count(0)
    expect(loc('#cast .photo')).to_have_count(0)

    def reuse(query, expected_count):
        click('[data-tab=history]')
        page.fill('#query', query)
        expect(loc('.record')).to_have_count(1)
        loc('.record button.primary').click()
        expect(loc('#create')).to_be_visible()
        expect(loc('.job')).to_have_count(expected_count)

    reuse('Blue hour', 3)
    expect(loc('#brief')).to_be_visible()
    expect(loc('#brief')).to_have_value('Blue skyline')
    page.fill('#brief', 'Foggy skyline')
    edited = json.loads(page.input_value('#plan'))['input']['steps']
    assert edited[0] == workflow['input']['steps'][0] and edited[1]['arguments']['prompt'] == 'Foggy skyline'
    page.fill('#brief', 'Blue skyline')
    assert json.loads(page.input_value('#plan')) == workflow
    add(4)

    reuse('logo on her sleeve', 4)
    expect(loc('#s0')).to_be_visible()
    expect(loc('#s0')).to_have_value(image_prompt)
    expect(loc('#pick')).to_have_value(image['model'])
    expect(loc('#width')).to_have_value('1152')
    expect(loc('#height')).to_have_value('768')
    expect(loc('.asset')).to_have_count(1)
    expect(loc('#cast .fileChoice')).to_contain_text('2 views')
    assert json.loads(page.input_value('#options')) == image['params']
    add(5)

    click('#styleTab')
    click('[data-look=clay]')
    reuse('descends toward', 5)
    expect(loc('#model')).to_have_value(video['model'])
    expect(loc('#s0')).to_be_visible()
    expect(loc('#s0')).to_have_value(shots[0])
    expect(loc('#s1')).to_have_value(shots[1])
    expect(loc('#shotSeeds')).to_have_value(re.compile(r'^27483,\s*0$'))
    expect(loc('#identity')).to_have_value(video['identity'])
    expect(loc('#visualNotes')).to_have_value('Soft rim light')
    expect(loc('#cast .fileChoice')).to_contain_text('2 views')
    click('#editRoles')
    expect(loc('#purposeOptions button[aria-pressed=true]')).to_have_text('Setting')
    click('#closePurpose')
    add(6)

    rows = page.evaluate(SNAPSHOT)
    assert len({r['uid'] for r in rows}) == 6 and rows[:3] == originals
    for copy, original in zip(rows[3:], reversed(originals)):
        assert copy.pop('uid') != original.pop('uid')
        assert copy == original, [key for key in copy.keys() | original.keys() if copy.get(key) != original.get(key)]
    if not mobile:
        assert page.evaluate('new Set(inputs).size') == 6
        # A missing standalone input can be reattached to its original tag
        # without reordering the persona's own references.
        page.evaluate("window.missingIndex='0'")
        reuse('logo on her sleeve', 6)
        expect(loc('#missingInputs')).to_contain_text('@image1')
        expect(loc('.asset')).to_have_count(0)
        page.set_input_files('#missingInputs input', photo(page, 'rooftop', 'red'))
        expect(loc('#missingInputs input')).to_have_count(0)
        # Images label the input order. The original role must survive requeue (checked below).
        expect(loc('.asset small, .asset select')).to_have_count(0)
        expect(loc('.asset .tag')).to_have_text('@image1')
        add(7)
        repaired = page.evaluate(SNAPSHOT)[-1]
        assert repaired['refs'] == image['refs'] and repaired['params'] == image['params']

        # Partial legacy jobs may still have a sheet but no longer have the
        # selected photo. Missing input bytes cannot erase the rest of a draft.
        page.evaluate("window.missingIndex='1'")
        reuse('logo on her sleeve', 7)
        expect(loc('#s0')).to_have_value(image_prompt)
        expect(loc('.asset')).to_have_count(1)
        expect(loc('#notice')).to_have_text(re.compile(r'attach|missing|unavailable|recover|expired', re.I))
        assert json.loads(page.input_value('#options'))['negativePrompt'] == 'blur'
    assert not errors, errors
    page.context.close()
    print('PASS ·', 'Android' if mobile else 'Docker', 'reloaded H3, Qwen and workflow drafts, original reference bytes and requeue')


if __name__ == '__main__':
    web = Path(__file__).resolve().parents[1] / 'web'
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(web))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            with sync_playwright() as runner:
                browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
                for mode in (True, False):
                    exercise(browser, 'http://127.0.0.1:%d/' % server.server_port, mode)
                browser.close()
        finally:
            server.shutdown()
