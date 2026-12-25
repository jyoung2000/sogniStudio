"""Offline reverse engineering through Chromium, the actual FFmpeg worker and mock Sogni."""
import json
import os
import subprocess
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/':
            mime, data = 'text/html', b'<!doctype html><input type="file">'
        elif self.path in ('/reverse-engine.js', '/remake.mjs', '/screenwriter.js', '/content-filter.mjs', '/engine.mjs', '/continuity.mjs','/h3.mjs', '/storyboard.mjs'):
            mime, data = 'text/javascript', (ROOT/self.path[1:]).read_bytes()
        elif self.path in ('/reverse-frames.js', '/ffmpeg-core.js', '/ffmpeg-core.wasm'):
            mime = 'application/wasm' if self.path.endswith('.wasm') else 'text/javascript'
            data = (ROOT/'web'/self.path[1:]).read_bytes()
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def mp4(path, video, seconds):
    subprocess.run([os.environ.get('FFMPEG', 'ffmpeg'), '-loglevel', 'error',
                    '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', 'sine=sample_rate=8000',
                    '-t', str(seconds), '-c:v', 'libx264', '-threads', '1', '-fps_mode', 'vfr',
                    '-metadata', 'title=private-metadata', '-c:a', 'aac', '-b:a', '16k', path], check=True)


def exercise(page, tmp):
    clip = tmp/'private-source.mp4'
    mp4(clip, "color=red:size=96x64:rate=12,drawbox=color=lime:t=fill:enable='gte(t,4)',"
              "select='not(mod(n,3)) + not(mod(n,2))'", 9)
    info = subprocess.check_output(['ffprobe', '-loglevel', 'error', '-select_streams', 'v:0',
                                    '-show_frames', '-show_entries', 'frame=pts_time', '-of', 'json', clip])
    expected = [float(f['pts_time']) for f in json.loads(info)['frames'] if 2 <= float(f['pts_time']) < 7]
    assert len(expected) == 40, expected
    page.set_input_files('input', clip)
    page.evaluate("""async () => {
        const {reverseEngineer,estimateReverse} = await import('./reverse-engine.js')
        const asset = () => document.querySelector('input').files[0]
        window.assert = (ok,what) => {if(!ok) throw Error(what)}
        window.rejects = async (fn,pattern) => {
            try {await fn()} catch(e) {if(pattern.test(String(e)))return; throw e}
            throw Error('Expected rejection '+pattern)
        }
        window.requests=[]
        window.workers=0
        window.Worker=class extends Worker {
            constructor(url){super(url);workers++}
            terminate(){super.terminate();workers--}
        }
        window.fail = ''
        window.fetch = async (url,{headers,body,signal}) => {
            assert(url==='https://api.sogni.ai/v1/chat/completions','unexpected endpoint')
            assert(headers['api-key']==='mock-key'&&!/mock-key|private[-.]|data:video|audio_url|blob:/.test(body),'sensitive data leaked')
            const payload=JSON.parse(body)
            const content=payload.messages[1].content
            const brief=JSON.parse(Array.isArray(content) ? content[0].text : content)
            const pictures=Array.isArray(content) ? content.filter(p=>p.type==='image_url') : []
            assert(payload.model==='writer' && !payload.sogni_tools && !payload.sogni_tool_execution,'unsafe tools')
            assert(brief.memory.prefer[0].text==='side lighting'&&brief.targetModel==='target'&&brief.direction==='Winter','missing model context')
            requests.push({brief,pictures})
            if(fail==='cancel') {
                controller.abort()
                assert(signal.aborted,'request did not receive signal')
                throw new DOMException('Canceled','AbortError')
            }
            const schema=payload.response_format.json_schema.schema.properties
            let result
            if (brief.ids) {
                assert(pictures.length===brief.ids.length && pictures.length<=16,'incorrect Director batch')
                assert(JSON.stringify(schema.observations.required)===JSON.stringify(brief.ids),'missing required observations')
                result={observations:Object.fromEntries(brief.ids.map(id=>[id,'Details for '+id]))}
                if(fail==='missing') delete result.observations[brief.ids.at(-1)]
            } else {
                const expected=brief.remake?Number(brief.remake.styleReference)+brief.remake.editedFrames.length:0
                assert(pictures.length===expected&&schema.draft.properties.shots.minItems===brief.plan.length,'incorrect writer plan')
                if(expected)assert(content[1].text.includes('Style reference only'),'style role lost')
                if(expected>1)assert(content[3].text.includes('shot 2 at 1 seconds'),'guide time lost')
                result={draft:{identity:'Blue hat',shots:brief.plan.map(s=>'Shot '+s.number)}}
                if(fail==='count') result.draft.shots.pop()
                if(fail==='tag') result.draft.shots[0]='Looks like @unknown'
            }
            return Response.json({choices:[{message:{content:JSON.stringify(result)}}]})
        }
        window.run = (overrides={}) => reverseEngineer({file:asset(),apiKey:'mock-key',model:'writer',targetModel:'target',
            memory:{prefer:[{text:'side lighting'}]}, direction:'Winter',mode:'frames',start:2,duration:5,...overrides})
        window.colors = async () => {
            const canvas=document.createElement('canvas')
            canvas.width=canvas.height=1
            const ctx=canvas.getContext('2d',{willReadFrequently:true})
            const colors=[]
            for(const pic of requests.flatMap(r=>r.pictures)) {
                const img=new Image()
                img.src=pic.image_url.url
                await img.decode()
                assert(img.width<=1024&&img.height<=1024,'image exceeds API limit')
                ctx.drawImage(img,0,0,1,1)
                const [r,g]=ctx.getImageData(0,0,1,1).data
                colors.push(r>175?'r':g>175?'g':'x')
            }
            return colors.join('')
        }
        assert(estimateReverse({media:'image'}).calls===2 && estimateReverse({media:'video',mode:'frames'}).calls===31,'wrong call estimate')
    }""")
    page.evaluate("""async (times) => {
        const stages=[]
        let quote
        const result=await run({confirmFrames:cost=>{quote=cost;return requests.length===0},onProgress:m=>stages.push(m)})
        assert(!workers && quote?.frames===40 && quote?.calls===4 && requests.length===4,'incorrect confirmation')
        assert(result.width===96&&result.height===64&&result.seconds>=9&&result.duration===5,'missing source metadata')
        assert(result.frames===40 && result.calls===4 && result.identity==='Blue hat' && result.shots[0]==='Shot 1','incorrect result')
        assert(requests.map(r=>r.pictures.length).join()==='16,16,8,0','incorrect batch sizes')
        const labels=result.notes.split('\\n')
        assert(requests.at(-1).brief.observations.join('\\n')===result.notes && labels.length===40,'missing writer observations')
        for(const [i,time] of times.entries()){
            assert(Math.abs(result.timestamps[i]-time)<.00001,'incorrect source seek time')
            const label=labels[i]
            assert(label.startsWith('F'+(i+1)+' · shot 1 · ') && label.endsWith('Details for F'+(i+1)),'wrong frame order')
            assert(Math.abs(parseFloat(label.split(' · ')[2])-time)<.0001,'incorrect frame PTS '+label)
        }
        const values=await colors()
        assert(values==='r'.repeat(16)+'g'.repeat(24),'wrong visual order '+values)
        assert(stages.some(s=>s.includes('Director')) && stages.at(-1).includes('Screenwriter'),'missing progress')
        requests.length=0
        await rejects(()=>run({confirmFrames:()=>false}), /AbortError/)
        const stop=new AbortController()
        await rejects(()=>run({signal:stop.signal,onProgress:m=>{if(m.includes('locally'))stop.abort()}}), /AbortError/)
        await rejects(()=>run({duration:16}), /15 seconds/)
        await rejects(()=>run({start:8}), /within the source/)
        assert(!workers && !requests.length,'spent requests on cancellation or invalid range')
    }""", expected)
    print('PASS · Variable frame rate, source offsets, all frames accounted for, local confirmation and cancellation')
    fast = tmp/'private-fast.mp4'
    mp4(fast, 'color=lime:size=96x64:rate=100', 5)
    page.set_input_files('input', fast)
    page.evaluate("""async () => {
        await rejects(()=>run({start:0}), /More than 480 frames/)
        assert(!requests.length&&!workers,'excess frames sent to Sogni')
    }""")
    # A short source can be rounded up for generation, but the vision
    # pass must only count and transmit real source frames.
    short = tmp/'private-short.mp4'
    mp4(short, 'color=red:size=96x64:rate=100', 4.8)
    page.set_input_files('input', short)
    page.evaluate("""async () => {
        let cost
        await rejects(()=>run({start:0,confirmFrames:quote=>{cost=quote;return false}}), /AbortError/)
        assert(cost.frames===480 && cost.calls===31 && !requests.length&&!workers,'wrong frame cap')
    }""")
    long = tmp/'private-long.mp4'
    mp4(long, "color=red:size=96x64:rate=1,drawbox=color=lime:t=fill:enable='gte(t,310)'", 610)
    page.set_input_files('input', long)
    page.evaluate("""async () => {
        const out=await run({mode:'sample',start:10,duration:600})
        assert(out.frames===120&&out.calls===9&&requests.length===9&&out.shots.length===40,'sample count')
        assert(out.timestamps[1]===17.5&&out.timestamps[118]===602.5,'sample times out of bounds')
        assert(await colors()==='r'.repeat(60)+'g'.repeat(60),'wrong sample source offset')
        requests.length=0
        await run({mode:'sample',start:2,duration:17})
        assert(requests.at(-1).brief.plan.map(s=>s.start+'+'+s.seconds).join()==='2+9,11+8','wrong balanced tail')
        assert(requests.at(-1).brief.sourceEnd===19,'incorrect source end')
    }""")
    print('PASS · Overflow stops before billing, 600-second sample and balanced shot plans')
    page.evaluate("""async () => {
        requests.length=0
        const canvas=document.createElement('canvas')
        canvas.width=2048;canvas.height=128
        const ctx=canvas.getContext("2d");ctx.fillStyle="blue";ctx.fillRect(0,0,canvas.width,canvas.height)
        const image=new File([await new Promise(done=>canvas.toBlob(done))],'private.png',{type:'image/png'})
        const out=await run({file:image})
        assert(out.frames===1 && out.media==='image' && !out.duration && !out.identity && out.calls===2,'incorrect image response')
        assert(await colors()==='x','unexpected pixels')
        assert(out.width===2048&&out.height===128&&out.palette[0]==='#0000ff','lost composition or palette')
        assert(requests.every(({brief})=>brief.composition.aspectRatio===16 &&
            brief.composition.grid3x3RowMajor.every(cell=>cell==='#0000ff')),'analysis missing from a pass')
        requests.length=0
        await run({file:image,attach:true,remake:true,preserve:['look','layout'],look:image})
        const still=requests.at(-1).brief
        assert(still.sourceAttached && still.remake.styleReference && still.remake.preserve.length===1,'style separation')
        requests.length=0
        await run({mode:'sample',start:2,duration:17,attach:true,remake:true,look:image,
          board:[{clip:1,frameIndex:24,file:image,caption:'Copper coat'}]})
        const shot=requests.at(-1).brief.remake.editedFrames[0]
        assert(shot.shot===2&&shot.movieTime===10&&shot.caption==='Copper coat','writer guide metadata')
        for(const [type,pattern] of [['missing',/observation/],['count',/incomplete/],['tag',/tag/],['cancel',/AbortError/]]){
            window.controller=new AbortController()
            fail=type
            requests.length=0
            await rejects(()=>run({file:image,signal:controller.signal}),pattern)
            assert(requests.length===(['missing','cancel'].includes(type)?1:2),'unexpected retry')
        }
    }""")
    print('PASS · Image sizing, model preferences, malformed observations and prompts rejected, cancellation reaches fetch')


with tempfile.TemporaryDirectory() as tmp, sync_playwright() as runner:
    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page()
    page.goto('http://127.0.0.1:%d/' % server.server_port)
    try:
        exercise(page, Path(tmp))
    finally:
        browser.close()
        server.shutdown()
