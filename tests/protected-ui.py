"""Exercise Unlimited-only state and Android render preflight without a real SDK or server."""
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
ORIGIN = 'https://studio.test/'
SDK = """
export const SogniClient={async createInstance(){
  return {projects:{async create(p){
    window.renders.push([p.modelId,p.billingMode,p.positivePrompt])
    return {waitForCompletion:async()=>{},jobs:[{getResultData:async()=>
      new Blob(['offline'],{type:'image/png'})}]}
  }}}
}}
"""
BRIDGE = """
window.renders=[]
window.subscriptions=[]
window.entitled=true
window.Takechain={
 loadApiKey:()=>'',
 archive:()=>'{"enabled":false,"items":[]}',
 progress(){},background(){},
 rest(id,url,method,key){
  const path=new URL(url).pathname
  const subscription={active:entitled===true,tier:'unlimited'}
  if(path==='/v1/subscriptions/status')subscriptions.push(entitled)
  const data={
   '/v2/account/me':{username:'Test'},
   '/v4/account/balance':{spark:{net:'20',premiumCredit:'10'}},
   '/v1/subscriptions/status':{subscription}
  }[path]
  const valid=method==='GET'&&key==='test-fixture'&&data&&
   !(path==='/v1/subscriptions/status'&&entitled===null)
  const payload=valid?{status:'success',data}:{}
  setTimeout(()=>tcResponse(id,valid?200:503,btoa(JSON.stringify(payload))),5)
 }
}
"""


def exercise(page, bundle, android):
    errors, confirmations, settings = [], [], []
    cancel = reject_save = False
    page.set_default_timeout(6000)
    page.on('pageerror', lambda e: errors.append(str(e)))

    def serve(route):
        url = urlsplit(route.request.url)
        if url.netloc != 'studio.test':
            errors.append('Unexpected request ' + url.netloc)
            return route.abort()
        if url.path == '/app.js':
            return route.fulfill(path=bundle, content_type='application/javascript')
        if url.path == '/archive/status':
            return route.fulfill(json={'enabled': False, 'items': []})
        if url.path in ('/status', '/unlimited-only'):
            if url.path == '/unlimited-only':
                assert route.request.method == 'POST'
                assert route.request.headers.get('x-takechain') == '1'
                if reject_save:
                    return route.fulfill(status=503, json={'error': 'Offline'})
                settings.append(route.request.post_data_json['enabled'])
            return route.fulfill(json={'running': False, 'message': 'Ready', 'jobs': [],
                                       'unlimitedOnly': settings[-1] if settings else False})
        asset = ROOT / 'web' / (url.path.lstrip('/') or 'index.html')
        if asset.parent == ROOT / 'web' and asset.is_file():
            return route.fulfill(path=asset)
        errors.append('Unexpected request ' + url.path)
        route.abort()

    def confirm(dialog):
        confirmations.append(dialog.message)
        if cancel:
            dialog.dismiss()
        else:
            dialog.accept()

    page.route('**/*', serve)
    page.on('dialog', confirm)
    if android:
        page.add_init_script(BRIDGE)
    page.goto(ORIGIN)
    click, loc = page.click, page.locator
    toggle, jobs = loc('#unlimitedOnly'), loc('#queue .job')
    expect(loc('#add')).to_be_enabled()
    if android:
        # Save a paid job while protection is off. Keep the same model in
        # Create to test stale drafts as well as interrupted batch resumes.
        click('#browseModel')
        click('#allModels')
        page.fill('#find', 'happywan-prime')
        page.locator('.modelEntry').first.click()
        expect(loc('#modelPlan')).to_have_text('Premium Spark')
        page.fill('#s0', 'Keep this paid video waiting.')
        click('#add')
        expect(jobs).to_have_count(1)
        expect(jobs.first).to_contain_text('PAID')
        click('[data-tab=create]')

    click('#account')
    if android:
        page.fill('#key', 'test-fixture')
        click('#testKey')
        expect(loc('#keyPanel')).to_have_attribute('data-state', 'verified')
    expect(toggle).not_to_be_checked()
    toggle.check()
    expect(toggle).to_be_enabled()
    expect(toggle).to_be_checked()
    if android:
        click('#closeKey')

        def blocked_draft():
            confirmations.clear()
            for action in ('#add', '#generateNow'):
                click(action)
                expect(loc(action)).to_be_enabled()
                expect(loc('#create')).to_be_visible()
                expect(loc('#note')).to_contain_text('Unlimited only')
                expect(jobs).to_have_count(1)
            assert not page.evaluate('renders') and not confirmations, confirmations

        expect(loc('#pick')).to_have_value('happywan-prime')
        blocked_draft()
        click('[data-tab=queueTab]')
        click('#run')
        expect(loc('#run')).to_be_enabled()
        expect(loc('#msg')).to_contain_text('Unlimited only')
        expect(jobs.first).to_contain_text('Waiting')
        assert not page.evaluate('renders') and not confirmations, confirmations

        # Never trust a cached active plan after coverage expires or the
        # subscription endpoint becomes unavailable. Do not retry with tokens.
        click('[data-tab=create]')
        click('#choices [data-medium=image]')
        page.fill('#s0', 'An ivory sailboat.')
        options = loc('#options')
        before = options.input_value()
        page.locator('#browser details > summary').click()
        options.fill('{"billingMode":"tokens"}')
        blocked_draft()
        options.fill(before)
        for state in (False, None, True):
            page.evaluate('value=>window.entitled=value', state)
            before = page.evaluate('subscriptions.length')
            click('#generateNow')
            expect(loc('#generateNow')).to_be_enabled()
            reads = page.evaluate('subscriptions')
            assert len(reads) > before and reads[before] is state, reads
            if not state:
                assert not page.evaluate('renders')
        expect(loc('#directMessage')).to_contain_text('Saved to Gallery')
        assert page.evaluate('renders') == [['z_image_turbo_bf16', 'subscription', 'An ivory sailboat.']]
        expect(jobs.first).to_contain_text('Waiting')
    else:
        assert settings == [True], settings

    # Reload both surfaces. The worker owns the Docker preference.
    page.reload()
    expect(loc('#add')).to_be_enabled()
    click('[data-tab=models]')
    click('#allModels')
    expect(loc('#includedOnly')).to_be_checked()
    expect(loc('#includedOnly')).to_be_disabled()
    expect(loc('.modelEntry').first).to_be_visible()
    expect(loc('.modelEntry .planBadge:not([data-coverage=included])')).to_have_count(0)
    click('[data-tab=settings]')
    expect(toggle).to_be_checked()
    # Declining to disable protection must leave the switch and policy on.
    cancel = True
    confirmations.clear()
    toggle.click()
    expect(toggle).to_be_checked()
    assert confirmations
    cancel = False
    confirmations.clear()
    if not android:
        # A failed Docker write must leave protection on after confirmation.
        reject_save = True
        toggle.click()
        expect(toggle).to_be_enabled()
        expect(toggle).to_be_checked()
        expect(loc('#protectionStatus')).to_contain_text('Could not save')
        assert settings == [True], settings
        reject_save = False
        confirmations.clear()
    toggle.uncheck()
    expect(toggle).to_be_enabled()
    expect(toggle).not_to_be_checked()
    assert confirmations
    if not android:
        assert settings == [True, False], settings
    assert not errors, errors
    print('PASS · Unlimited-only', 'Android stale drafts, queued jobs and fresh entitlement' if android
          else 'Docker toggle and persistence')


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    sdk, bundle = Path(tmp) / 'sdk.js', Path(tmp) / 'app.js'
    sdk.write_text(SDK)
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:@sogni-ai/sogni-client=' + str(sdk), '--outfile=' + str(bundle)], cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for android in (True, False):
        page = browser.new_page(viewport={'width': 390 if android else 1150, 'height': 840})
        exercise(page, bundle, android)
        page.close()
    browser.close()
