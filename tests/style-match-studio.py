"""Exercise the real style capture UI, server route and database with offline SDK responses."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
TEXT = 'Bright cobalt lines on softly textured ivory paper.'
EDIT = 'Thick cobalt strokes on warm hand-pressed paper.'
LAUNCH = """
const net=require('node:net'), listen=net.Server.prototype.listen
net.Server.prototype.listen=function(port,host,...rest){
 if(port===8080)this.once('listening',()=>console.log(this.address().port))
 return listen.call(this,0,'127.0.0.1',...rest)
}
global.fetch=async()=>{throw Error('Unexpected network call')}
require(process.argv[1])
"""
SDK = """
export const SogniClient={async createInstance({apiKey}){
 if(apiKey!=='style-demo')throw Error('Wrong key')
 return {dispose(){},projects:{async create(p){
  if(p.modelId!=='qwen_image_edit_2511_fp8'||p.billingMode!=='subscription'||p.contextImages?.length!==1)
   throw Error('Unexpected generation')
  const stock=p.contextImages[0]
  if(typeof window!=='undefined'){
   const digest=await crypto.subtle.digest('SHA-256',await stock.arrayBuffer())
   window.edits.push([p.positivePrompt,Array.from(new Uint8Array(digest))])
  }
  return {waitForCompletion:async()=>{},jobs:[{getResultData:async()=>new Blob([stock],{type:'image/webp'})}]}
 }}}
}}
"""
BRIDGE = """
window.edits=[]
window.analyses=[]
window.Takechain={
 loadApiKey:()=>'',
 archive:()=>'{"enabled":false,"items":[]}',
 background(){},
 rest(id,url,method,key,mime,body){
  if(new URL(url).pathname==='/v1/chat/completions'&&key==='style-demo'){
   analyses.push(JSON.parse(body))
   const response={choices:[{message:{content:JSON.stringify({style:window.styleText})}}]}
   setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify(response))),1)
  }else setTimeout(()=>tcResponse(id,401,btoa('{}')),1)
 }
}
"""


def exercise(browser, url, bundle, mobile):
    page = browser.new_page(viewport={'width': 360, 'height': 800})
    page.set_default_timeout(7000)
    errors, analyses, edits = [], [], []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())

    def route(r):
        req = r.request
        path = urlsplit(req.url).path
        if not req.url.startswith(url):
            return r.abort()
        if path == '/app.js':
            return r.fulfill(path=bundle, content_type='application/javascript')
        if path == '/sogni/v1/chat/completions':
            analyses.append(req.post_data_json)
            return r.fulfill(json={'choices': [{'message': {'content': json.dumps({'style': TEXT})}}]})
        if path.startswith('/sogni/'):
            return r.fulfill(status=401, json={})
        if path == '/style-test':
            edits.append(req.post_data_json)
        return r.continue_()

    if mobile:
        page.add_init_script('window.styleText='+json.dumps(TEXT)+';'+BRIDGE)
    page.route('**/*', route)
    page.goto(url)
    click, loc = page.click, page.locator
    expect(loc('#add')).to_be_enabled()
    click('#account')
    page.fill('#key', 'style-demo')
    click('#closeKey')
    click('#choices [data-medium=image]')
    page.fill('#s0', 'Windmill on a hill')
    click('#styleTab')
    click('#captureStyle')
    page.evaluate("""async () => {
      const canvas=document.createElement('canvas')
      canvas.width=160;canvas.height=90
      canvas.getContext('2d').fillRect(0,0,160,90)
      const file=new File([await new Promise(ok=>canvas.toBlob(ok))],'private.png',{type:'image/png'})
      const d=new DataTransfer()
      d.items.add(file)
      const el=document.getElementById('styleCaptureFile')
      el.files=d.files
      el.dispatchEvent(new Event('change'))
    }""")
    click('#styleCaptureExtract')
    expect(loc('#styleCaptureApprove')).to_be_visible()
    expect(loc('#styleCaptureNotes')).to_have_value(TEXT)
    assert page.evaluate("document.querySelector('#styleCaptureRight img').naturalWidth===1024")
    click('#styleCaptureAdjust summary')
    click('#styleCaptureMatch')
    expect(loc('#styleCaptureApprove')).to_be_visible()
    page.fill('#styleCaptureNotes', EDIT)
    expect(loc('#styleCaptureApprove')).not_to_be_visible()
    click('#styleCaptureRetry')
    click('#styleCaptureApprove')
    expect(loc('#styleCapturePrompt')).to_be_checked()
    page.fill('#styleCaptureName', 'Cobalt sketch')
    expect(loc('#styleCount')).to_be_empty()
    expect(loc('#promptCount')).to_be_empty()
    click('#styleCaptureSave')
    expect(loc('#styleCaptureDialog')).not_to_be_visible()
    expect(loc('#s0')).to_have_value('Windmill on a hill')
    expect(loc('#visualNotes')).to_have_value(EDIT)
    expect(loc('#editStyle')).to_contain_text('Cobalt sketch')
    expect(loc('.job')).to_have_count(0)

    if mobile:
        assert not analyses and not edits
        analyses = page.evaluate('analyses')
        digest = list(hashlib.sha256((ROOT/'web/style-stock.webp').read_bytes()).digest())
        calls = page.evaluate('edits')
        assert len(calls) == 3
        for (prompt, actual), expected in zip(calls, [TEXT, TEXT, EDIT]):
            assert prompt.endswith(expected) and actual == digest
    else:
        assert edits == [{'notes': TEXT}, {'notes': TEXT}, {'notes': EDIT}]
    assert len(analyses) == 2
    comparison = analyses[1]['messages'][1]['content']
    assert len([p for p in comparison if p['type'] == 'image_url']) == 2
    assert 'private.png' not in str(comparison)
    content = analyses[0]['messages'][1]['content']
    assert len([part for part in content if part['type'] == 'image_url']) == 1
    assert 'private.png' not in str(content)

    # A fresh app session can use the same copy from each library without a key.
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('#styleTab')
    click('#myStyles')
    style = loc('.savedEntry').filter(has_text='Cobalt sketch')
    expect(style).to_contain_text(EDIT)
    expect(style.locator('.bikeTile')).to_have_attribute('data-source','test')
    style.locator('[data-action=previewStyle]').click()
    expect(loc('#bikeCaption')).to_have_text('Sogni test')
    click('#bikeClose')
    style.locator('[data-action=use]').click()
    expect(loc('#visualNotes')).to_have_value(EDIT)
    click('#applyStyle')
    click('#myPrompts')
    prompt = loc('.savedEntry').filter(has_text='Cobalt sketch')
    expect(prompt).to_contain_text(EDIT)
    prompt.locator('[data-action=use]').click()
    expect(loc('#s0')).to_have_value(EDIT)
    # Edit and test a built-in default, freeze a named copy, and restore
    # the factory prompt without rewriting the copy or the original scene.
    click('#account')
    page.fill('#key','style-demo')
    click('#closeKey')
    if not loc('#looks').is_visible():
        click('#styleTab')
    click('#resetStyle')
    expect(loc('#looks .bikeTile')).to_have_count(12)
    click('#looks [data-look=film]')
    click('#editPreset')
    original=loc('#bikeText').input_value()
    page.fill('#bikeText','@private')
    expect(loc('#bikeSave')).to_be_disabled()
    changed='Bright watercolor strokes with cold blue shadows.'
    page.fill('#bikeText',changed)
    expect(loc('#bikeCaption')).to_have_text('Approximation')
    click('#bikeTest')
    expect(loc('#bikeCaption')).to_have_text('Sogni test')
    direction='Use this visual style — '+changed
    if mobile:
        assert page.evaluate('edits').pop()[0].endswith(direction)
    else:
        assert edits[-1]=={'direction':direction}
    click('#bikeSave')
    expect(loc('#stylePreview')).to_have_text(direction)
    click('#saveStyle')
    page.fill('#savedName','My film')
    click('#saveEntry')
    expect(loc('#savedDialog')).not_to_be_visible()
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('#styleTab')
    click('#looks [data-look=film]')
    expect(loc('#stylePreview')).to_have_text(direction)
    expect(loc('#looks [data-look=film] .bikeTile')).to_have_attribute('data-source','test')
    click('#editPreset')
    click('#bikeReset')
    expect(loc('#bikeText')).to_have_value(original)
    expect(loc('#bikeCaption')).to_have_text('Preset example')
    click('#bikeSave')
    expect(loc('#stylePreview')).to_contain_text(original)
    click('#myStyles')
    mine=loc('.savedEntry').filter(has_text='My film')
    expect(mine.locator('.bikeTile')).to_have_attribute('data-source','test')
    mine.locator('[data-action=use]').click()
    expect(loc('#stylePreview')).to_have_text(direction)
    # Two named copies need only one edit. A repeated request is free.
    click('#account')
    page.fill('#key','style-demo')
    click('#closeKey')
    click('#myStyles')
    click('#showDefaults')
    expect(loc('#savedResults .savedEntry')).to_have_count(11)
    loc('[data-action=editDefault]').first.click()
    expect(loc('#bikeText')).to_have_value(original)
    click('#bikeClose')
    click('#showSavedStyles')
    for name in ('Indigo','Blue ink'):
        click('#newEntry')
        page.fill('#savedName',name)
        page.fill('#savedNotes','Deep blue comic ink.')
        page.select_option('#savedStrength','Bold')
        click('#saveEntry')
        expect(loc('#savedResults .savedEntry').filter(has_text=name)).to_have_count(1)
    def count():
        return page.evaluate('edits.length') if mobile else len(edits)
    before=count()
    click('#missingBikes')
    expect(loc('#savedResults [data-source=test]')).to_have_count(4)
    expect(loc('#missingBikes')).to_have_text('Bike previews saved.')
    assert count()==before+1
    last=page.evaluate('edits.at(-1)[0]') if mobile else edits[-1]['direction']
    assert last.endswith('Strongly emphasize this visual style — Deep blue comic ink.')
    click('#missingBikes')
    expect(loc('#missingBikes')).to_contain_text('All saved styles')
    assert count()==before+1
    assert not errors, errors
    page.context.close()
    print('PASS ·', 'Android' if mobile else 'Docker', 'style extraction, stock test, edited retest, approval and both libraries after reload')


with TemporaryDirectory() as tmp, sync_playwright() as runner:
    folder = Path(tmp)
    sdk = folder/'sdk.js'
    sdk.write_text(SDK)
    for source, dest, platform in [('client.js', 'app.js', 'browser'), ('server.cjs', 'worker.cjs', 'node')]:
        subprocess.run(['node_modules/.bin/esbuild', source, '--bundle', '--log-level=error',
                        '--platform='+platform, '--alias:@sogni-ai/sogni-client='+str(sdk),
                        '--outfile='+str(folder/dest)], cwd=ROOT, check=True)
    server = subprocess.Popen(['node', '-e', LAUNCH, str(folder/'worker.cjs')], cwd=ROOT,
                              env={**os.environ, 'DATA_DIR': str(folder/'data')},
                              stdout=subprocess.PIPE, text=True)
    try:
        port = int(server.stdout.readline())
        browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
        for mobile in (False, True):
            exercise(browser, 'http://127.0.0.1:%d/' % port, folder/'app.js', mobile)
        browser.close()
    finally:
        server.terminate()
        server.wait(timeout=8)
