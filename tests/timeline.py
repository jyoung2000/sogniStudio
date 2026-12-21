"""Queue a 10-minute excerpt and render the last 30s through both mock SDKs."""
import os
import subprocess
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root=Path(os.environ['TEST_DIR'])
source=root/'long.mp4'
subprocess.run(['ffmpeg','-y','-loglevel','error','-f','lavfi','-i',
    'color=c=red:s=160x96:r=2:d=595','-f','lavfi','-i','color=c=blue:s=160x96:r=2:d=15',
    '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0','-c:v','libx264','-g','10',str(source)],check=True)

def exercise(browser,mobile):
    t=browser.new_page(viewport={'width':380,'height':860})
    t.set_default_timeout(15000)
    errors=[]
    t.on('pageerror',lambda e:errors.append(str(e)))
    t.on('dialog',lambda d:d.accept())
    t.route('https://**',lambda r:r.abort())
    if mobile:
        t.route('**/app.js',lambda r:r.fulfill(path=root/'mockapp.js'))
        t.route('**/fixture',lambda r:r.fulfill(path=root/'test.mp4',content_type='video/mp4'))
        t.add_init_script("""window.Takechain={background(){},progress(){},start(){},write(){},finish(){},
         rest(id,url){setTimeout(()=>tcResponse(id,403,btoa('{}')),5)}}""")
    t.goto('http://127.0.0.1:8080/')
    t.wait_for_selector('#add:enabled')
    t.select_option('#workflow','Recreate video · H3 Control')
    t.click('#perShot')
    t.set_input_files('#videos',source)
    expect(t.locator('#sourceRange')).to_be_visible()
    expect(t.locator('#cutCount')).to_have_text('40 renders')
    expect(t.locator('#shotTabs button')).to_have_count(40)
    expect(t.locator('#length')).to_have_value('600')
    t.fill('#sourceStart','10')
    expect(t.locator('#cutSummary')).to_contain_text('0:10 – 10:10')
    t.click('#savePrompt')
    t.select_option('#savedScope','all')
    t.fill('#savedName','Ten-minute storyboard')
    t.click('#saveEntry')
    expect(t.locator('#savedDialog')).to_be_hidden()
    t.fill('#sourceStart','580')
    t.click('#fitSource')
    expect(t.locator('#length')).to_have_value('30')
    t.select_option('#guide','pose')
    t.select_option('#guideStrength','.85')
    t.fill('#s0','Track @video1 in a bright new setting')
    t.click('#account')
    t.fill('#key','dummy-never-stored')
    t.click('#closeKey')
    t.click('#add')
    t.wait_for_selector('#queueTab:not([hidden])')
    if mobile:
        t.reload()
        t.click('[data-tab=queueTab]')
        t.wait_for_selector('.job')
        t.click('#account')
        t.fill('#key','dummy-never-stored')
        t.click('#closeKey')
        t.click('[data-tab=queueTab]')
    latest=t.locator('.job').last
    expect(latest.locator('.shotState')).to_have_count(2)
    t.click('#run')
    t.wait_for_selector('#msg:text-matches("Stopped|Batch complete")',state='attached',timeout=100000)
    assert 'Batch complete' in t.inner_text('#msg'), t.inner_text('#msg')
    if mobile:
        calls=t.evaluate('window.calls')
        assert [c['cut'] for c in calls]==['reference-580.mp4','reference-595.mp4'],calls
        assert all(c['guide']=={'name':'pose','strength':.85,'preserveAudio':True} and not c['n'] for c in calls)
    else:
        for n,color in [(1,0),(2,2)]:
            file=root/f'source-{n}.mp4'
            pix=subprocess.check_output(['ffmpeg','-loglevel','error','-i',str(file),'-vf','scale=1:1',
                                         '-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','-'])
            assert pix[color]>200 and pix[2-color]<40,pix
    for reopen in (False,True):
        if reopen:
            t.reload()
            t.wait_for_selector('#add:enabled')
            t.click('[data-tab=queueTab]')
        expect(latest.locator('.shotList li')).to_have_count(2)
        expect(latest.locator('.shotList .queueThumb')).to_have_count(2)
        for index in (0,1):
            tile=latest.locator('.shotList .queueThumb').nth(index)
            tile.scroll_into_view_if_needed()
            expect(tile.locator('img')).to_be_visible()
            tile.click()
            expect(t.locator('#queuePlayerTitle')).to_contain_text('Shot '+str(index+1)+' of 2')
            expect(t.locator('#queuePlayer video')).not_to_have_js_property('currentTime',0)
            expect(t.locator('#queueSave')).to_be_visible()
            t.click('#queuePlayer button')
        assert t.evaluate('document.documentElement.scrollWidth<=innerWidth')
        latest.locator('.fullMovie').click()
        expect(t.locator('#gallery')).to_be_visible()
        movie=t.locator('#output > div').first
        expect(movie.locator('.movieLabel')).to_contain_text('0:30 · 2 shots')
        expect(movie.locator('video')).to_have_count(1)
        expect(movie.locator('video')).not_to_have_js_property('currentTime',0)
        assert abs(movie.locator('video').evaluate('v=>v.duration')-30)<.05
        assert not t.locator('#preview video,#clips').count()
    assert not errors,errors
    t.close()
    print('PASS ·','Android' if mobile else 'Docker','10:00 timeline, 40-shot save, source offset, H3 Control and export')

with sync_playwright() as runner:
    b=runner.chromium.launch(executable_path=os.environ.get('CHROMIUM'),args=['--no-sandbox'])
    for mobile in (True,False):exercise(b,mobile)
    b.close()
