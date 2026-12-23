"""Exercise WebView and browser vision requests with generated test data, offline."""
import os
import base64
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page()

    def offline(route):
        filename = route.request.url.split('/')[-1]
        if filename in ('transport.js', 'screenwriter.js', 'content-filter.mjs', 'continuity.mjs'):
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
        await writeShots(input)
        await writeShots({...input,includePhotos:false})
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
    # Exercise actual in-browser seeking on a small 610-second clip.
    # The first half is red and the last half blue. No user media or key.
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp)/'private.webm'
        subprocess.run([os.environ.get('FFMPEG','ffmpeg'),'-loglevel','error',
            '-f','lavfi','-i','color=red:size=160x90:rate=2:duration=310',
            '-f','lavfi','-i','color=blue:size=160x90:rate=2:duration=300',
            '-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]',
            '-c:v','libvpx','-threads','1','-g','10','-pix_fmt','yuv420p',str(path)],check=True)
        source = base64.b64encode(path.read_bytes()).decode()
    video_result = page.evaluate("""async source => {
        const {writeShots} = await import('./screenwriter.js')
        const calls = []
        window.fetch = async (_,request) => {
            const body = JSON.parse(request.body)
            const content = body.messages[1].content
            if (/private|data:video|video_url|audio_url|blob:/.test(request.body)) throw Error('Unwanted data')
            const shots = JSON.parse(Array.isArray(content)?content[0].text:content).shots.map(()=>'By the sea.')
            calls.push(content)
            return Response.json({choices:[{message:{content:JSON.stringify({shots})}}]})
        }
        const file = new File([Uint8Array.from(atob(source),s=>s.charCodeAt(0))],'private.webm',{type:'video/webm'})
        const asset = {tag:'@video1',role:'Motion',kind:'video',file,seconds:610,timeline:true,start:10}
        const inputs = {apiKey:'mock-key',shots:['By the sea.',...Array(39).fill('')],durations:Array(40).fill(15),assets:[asset]}
        await writeShots({...inputs,includeVideoFrames:false})
        if (typeof calls[0]!=='string') throw Error('Ignored opt-out')
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 64
        const photo = new File([await new Promise(ok=>canvas.toBlob(ok))],'private.png',{type:'image/png'})
        const photos = Array.from({length:9},(_,i)=>({tag:'@image'+(i+1),kind:'image',file:photo,role:'Portrait'}))
        await writeShots({...inputs,assets:[asset,...photos]})
        await writeShots({...inputs,shots:['By the sea.'],assets:[{...asset,timeline:false}]})
        const frames = content=>content.filter(p=>p.type==='image_url')
        const sheets = frames(calls[1]).slice(9), colors=[]
        for (const part of sheets) {
            const image = new Image()
            image.src = part.image_url.url
            await image.decode()
            if (image.width!==320 || image.height!==180) throw Error('Wrong grid dimensions')
            const ctx = canvas.getContext('2d')
            ctx.drawImage(image,0,0,64,64)
            for (const y of [16,48]) for (const x of [16,48]) {
                const [red,green,blue] = ctx.getImageData(x,y,1,1).data
                colors.push(red>180?'red':blue>180?'blue':'missing')
            }
        }
        const labels = calls[1].filter(p=>p.type==='text').slice(10)
        if (!labels[0].text.includes('shot 1 at 17.50s') ||
            !labels.at(-1).text.includes('shot 40 at 602.50s')) throw Error('Incorrect source offsets')
        try { await writeShots({...inputs,assets:[{...asset,start:400}],includeVideoFrames:true}) }
        catch (e) { if(!e.message.includes('do not fit')) throw e }
        return [calls.length,frames(calls[1]).length,frames(calls[2]).length,colors]
    }""",source)
    assert video_result == [3,19,3,['red']*20+['blue']*20],video_result
    browser.close()
    print('PASS · Screenwriter default photo analysis and opt-out, metadata handling and adapter routing')
    print('PASS · Default video analysis, source offsets and 40 sampled frames with 9 attached photos')
