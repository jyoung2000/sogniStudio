"""Open the actual workflow and model pickers with pointer and touch events."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1] / 'web'


class Fixture(SimpleHTTPRequestHandler):
    def log_message(self,*args):
        pass


def exercise(browser, url, android, touch, widths, legacy=False):
    page = browser.new_page(viewport={'width': widths[0], 'height': 880}, has_touch=touch,
                            is_mobile=android, service_workers='block')
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.set_default_timeout(6500)
    if android:
        page.add_init_script("""window.Takechain={loadApiKey:()=>'',archive:()=>'{"enabled":false,"items":[]}'}""")
    if legacy:
        page.add_init_script("CSS.supports=()=>false;HTMLSelectElement.prototype.showPicker=undefined")

    def route(r):
        if not r.request.url.startswith(url):
            return r.abort()
        path = r.request.url[len(url):]
        if path == 'status':
            return r.fulfill(json={'running':False,'jobs':[],'message':'Ready','unlimitedOnly':True,'unlimitedLocked':True})
        if path == 'archive/status':
            return r.fulfill(json={'enabled':False,'items':[]})
        return r.continue_()

    page.route('**/*', route)
    page.goto(url)
    loc = page.locator
    expect(loc('#add')).to_be_enabled(timeout=15000)

    def press(sel):
        target = loc(sel).first
        if touch:
            target.tap()
        else:
            target.click()

    def pick(sel, choice, by_label):
        menu = loc(sel)
        expect(menu).to_be_enabled()
        assert menu.evaluate("s=>s.options.length>1"),(sel,errors)
        press(f'label[for="{sel[1:]}"]' if by_label else sel)
        if legacy and by_label:
            loc('dialog.workflowChoices').get_by_role('button',name=choice,exact=True).tap()
            expect(menu).to_have_value(choice)
            return
        if menu.evaluate("s=>CSS.supports('selector(:open)')"):
            page.wait_for_function("id=>document.querySelector(id).matches(':open')",arg=sel,timeout=3000)
        if menu.evaluate("s=>getComputedStyle(s).appearance==='base-select'"):
            opt=sel+' option[value="'+choice+'"]'
            expect(loc(opt)).to_be_visible(timeout=3000)
            press(opt)
        else:
            # System dialogs live outside headless Chromium's DOM.
            expect(menu).to_be_focused()
            page.keyboard.press('Escape')
            menu.select_option(choice)
        expect(menu).to_have_value(choice)

    try:
        for index,w in enumerate(widths):
            page.set_viewport_size({'width':w,'height':880})
            # Exercise label and control hit targets across sizes. A focused
            # select does not guarantee its list has opened.
            by_label = index % 2 == 0
            pick('#workflow','Text to video',by_label)
            press('#activeModel>label' if not android and w>=760 and by_label else '#browseModel')
            expect(loc('#models')).to_be_visible()
            expect(loc('#modelWorkflow')).to_have_value('Text to video')
            expect(loc('#modelList .modelEntry').first).to_be_visible()
            pick('#modelWorkflow','Reference to video',by_label)
            press('#modelList .modelEntry')
            expect(loc('#create')).to_be_visible()
            expect(loc('#workflow')).to_have_value('Reference to video')
            press('nav [data-tab=models]')
            expect(loc('#models')).to_be_visible()
            press('#backCreate')
            expect(loc('#create')).to_be_visible()
            if not touch and index==0:
                loc('#workflow').press('Space')
                expect(loc('#workflow option').first).to_be_visible()
                page.keyboard.press('Escape')
                loc('#browseModel').press('Enter')
                expect(loc('#models')).to_be_visible()
                loc('#backCreate').press('Enter')
            assert page.evaluate('document.documentElement.scrollWidth<=innerWidth'),w
            assert not errors,errors
    except Exception as error:
        raise AssertionError((android,touch,w,legacy,errors)) from error
    finally:
        page.context.close()


with ThreadingHTTPServer(('127.0.0.1',0), partial(Fixture,directory=str(ROOT))) as server, sync_playwright() as pw:
    Thread(target=server.serve_forever,daemon=True).start()
    url='http://127.0.0.1:%d/' % server.server_port
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    try:
        exercise(browser,url,False,False,[1366,1024,760,390])
        exercise(browser,url,True,True,[390,320,800])
        exercise(browser,url,False,True,[800])
        exercise(browser,url,True,True,[390,320],legacy=True)
    finally:
        browser.close()
        server.shutdown()
print('PASS desktop, tablet and Android workflow and model navigation')
