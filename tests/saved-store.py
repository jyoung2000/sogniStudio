"""Offline browser checks for saved prompts, styles and conflicting edits."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

module = Path(__file__).resolve().parents[1] / 'saved-store.js'


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/':
            mime, body = 'text/html', b'<!doctype html><title>Saved library test</title>'
        elif self.path == '/saved-store.js':
            mime, body = 'application/javascript', module.read_bytes()
        else:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def exercise(browser, url):
    context = browser.new_context()
    first, second = context.new_page(), context.new_page()
    for page in [first, second]:
        page.goto(url)
        page.evaluate("async () => {window.lib = await import('./saved-store.js')}")
    prompt = first.evaluate(r"""async () => {
        const style={preset:'film',strength:'Bold',notes:'  Grain\n\t Texture  ',apiKey:'private'}
        const payload={media:'video',identity:'\t@Nova\n  ',duration:180,style,
            shots:['  sunrise\n    over water  ',...Array(11).fill('')],
            image:new File(['private'],'photo.png'),personas:[{voice:new Blob(['private'])}]}
        const pending=lib.saveEntry({kind:'prompt', name:'   Dawn   ',payload,key:'private'})
        // Capture the original draft, even if the user edits it while saving.
        payload.shots[0]='later edit'
        return pending
    }""")
    style = {'preset': 'film', 'strength': 'Bold', 'notes': '  Grain\n\t Texture  '}
    assert set(prompt) == {'id','kind','name','payload','revision','pinned','updated'}
    assert prompt['name'] == 'Dawn' and prompt['revision'] == 1 and not prompt['pinned']
    assert prompt['payload'] == {'media':'video','duration':180,'identity':'\t@Nova\n  ',
                                 'shots':['  sunrise\n    over water  '] + ['']*11,'style':style}
    assert second.evaluate("lib.listSaved('prompt')") == [prompt]
    saved_style = second.evaluate("""style=>lib.saveEntry({
        kind:'style',name:'dAwN',payload:{...style,token:'private',photo:new Blob(['private'])}
    })""", style)
    assert saved_style['payload'] == style
    assert first.evaluate("lib.listSaved('style')") == [saved_style]
    raw = first.evaluate("""()=>new Promise((ok,no)=>{
        const open=indexedDB.open('TakechainSaved')
        open.onsuccess=()=>{
            const db=open.result
            const read=db.transaction('entries').objectStore('entries').getAll()
            read.onsuccess=()=>{db.close();ok(read.result)}
            read.onerror=()=>no(read.error)
        }
        open.onerror=()=>no(open.error)
    })""")
    for item in raw:
        expected = prompt if item['kind']=='prompt' else saved_style
        assert item.pop('nameKey') == 'dawn' and item == expected

    first.evaluate("""async prompt=>{
        async function rejects(promise,part) {
            try {await promise} catch(error) {
                if(error instanceof Error&&error.message.includes(part))return
                throw error
            }
            throw Error('Expected rejection for '+part)
        }
        const base={kind:'prompt',name:'Other',payload:prompt.payload}
        for(const name of ['   ','A'.repeat(81)])await rejects(lib.saveEntry({...base,name}),'name')
        await rejects(lib.saveEntry({...base,name:'  DAWN  '}),'already exists')
        await rejects(lib.listSaved('invalid'),'library')
        for(const shots of [[],['   ',''],[42],['valid',new Blob()],Array(13).fill('shot')])
            await rejects(lib.saveEntry({...base,payload:{media:'video',shots}}),'prompt')
        for(const duration of [4,181,10.5,'60'])
            await rejects(lib.saveEntry({...base,payload:{...prompt.payload,duration}}),'seconds')
        await rejects(lib.saveEntry({...base,payload:{...prompt.payload,identity:{}}}),'text')
        await rejects(lib.saveEntry({...base,kind:'style',payload:{...prompt.payload.style,notes:new Blob()}}),'style')
        await rejects(lib.saveEntry({...base,id:prompt.id}),'another tab')
        await rejects(lib.deleteEntry({...prompt,kind:'style'}),'another tab')
    }""", prompt)

    pinned = first.evaluate("p=>lib.setPinned({...p,name:'ignore',payload:{}},true)", prompt)
    assert pinned == {**prompt,'pinned':True,'revision':2,'updated':pinned['updated']}
    assert pinned['updated'] > prompt['updated']
    for action in ('lib.saveEntry(p)', 'lib.setPinned(p,false)', 'lib.deleteEntry(p)'):
        error = second.evaluate("async p=>{try{await "+action+"}catch(e){return e.message}}", prompt)
        assert 'another tab' in error
    newer = second.evaluate("""()=>lib.saveEntry({kind:'prompt',name:'Sunset',
        payload:{media:'image',shots:['A wide shot']}})""")
    assert first.evaluate("lib.listSaved('prompt')") == [pinned,newer]
    second.evaluate("""async p=>{
        try{await lib.saveEntry({...p,name:'Sunset'})}
        catch(e){if(e.message.includes('already exists'))return;throw e}
        throw Error('Rename must reject duplicates')
    }""", pinned)
    edited = second.evaluate("p=>lib.saveEntry({...p,name:'DAWN',pinned:undefined})",pinned)
    assert edited['pinned'] and edited['revision'] == 3 and edited['name']=='DAWN'
    results = first.evaluate("""async p=>{
        const results=await Promise.allSettled([lib.setPinned(p,false),lib.saveEntry({...p,name:'Other'})])
        return results.map(r=>r.status)
    }""",edited)
    assert sorted(results) == ['fulfilled','rejected']
    latest, older = second.evaluate("lib.listSaved('prompt')")
    assert older == newer and latest['revision']==4 and latest['updated']>newer['updated']
    assert first.evaluate("p=>lib.deleteEntry(p)",latest) == latest
    assert second.evaluate("p=>lib.saveEntry(p).catch(e=>e.message)",latest).find('another tab')>=0
    first.reload()
    assert first.evaluate("async () => (await import('./saved-store.js')).listSaved('prompt')") == [newer]
    assert second.evaluate("lib.listSaved('style')") == [saved_style]
    context.close()


with ThreadingHTTPServer(('127.0.0.1',0), Handler) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        with sync_playwright() as runner:
            browser=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
            exercise(browser,'http://127.0.0.1:%d/' % server.server_port)
            browser.close()
    finally:
        server.shutdown()
print('PASS · Saved prompts and styles, exact text, validation, local persistence, pin order and stale-tab protection')
