"""Offline H3 timeline cuts against the real WebAssembly worker and native FFmpeg."""
import base64
import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import subprocess
import tempfile
from threading import Thread
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FFMPEG = os.getenv('FFMPEG', 'ffmpeg')


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == '/':
            mime, data = 'text/html', b'<!doctype html><input type="file">'
        elif self.path in ('/sourcecuts.js','/slice.js','/ffmpeg-core.js','/ffmpeg-core.wasm'):
            mime = 'application/wasm' if self.path.endswith('.wasm') else 'text/javascript'
            data = ((ROOT if self.path == '/sourcecuts.js' else ROOT/'web') / self.path[1:]).read_bytes()
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


def ffmpeg(*args):
    return subprocess.check_output([FFMPEG, '-nostdin', '-loglevel', 'error', *args])


def verify(path, seconds, *, silent=False):
    info = json.loads(subprocess.check_output(['ffprobe', '-loglevel', 'error', '-show_format',
                                                '-show_streams', '-of', 'json', path]))
    assert float(info['format']['duration']) == seconds
    assert 'location' not in info['format']['tags']
    tracks = info['streams']
    assert [t['codec_name'] for t in tracks] == (['h264'] if silent else ['h264', 'aac'])
    assert all(float(t['duration']) == seconds for t in tracks)
    video = tracks[0]
    assert int(video['nb_frames']) == seconds*24 and video['r_frame_rate'] == '24/1'
    assert (video['width'],video['height']) == ((720,1280) if silent else (96,54))
    if not silent:
        assert tracks[1]['sample_rate'] == '48000'
        # Read each frame as a single red/green/blue pixel. The transition
        # at 9:45 must fall on the correct frame even between source keyframes.
        frames = ffmpeg('-i',path,'-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo','-')
        assert len(frames) == seconds*24*3
        for i in range(seconds*24):
            r,g,b = frames[i*3:i*3+3]
            assert (r>200 and g<30) if seconds==8 and i<48 else (g>200 and r<30), (seconds,i,r,g,b)


def exercise(url, tmp):
    long = tmp/'ten-minutes.mp4'
    silent = tmp/'portrait.mp4'
    ffmpeg('-f','lavfi','-i',"color=red:size=96x54:rate=24,drawbox=color=lime:t=fill:enable='gte(t,585)'",
           '-f','lavfi','-i','sine=frequency=440:sample_rate=8000',
           '-threads','1','-c:v','libx264','-preset','ultrafast','-g','200','-sc_threshold','0',
           '-c:a','aac','-b:a','24k','-metadata','location=+29.0000-087.0000/','-t','600',long)
    ffmpeg('-f','lavfi','-i','color=blue:size=900x1600:rate=6','-threads','1',
           '-c:v','libx264','-preset','ultrafast','-t','4.6',silent)
    cases = [(long,585,15),(long,583,8),(silent,0,5)]
    # Exercise the same arguments on the Docker worker's runtime.
    for source,start,seconds in cases:
        output = tmp/f'native-{seconds}.mp4'
        subprocess.run(['node','-e',"""
            const {sliceArgs,verifySlice}=require('./web/slice.js')
            const [ff,input,start,seconds,output]=process.argv.slice(1)
            require('node:child_process').execFileSync(ff,sliceArgs(input,+start,+seconds,output))
            const bytes=require('node:fs').readFileSync(output)
            verifySlice(bytes,+seconds)
            const assert=require('node:assert/strict')
            assert.throws(()=>verifySlice(bytes,+seconds+1),/Incomplete/)
            assert.throws(()=>verifySlice(bytes.subarray(0,50),+seconds),/Incomplete/)
            assert.throws(()=>sliceArgs(input,0,16,output))
        """,FFMPEG,source,str(start),str(seconds),output],cwd=ROOT,check=True)
        verify(output,seconds,silent=source==silent)

    with sync_playwright() as runner:
        browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox'])
        page = browser.new_page()
        page.goto(url)
        page.evaluate("""async () => {
          window.workers=0
          window.Worker=class extends Worker {
            constructor(url){super(url);workers++}
            terminate(){super.terminate();workers--}
          }
          window.cut=async ([start,seconds])=>{
            const {cutReference}=await import('/sourcecuts.js')
            const item=await cutReference(document.querySelector('input').files[0],start,seconds)
            if(!(item instanceof File)||item.type!=='video/mp4')throw Error('Wrong reference type')
            const reader=new FileReader()
            return await new Promise(ok=>{
              reader.onload=()=>ok(reader.result.split(',')[1])
              reader.readAsDataURL(item)
            })
          }
        }""")
        for source,start,seconds in cases:
            page.set_input_files('input',source)
            output=tmp/f'wasm-{seconds}.mp4'
            output.write_bytes(base64.b64decode(page.evaluate('args=>cut(args)',[start,seconds])))
            verify(output,seconds,silent=source==silent)
            assert page.evaluate('workers')==0
        for start,seconds in [(0,16),(0,8),(-1,5)]:
            # The 4.6s silent source cannot supply an 8s shot.
            assert page.evaluate('args=>cut(args).then(()=>false,()=>true)',[start,seconds])
            assert page.evaluate('workers')==0
        browser.close()


with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(('127.0.0.1',0),Handler) as server:
    Thread(target=server.serve_forever,daemon=True).start()
    try:
        exercise('http://127.0.0.1:%s/'%server.server_port,Path(tmp))
    finally:
        server.shutdown()
print('PASS · Native and WebAssembly cuts, 10-minute seek, exact 24 fps, audio, silent portrait, invalid ranges and worker release')
