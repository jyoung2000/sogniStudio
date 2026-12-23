"""Run hosted workflows through the Android REST bridge without Sogni or an API key."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'
BRIDGE = """
window.calls=[]
window.unexpected=[]
window.preview={totalEstimatedCapacityUnits:10,tokenType:'spark',
 validityUntil:new Date(Date.now()+300000).toISOString()}
let approved=false
function request(id,url,method,key,mime,body,token){
 const {pathname,origin}=new URL(url)
 const path=pathname.replace('/v1/creative-agent/workflows','')
 const reply=(data,status=200)=>setTimeout(()=>
   tcResponse(id,status,btoa(JSON.stringify({status:'success',data}))),5)
 const invalid=()=>{unexpected.push(method+' '+pathname);reply({},400)}
 if(origin!=='https://api.sogni.ai'||key!=='fixture')return invalid()
 const account={
   '/v2/account/me':{username:'Test'},
   '/v4/account/balance':{spark:{net:'20',premiumCredit:'10'}},
   '/v1/subscriptions/status':{subscription:{active:true,tier:'unlimited'}}
 }
 if(method==='GET'&&account[path])return reply(account[path])
 const params=body?JSON.parse(body):{}
 calls.push({path,method,params,token})
 if(path==='/templates'&&method==='GET')return reply({
   templates:[{id:'template_id',name:'Test template',inputs:[
     {type:'text',name:'scene',label:'Scene',required:true}]}],next:null})
 const pending={workflowId:'wf_template',status:'waiting_for_user',
   awaitingCostApproval:true,waitingReason:'cost_approval_required'}
 if(path===''&&method==='POST'&&token){
   if(params.workflow_id==='template_id')
     return reply({workflow:pending,waitingForCostApproval:true,preview},202)
   if(params.input)return reply({workflow:{workflowId:'wf_direct',status:'queued'}},202)
 }
 if(path==='/wf_template/confirm-cost'&&method==='POST'&&token){
   approved=true
   return reply({workflow:{workflowId:'wf_template',status:'running'},decision:'confirm'})
 }
 if(method==='GET'&&(path==='/wf_template'||path==='/wf_direct')){
   if(path==='/wf_template'&&!approved)
     return reply({workflow:{...pending,billingPreview:preview}})
   const artifacts=path==='/wf_template'?[]:[
     {url:'https://media.test/wf_direct.webp',mimeType:'image/webp'}]
   return reply({workflow:{workflowId:path.slice(1),status:'completed',artifacts}})
 }
 invalid()
}
window.Takechain={
 loadApiKey:()=>'',
 archive:()=>'{"enabled":false,"items":[]}',
 progress(){},background(){},
 rest(id,url,method,key,mime,body){request(id,url,method,key,mime,body)},
 restWithIdempotency:request
}
"""


def exercise(page, bundle):
    errors, downloads, dialogs = [], [], []
    cancel = False

    def serve(route):
        url = urlsplit(route.request.url)
        if url.netloc == 'media.test' and url.path == '/wf_direct.webp':
            assert not {'api-key', 'authorization'} & route.request.headers.keys()
            downloads.append(url.path)
            return route.fulfill(path=WEB / 'style-stock.webp', headers={'Access-Control-Allow-Origin': '*'})
        if url.netloc == 'studio.test' and route.request.method == 'GET':
            if url.path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            asset = WEB / (url.path.lstrip('/') or 'index.html')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
        errors.append(route.request.url)
        route.abort()

    def confirm(dialog):
        dialogs.append(dialog.message)
        if cancel:
            dialog.dismiss()
        else:
            dialog.accept()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('dialog', confirm)
    page.add_init_script(BRIDGE)
    page.set_default_timeout(6500)
    page.goto('https://studio.test/')
    click, loc = page.click, page.locator
    jobs = loc('#queue .job')
    expect(loc('#generateNow')).to_be_enabled()
    click('#account')
    page.check('#contentFilter')
    page.fill('#key', 'fixture')
    click('#closeKey')

    page.select_option('#workflow', 'tool:generate_video')
    page.select_option('#cloudModel', 'ltx25')
    page.fill('#brief', 'A boat crosses the harbor.')
    step = json.loads(page.input_value('#plan'))['input']['steps'][0]
    args = step['arguments']
    assert step['toolName'] == 'generate_video'
    assert args['prompt'] == 'A boat crosses the harbor.'
    assert args['videoModel'] == 'ltx25' and 'model' not in args, args
    click('#generateNow')
    expect(loc('#directMessage')).to_contain_text('Saved to Gallery')
    expect(jobs).to_have_count(1)
    expect(jobs.first).to_contain_text('Done')
    start, snapshot = page.evaluate('calls')
    assert start['path'] == '' and start['method'] == 'POST'
    assert start['params']['input']['steps'][0]['arguments'] == args
    assert start['params']['safe_content_filter'] is False
    assert start['params']['billing_mode'] == 'subscription'
    assert snapshot['path'] == '/wf_direct' and snapshot['method'] == 'GET'
    expect(loc('#output [data-uid="' + start['token'] + '"] img')).to_have_count(1)

    # Approval must not run any other waiting jobs.
    page.fill('#brief', 'Leave this job in the queue.')
    click('#add')
    expect(jobs).to_have_count(2)
    expect(jobs.nth(1)).to_contain_text('Waiting')
    click('[data-tab=create]')

    # The template cannot advance without approval of this specific estimate.
    click('#templates')
    page.select_option('#workflow', 'tool:template_id')
    page.fill('#cloudInputs input[type=text]', 'An evening crossing.')
    click('#generateNow')
    expect(loc('#directMessage')).to_contain_text('Review the cost in Queue')
    click('#directLink')
    expect(jobs).to_have_count(3)
    expect(jobs.last).to_contain_text('Sogni estimate')
    assert downloads == ['/wf_direct.webp']
    dialogs.clear()
    approve = jobs.last.get_by_role('button', name='Review and approve')
    cancel = True
    approve.click()
    expect(approve).to_be_enabled()
    assert not page.evaluate("calls.some(call=>call.path.endsWith('/confirm-cost'))")
    cancel = False
    dialogs.clear()
    approve.click()
    expect(approve).to_have_count(0)
    assert len(dialogs) == 1 and '10 spark' in dialogs[0], dialogs
    expect(jobs.last).to_contain_text('Done')
    expect(jobs.nth(1)).to_contain_text('Waiting')

    # Resume the existing remote workflow. A third START could double-bill.
    calls = page.evaluate('calls')
    starts = [c for c in calls if c['path'] == '']
    assert len(starts) == 2, calls
    template = starts[1]
    assert template['params']['workflow_id'] == 'template_id'
    assert template['params']['inputs'] == {'scene': 'An evening crossing.'}
    assert template['token'] != start['token']
    approval, = [c for c in calls if c['path'] == '/wf_template/confirm-cost']
    assert approval['method'] == 'POST' and approval['token']
    assert approval['params'] == {'decision': 'confirm', 'acceptedCostPreview': page.evaluate('preview')}
    assert calls[-1]['path'] == '/wf_template' and calls[-1]['method'] == 'GET'
    assert downloads == ['/wf_direct.webp']
    expect(loc('#output [data-uid="' + template['token'] + '"] pre')).to_contain_text('wf_template')
    assert not page.evaluate('unexpected'), page.evaluate('unexpected')
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:@sogni-ai/sogni-client=./tests/mockclient.js', '--outfile=' + str(bundle)],
                   cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    exercise(browser.new_page(viewport={'width': 390, 'height': 844}), bundle)
    browser.close()
print('PASS · Android hosted video model, template cost approval and resume without duplicate starts')
