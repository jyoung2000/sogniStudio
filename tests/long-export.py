"""Offline 10-minute WebAssembly export with real H.264, AAC and silent inputs."""
from array import array
from functools import partial
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import json
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from playwright.sync_api import sync_playwright


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def render(root, url, continuous=False):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox','--no-proxy-server'])
        page = browser.new_page()
        page.goto(url)
        duration = page.evaluate("""async continuous => {
            const inputs = await Promise.all([0, 1, 2].map(async i => (await fetch(i+'.mp4')).blob()))
            const worker = new Worker('render.js')
            const movie = await new Promise((resolve,reject) => {
                const id = setTimeout(() => reject(Error('Export timed out')),240000)
                worker.onmessage = ({data}) => {
                    if(data.status)return
                    clearTimeout(id)
                    if(data.error)reject(Error(data.error))
                    else resolve(data.data)
                }
                worker.onerror = e => reject(Error(e.message))
                const files = Array.from({length:continuous?4:40},(_,i) => inputs[i%3])
                worker.postMessage({files,continuous,offsets:continuous?[0,2,2,2]:[],durations:files.map(() => 15)})
            })
            worker.terminate()
            const link = document.querySelector('a')
            link.href = URL.createObjectURL(movie)
            const video = document.createElement('video')
            return new Promise((resolve,reject) => {
                video.onloadedmetadata = () => resolve(video.duration)
                video.onerror = () => reject(Error(video.error.message))
                video.src = link.href
            })
        }""",continuous)
        assert abs(duration - (60 if continuous else 600)) < 0.05, duration
        with page.expect_download() as pending:
            page.click('a')
        pending.value.save_as(root/('continuous.mp4' if continuous else 'joined.mp4'))
        browser.close()


def verify(movie,continuous=False):
    count = 4 if continuous else 40
    metadata = json.loads(subprocess.check_output(['ffprobe', '-v', 'error', '-show_streams',
                                                   '-of', 'json', movie]))
    streams = {s['codec_type']: s for s in metadata['streams']}
    assert int(streams['video']['nb_frames']) == count * 360
    for media, codec in [('video', 'h264'), ('audio', 'aac')]:
        assert streams[media]['codec_name'] == codec
        assert abs(float(streams[media]['duration']) - count*15) < 0.05
    # The first four frames of the next shot mix both sources in place.
    # No black frame, skipped time, or accumulated overlap.
    frames = subprocess.check_output(['ffmpeg','-loglevel','error','-ss','15','-i',movie,
        '-vf','scale=1:1','-frames:v','5','-pix_fmt','rgb24','-f','rawvideo','-'])
    if continuous:
        assert frames[1]>230 and frames[0]<20,frames
    else:
        assert len(frames)==15 and frames[0]>170 and 20<frames[1]<90
        assert frames[0]>frames[3]>frames[6]>frames[9]>frames[12] and frames[13]>230
    # Check the midpoint of every shot, including fallback silence on the green shots.
    ffmpeg = ['ffmpeg', '-v', 'error', '-i', movie]
    rgb = subprocess.check_output(ffmpeg + ['-map', '0:v', '-vf', 'fps=1/15,scale=1:1:flags=area',
                                             '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'])
    audio = array('h')
    audio.frombytes(subprocess.check_output(ffmpeg + ['-map', '0:a', '-ac', '1', '-ar', '4000',
                                                      '-f', 's16le', '-']))
    assert len(rgb) == count * 3
    if continuous:
        # Only the outgoing red shot has sound. Its tail bridges into the silent green one.
        assert max(map(abs,audio[60000:60060]))>800
        assert max(map(abs,audio[60500:61000]))<20
    for i in range(count):
        color = rgb[i*3:i*3+3]
        assert color[i%3] > 220 and sum(color) - color[i%3] < 20, (i, color)
        start = 4000 * (i*15 + 7)
        peak = max(map(abs, audio[start:start+4000]))
        assert (peak < 10 if i%3 == 1 else peak > 1000), (i, peak)


with TemporaryDirectory() as tmp:
    root = Path(tmp)
    for name in ['render.js', 'stitch.js', 'ffmpeg-core.js', 'ffmpeg-core.wasm']:
        shutil.copyfile(Path(__file__).resolve().parents[1]/'web'/name, root/name)
    (root/'index.html').write_text('<!doctype html><a download="joined.mp4">Save</a>')
    for i, color in enumerate(['red', 'lime', 'blue']):
        sound = [] if i == 1 else ['-f', 'lavfi', '-i', f'sine=f={440+i*110}:r=48000']
        subprocess.run(['ffmpeg', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i',
                        f'color=c={color}:s=160x96:r=24', *sound, '-t', '15.083',
                        '-c:v', 'libx264', '-c:a', 'aac', '-threads', '1', root/f'{i}.mp4'], check=True)
    with ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=str(root))) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        try:
            render(root, f'http://127.0.0.1:{server.server_port}/',True)
            verify(root/'continuous.mp4',True)
            print('PASS · continuous one-minute export, 1440 frames and audio transition')
            render(root, f'http://127.0.0.1:{server.server_port}/')
        finally:
            server.shutdown()
    verify(root/'joined.mp4')
print('PASS · 40-shot WebAssembly export, 600 seconds, 14,400 frames, ordered video and audio')
