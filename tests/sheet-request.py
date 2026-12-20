"""Run the production editor against a mock SDK and the Docker test worker."""
from pathlib import Path
import os
import tempfile
import subprocess
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]
MOCK="""
export const SogniClient={createInstance:async({apiKey})=>{
 if(apiKey!=='sheet-test')throw Error('Missing key')
 return {dispose(){window.disposed++},projects:{async create(p){
   if(!(p.contextImages[0] instanceof File))throw Error('Missing photo')
   requests.push([p.positivePrompt,p.modelId,p.seed,p.billingMode,p.contextImages.length,p.numberOfMedia])
   return {waitForCompletion:async()=>{},jobs:[{getResultData:async()=>p.contextImages[0]}]}
 }}}
}}
"""
with tempfile.TemporaryDirectory() as tmp, sync_playwright() as runner:
    temp=Path(tmp)
    (temp/'sdk.js').write_text(MOCK)
    subprocess.run(['node_modules/.bin/esbuild','client.js','--bundle','--alias:@sogni-ai/sogni-client='+str(temp/'sdk.js'),
                    '--outfile='+str(temp/'app.js')],check=True)
    browser=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    for mobile in (False,True):
        page=browser.new_page(viewport={'width':360,'height':812})
        page.set_default_timeout(7000)
        errors=[]
        page.on('pageerror',lambda err:errors.append(str(err)))
        page.on('dialog',lambda d:d.accept())
        page.route('https://**',lambda r:r.abort())
        page.route('**/sogni/**',lambda r:r.fulfill(status=401,json={}))
        if mobile:
            page.add_init_script("""window.disposed=0;window.requests=[];window.bg=[]
             window.Takechain={background(on){bg.push(on)},rest(id){setTimeout(()=>tcResponse(id,401,btoa('{}')),5)}}""")
            page.route('**/app.js',lambda r:r.fulfill(path=temp/'app.js',content_type='application/javascript'))
        page.goto('http://127.0.0.1:8080/')
        click,loc=page.click,page.locator
        expect(loc('#add')).to_be_enabled()
        jobs=loc('.job').count()
        click('#account')
        page.fill('#key','sheet-test')
        click('#closeKey')
        click('#showPersonas')
        page.fill('#personaName','Nova')
        page.fill('#personaDescription','Freckles and hazel eyes')
        page.fill('#personaWardrobe','Golden jacket')
        face=Path(os.environ['TEST_DIR'])/'face.png'
        page.set_input_files('#personaPhotos',[face,face])
        expect(loc('.pp-photo')).to_have_count(2)
        click('#personaSheetBuilder summary')
        page.fill('#sheetDirection','Include a detail of the sleeve')
        click('#sheetGenerate')
        expect(loc('#sheetUse')).to_be_visible()
        if mobile:
            click('#sheetGenerate')
            expect(loc('#sheetGenerate')).to_be_enabled()
            assert page.evaluate('bg')==[True,False,True,False]
            calls=page.evaluate('requests')
            assert len(calls)==2
            for prompt,model,seed,billing,n,outputs in calls:
                assert all(s in prompt for s in ['Freckles and hazel eyes','Golden jacket','detail of the sleeve'])
                assert model=='qwen_image_edit_2511_fp8' and n==2 and billing=='subscription' and outputs==1
                assert 0<=seed<2**31
        click('#sheetCandidate .inspectPhoto')
        expect(loc('#previewLabel')).to_contain_text('Character sheet')
        click('#previewClose')
        click('#sheetUse')
        click('#personaSave')
        expect(loc('#personaUse')).to_be_visible()
        assert loc('.job').count()==jobs
        assert not errors,errors
        print('PASS ·','Android' if mobile else 'Docker','sheet request, preview and explicit save without running the queue')
        page.context.close()
    browser.close()
