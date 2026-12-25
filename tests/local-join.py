"""Offline Gallery editing in the production browser bundle and worker."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from threading import Thread
from playwright.sync_api import expect, sync_playwright

web = Path(__file__).resolve().parents[1]/'web'


class Handler(SimpleHTTPRequestHandler):
    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (ConnectionResetError, BrokenPipeError):
            pass  # Canceling an export terminates the worker's WASM download.

    def log_message(self, *args):
        pass


with TemporaryDirectory() as tmp, sync_playwright() as p:
    root = Path(tmp)
    for i, color, size, rate, frames in [(10, 'red', '144x96', 24, 31), (2, 'lime', '96x144', 30, 45)]:
        subprocess.run([os.environ.get('FFMPEG', 'ffmpeg'), '-v', 'error', '-f', 'lavfi', '-i',
                        f'color={color}:s={size}:r={rate}', '-frames:v', str(frames),
                        '-threads', '1', '-c:v', 'libx264', root/f'part{i}.mp4'], check=True)
    server = ThreadingHTTPServer(('127.0.0.1', 0), partial(Handler, directory=web))
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox','--no-proxy-server'])
    try:
        page = browser.new_page(viewport={'width': 360, 'height': 760})
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('https://**', lambda r: r.abort())
        page.add_init_script("window.Takechain={loadApiKey:()=>'',archive:()=>'{\"enabled\":false,\"items\":[]}',start(){},write(){},finish(){}}")
        page.goto(f'http://127.0.0.1:{server.server_port}/')
        expect(page.locator('#add')).to_be_enabled()
        page.click('[data-tab=gallery]')
        page.set_input_files('#local', [root/'part10.mp4',root/'part2.mp4'])
        expect(page.locator('#localOrder li').first).to_contain_text('part2.mp4')
        page.get_by_role('button', name='Move earlier · part10.mp4').click()
        expect(page.locator('#localOrder li').first).to_contain_text('part10.mp4')
        expect(page.locator('#localStatus')).to_contain_text('0:02.79')
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        page.click('#join')
        page.click('#stopJoin')
        expect(page.locator('#localStatus')).to_contain_text('canceled')
        page.click('#join')
        try:
            expect(page.locator('#localStatus')).to_contain_text('Saved to', timeout=60000)
        except AssertionError:
            print(errors, page.inner_text('#localStatus'))
            raise
        page.click('#preview .joinInspector summary')
        for button, frame in [('Last frame',30), ('First frame',31)]:
            page.get_by_role('button', name=button, exact=True).click()
            now=page.locator('#preview video').evaluate('v=>v.currentTime')
            assert abs(now-(frame+.5)/24)<.001, now
        with page.expect_download() as dl:
            page.evaluate("""()=>{const a=document.createElement('a')
              a.download='movie.mp4';a.href=document.querySelector('#preview video').src;a.click()}""")
        movie = root/'movie.mp4'
        dl.value.save_as(movie)
        tracks = json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',movie]))['streams']
        assert (tracks[0]['width'],tracks[0]['height'],tracks[0]['nb_frames']) == (144,96,'67')
        assert tracks[1]['codec_name']=='aac'
        assert all(abs(float(t['duration'])-67/24)<.03 for t in tracks)
        colors=subprocess.check_output(['ffmpeg','-v','error','-i',movie,'-vf','crop=8:8,scale=1:1','-pix_fmt','rgb24','-f','rawvideo','-'])
        assert len(colors)==201
        assert all(colors[i*3+(i>=31)]>210 for i in range(67))
        assert not errors, errors
        print('PASS · natural clip order, manual reordering, cancellation, mixed sizes, rates and fractional durations')
        if os.getenv('TAKECHAIN_LONG_TEST'):
            for i,color in enumerate(['red','blue']):
                subprocess.run([os.environ.get('FFMPEG','ffmpeg'),'-v','error','-f','lavfi','-i',
                                f'color={color}:s=96x64:r=24','-t','600','-threads','1','-c:v','libx264',
                                root/f'long{i}.mp4'], check=True)
            page.set_input_files('#local',[root/'long0.mp4',root/'long1.mp4'])
            expect(page.locator('#localStatus')).to_contain_text('20:00.00')
            page.click('#join')
            expect(page.locator('#localStatus')).to_contain_text('Saved to', timeout=420000)
            with page.expect_download() as dl:
                page.evaluate('''()=>{const a=document.createElement('a')
                 a.download='long.mp4';a.href=document.querySelector('#preview video').src;a.click()}''')
            movie=root/'long.mp4'
            dl.value.save_as(movie)
            tracks=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',movie]))['streams']
            assert tracks[0]['nb_frames']=='28800', tracks
            assert all(abs(float(t['duration'])-1200)<.03 for t in tracks)
            print('PASS · two 10-minute files, 28,800 frames and 20 minutes of aligned video and audio')
    finally:
        browser.close()
        server.shutdown()
