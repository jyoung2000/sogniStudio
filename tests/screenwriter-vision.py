"""Exercise WebView and browser vision requests with generated test data, offline."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page()

    def offline(route):
        filename = route.request.url.split('/')[-1]
        if filename in ('transport.js', 'screenwriter.js'):
            route.fulfill(path=root / filename, content_type='application/javascript')
        elif filename == '':
            route.fulfill(body='<!doctype html><title>Vision test</title>', content_type='text/html')
        else:
            route.abort()

    page.route('**/*', offline)
    page.goto('https://takechain.test/')
    result = page.evaluate("""async () => {
        const {enhancePersona,writeShots} = await import('./screenwriter.js')
        const calls = []
        const reply = JSON.stringify({choices:[{message:{content:JSON.stringify({
            description:'Test character.',shots:['Follow @image1.']
        })}}]})
        window.fetch = async (url, req) => {
            const body = new TextDecoder().decode(req.body)
            calls.push({url,body,key:req.headers['api-key']})
            return new Response(reply)
        }
        await import('./transport.js')
        const canvas = document.createElement('canvas')
        canvas.width = 2048
        canvas.height = 512
        const photo = new File([await new Promise(done => canvas.toBlob(done))], 'private.png', {type:'image/png'})
        const voice = new File(['private recording'], 'private.wav', {type:'audio/wav'})
        const profile = {name:'Character', description:'Hero', photos:[photo], sheet:photo, voice}
        const apiKey = 'mock-key'
        await enhancePersona({apiKey,profile,includePhotos:true})
        window.Takechain = {rest(id,url,method,key,mime,body){
            calls.push({url,body,key})
            window.tcResponse(id,200,btoa(reply))
        }}
        const input = {apiKey,shots:['Use @image1'],personas:[profile],assets:[
            {tag:'@image1',kind:'image',role:'Portrait',file:photo},
            {tag:'@audio1',kind:'audio',role:'Voice',file:voice}
        ]}
        await writeShots({...input,includePhotos:true})
        await writeShots(input)
        const summary = []
        for (const {url,body,key} of calls) {
            if (key !== apiKey || /private[.]png|private[.]wav|private recording|audio\\/wav/.test(body)) throw Error('Unexpected request')
            const {content} = JSON.parse(body).messages[1]
            const sizes = []
            if (Array.isArray(content)) {
                for (const item of content.filter(x => x.type === 'image_url')) {
                    if (!item.image_url.url.startsWith('data:image/jpeg;base64,')) throw Error('Bad format')
                    const img = new Image()
                    img.src = item.image_url.url
                    await img.decode()
                    sizes.push([img.width,img.height])
                }
            }
            summary.push([url,sizes])
        }
        return summary
    }""")
    assert result == [
        ['/sogni/v1/chat/completions', [[1024,256],[1024,256]]],
        ['https://api.sogni.ai/v1/chat/completions', [[1024,256]]],
        ['https://api.sogni.ai/v1/chat/completions', []],
    ], result
    browser.close()
    print('PASS · Screenwriter photo opt-in, metadata handling and adapter routing')
