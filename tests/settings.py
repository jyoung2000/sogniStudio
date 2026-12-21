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
         window.sentinel='dummy-for-settings-test'
         function respond(path,method,key){
          window.probes.push([path,method])
          const data={
           '/v2/account/me':{username:key===sentinel?'Saved user':key==='slow'?'Old user':'Nova'},
           '/v4/account/balance':{spark:{net:key==='none'?'0.000000':'12345.123456789012345678',premiumCredit:'125.8000'}},
           '/v1/subscriptions/status':{subscription:key==='none'?{active:false,status:'none'}:
            {active:key!=='paused',status:key==='paused'?'grace_period':'cancel_at_period_end',tier:'unlimited_pro',term:'monthly'}}
          }[path]
          const status=key==='bad'?401:key==='denied'?403:key==='limited'?429:key==='partial'&&path.includes('balance')?503:200
          return [status,JSON.stringify(status===200?{status:'success',data}:{error:'never display '+key})]
         }
         if(MOBILE){
          // A synchronous Android bridge, persisting only a mock marker across reloads.
          window.Takechain={
           saveApiKey(key){
            sessionStorage.setItem('mockKeystore',key===sentinel?'verified':'unexpected')
            return true
           },
           loadApiKey(){
            const marker=sessionStorage.getItem('mockKeystore')
            return marker==='verified'?sentinel:marker?'bad':''
           },
           forgetApiKey(){sessionStorage.removeItem('mockKeystore');return true},
           rest(id,url,method,key){
            const [code,text]=respond(new URL(url).pathname,method,key)
            setTimeout(()=>tcResponse(id,code,btoa(text)),key==='slow'?550:12)
          }}
         }else{
          window.savedRecord=async()=>{
           // Poll for the first save without creating an empty database ahead of the app.
           if(!(await indexedDB.databases()).some(db=>db.name==='TakechainPrivate'))return
           const db=await new Promise((ok,no)=>{
            const r=indexedDB.open('TakechainPrivate')
            r.onsuccess=()=>ok(r.result)
            r.onerror=()=>no(r.error)
           })
           try{
            const r=db.transaction('keys').objectStore('keys').get('sogni')
            return await new Promise((ok,no)=>{
             r.onsuccess=()=>ok(r.result)
             r.onerror=()=>no(r.error)
            })
           }finally{db.close()}
          }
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
        assert t.text_content('#modelPlan')=='Included in Unlimited Pro'
        t.click('#viewIncluded')
        assert t.is_checked('#includedOnly')
        assert t.locator('.modelEntry').count()>5
        assert t.locator('.modelEntry .planBadge:not([data-coverage=included])').count()==0
        assert 'Included in Unlimited Pro' in t.inner_text('#modelList')
        t.fill('#find','minimax-h3-fastvideo-omni-int8_r2v_turbo_2stage')
        assert t.locator('.modelEntry').count()==1
        t.fill('#find','happywan-prime')
        assert t.locator('.modelEntry').count()==0
        t.uncheck('#includedOnly')
        assert 'Premium Spark' in t.inner_text('#modelList')
        t.click('#backCreate')
        t.click('[data-tab=settings]')
        assert t.evaluate('probes.length')==3
        t.click('#testKey');t.wait_for_selector('#account.ready')
        assert t.evaluate('probes.length')==6
        for width in (320,360,392,768):
            t.set_viewport_size({'width':width,'height':860})
            assert t.evaluate('document.body.scrollWidth<=innerWidth')
        test('none','verified')
        assert t.text_content('#modelPlan')=='Unlimited eligible'
        assert t.inner_text('#planName')=='No subscription' and t.inner_text('#sparkBalance')=='0'
        test('paused','verified')
        assert 'Inactive' in t.inner_text('#planStatus')
        test('partial','verified')
        assert t.inner_text('#sparkBalance')=='Unavailable'
        assert t.inner_text('#planName')=='Unlimited Pro'
        test('bad','invalid')
        assert t.text_content('#modelPlan')=='Unlimited eligible'
        assert 'never display' not in t.inner_text('body')
        test('limited','error')
        test('denied','error')
        t.fill('#key','slow');t.click('#testKey')
        test('demo','verified')
        t.wait_for_timeout(630)
        assert t.inner_text('#accountName')=='Nova'
        t.click('#clearKey')
        assert t.text_content('#modelPlan')=='Unlimited eligible'
        assert t.inner_text('#accountName')=='—' and t.input_value('#key')==''
        assert t.evaluate("probes.every(x=>x[1]==='GET')")
        t.click('#closeKey')
        assert t.input_value('#s0')=='Retain this scene'
        assert not errors,errors
        print('PASS · account settings, stale responses, precision, errors, refresh and reset', 'Android' if mobile else 'Docker')

        def check_saved():
            if mobile:
                assert t.evaluate("sessionStorage.getItem('mockKeystore')==='verified'")
            else:
                assert t.evaluate("""async()=>{
                    const record=await savedRecord()
                    if(!record)return false
                    const {key,iv,ciphertext}=record
                    return key instanceof CryptoKey && key.type==='secret' && !key.extractable &&
                        iv.byteLength>0 && ciphertext.byteLength>sentinel.length &&
                        !JSON.stringify(record).includes(sentinel) &&
                        !new TextDecoder().decode(ciphertext).includes(sentinel)
                }""")
            assert t.evaluate("""![JSON.stringify(localStorage),JSON.stringify(sessionStorage),
                                   document.body.innerText].some(s=>s.includes(sentinel))""")

        def reload_saved():
            t.reload()
            t.wait_for_selector('#keyPanel[data-state=verified]',state='attached')
            assert t.evaluate('probes.length')==3
            t.click('[data-tab=settings]')
            assert t.input_value('#key')==''
            assert t.inner_text('#accountName')=='Saved user'
            assert t.inner_text('#planName')=='Unlimited Pro'
            check_saved()

        # Saving an untested key verifies it first, without clicking Test.
        t.click('[data-tab=settings]')
        before=t.evaluate('probes.length')
        t.fill('#key','dummy-for-settings-test')
        t.click('#saveKey')
        t.wait_for_selector('#keyPanel[data-state=verified]')
        assert t.evaluate('probes.length')==before+3
        t.wait_for_selector('#saveStatus:has-text("Saved.")')
        assert t.input_value('#key')==''
        check_saved()
        reload_saved()

        # A failed replacement must leave the working credential available.
        t.fill('#key','bad')
        t.click('#saveKey')
        t.wait_for_selector('#keyPanel[data-state=invalid]')
        check_saved()
        reload_saved()

        t.click('#clearKey')
        t.wait_for_selector('#saveStatus:has-text("removed")')
        assert t.evaluate("sessionStorage.getItem('mockKeystore')===null" if mobile else
                          "async()=>!(await savedRecord())")
        t.reload()
        t.wait_for_selector('#add:enabled')
        t.click('[data-tab=settings]')
        assert t.input_value('#key')=='' and t.inner_text('#accountName')=='—'
        assert t.evaluate('probes.length')==0
        assert not errors,errors
        print('PASS · save, automatic reload, failed replacement and forget', 'Android' if mobile else 'Docker')
        t.close()
    browser.close()
