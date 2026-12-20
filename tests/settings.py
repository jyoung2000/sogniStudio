"""Offline tests of the real Settings tab with simulated Sogni responses."""
import os
import json
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
    for mobile in (False,True):
        t=browser.new_page(viewport={'width':392,'height':864})
        t.set_default_timeout(6500)
        errors=[]
        t.on('pageerror',lambda e:errors.append(str(e)))
        t.on('dialog',lambda d:d.accept())
        t.route('https://**',lambda r:r.abort())
        # Test both paths through transport.js, including the native bridge.
        t.add_init_script("""
         const actual=window.fetch.bind(window)
         window.probes=[]
         function respond(path,method,key){
          window.probes.push([path,method])
          const data={
           '/v2/account/me':{username:key==='slow'?'Old user':'Nova'},
           '/v4/account/balance':{spark:{net:key==='none'?'0.000000':'12345.123456789012345678',premiumCredit:'125.8000'}},
           '/v1/subscriptions/status':{subscription:key==='none'?{active:false,status:'none'}:
            {active:key!=='paused',status:key==='paused'?'grace_period':'cancel_at_period_end',tier:'unlimited_pro',term:'monthly'}}
          }[path]
          const status=key==='bad'?401:key==='denied'?403:key==='limited'?429:key==='partial'&&path.includes('balance')?503:200
          return [status,JSON.stringify(status===200?{status:'success',data}:{error:'never display '+key})]
         }
         if(MOBILE){
          window.Takechain={rest(id,url,method,key){
            const [code,text]=respond(new URL(url).pathname,method,key)
            setTimeout(()=>tcResponse(id,code,btoa(text)),key==='slow'?550:12)
          }}
         }else{
          window.fetch=async(url,opts)=>{
           if(!String(url).startsWith('/sogni/'))return actual(url,opts)
           if(opts.headers['x-takechain']!=='1')throw Error('Missing client header')
           const key=opts.headers['api-key']
           const [status,body]=respond(url.slice(6),opts.method,key)
           await new Promise(resolve=>setTimeout(resolve,key==='slow'?550:12))
           return new Response(body,{status})
          }
         }
        """.replace("MOBILE", json.dumps(mobile)))
        t.goto('http://127.0.0.1:8080/')
        t.wait_for_selector('#add:enabled')
        t.fill('#s0','Retain this scene')
        t.click('[data-tab=settings]')
        assert t.is_disabled('#testKey') and t.input_value('#key')==''
        assert t.evaluate('probes.length')==0
        def test(k,state):
            t.fill('#key',k)
            assert t.inner_text('#accountName')=='—'
            t.click('#testKey')
            t.wait_for_selector('#keyPanel[data-state='+state+']')
        test('demo','verified')
        assert t.inner_text('#sparkBalance')=='12,345.123456789012345678'
        assert t.inner_text('#premiumSpark')=='125.8'
        assert t.inner_text('#accountName')=='Nova'
        assert t.inner_text('#planName')=='Unlimited Pro' and 'Active' in t.inner_text('#planStatus')
        assert t.evaluate('probes.length')==3
        t.click('#testKey');t.wait_for_selector('#account.ready')
        assert t.evaluate('probes.length')==6
        for width in (320,360,392,768):
            t.set_viewport_size({'width':width,'height':860})
            assert t.evaluate('document.body.scrollWidth<=innerWidth')
        test('none','verified')
        assert t.inner_text('#planName')=='No subscription' and t.inner_text('#sparkBalance')=='0'
        test('paused','verified')
        assert 'Inactive' in t.inner_text('#planStatus')
        test('partial','verified')
        assert t.inner_text('#sparkBalance')=='Unavailable'
        assert t.inner_text('#planName')=='Unlimited Pro'
        test('bad','invalid')
        assert 'never display' not in t.inner_text('body')
        test('limited','error')
        test('denied','error')
        t.fill('#key','slow');t.click('#testKey')
        test('demo','verified')
        t.wait_for_timeout(630)
        assert t.inner_text('#accountName')=='Nova'
        t.click('#clearKey')
        assert t.inner_text('#accountName')=='—' and t.input_value('#key')==''
        assert t.evaluate("probes.every(x=>x[1]==='GET')")
        t.click('#closeKey')
        assert t.input_value('#s0')=='Retain this scene'
        assert not errors,errors
        print('PASS · account settings, stale responses, precision, errors, refresh and reset', 'Android' if mobile else 'Docker')
        t.close()
    browser.close()
