"""Restore actual reference bytes from another saved job, across reloads."""
import base64
import json
import os
from pathlib import Path
import struct
import subprocess
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
import zlib

from playwright.sync_api import expect, sync_playwright
from reuse import ANDROID, DOCKER, STORAGE

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / 'web'

# Only the selected job has lost its first two inputs. Another copy of the
# same image can still be available at a different UID and index.
DOCKER_LOSS = """
const dockerFetch=window.fetch
window.fetch=(url,init)=>{
 if(typeof url==='string' && url.startsWith('/input/')){
  const [,,uid,index]=url.split('/')
  if(uid===sessionStorage.damagedJob && index!=='2')return Promise.resolve(new Response(null,{status:404}))
 }
 return dockerFetch(url,init)
}
"""


def image(name, color):
    # Uncompressed pixels give all the fixtures identical sizes, including
    # unrelated references with the exact same filenames and dimensions.
    def chunk(kind, data):
        return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))

    header = struct.pack('>IIBBBBB', 32, 32, 8, 2, 0, 0, 0)
    pixels = (b'\0' + bytes(color) * 32) * 32
    png = (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) +
           chunk(b'IDAT', zlib.compress(pixels, 0)) + chunk(b'IEND', b''))
    return {'name': name, 'mimeType': 'image/png', 'buffer': png}


def exercise(page, bundle, mobile):
    errors = []

    def serve(route):
        url = urlsplit(route.request.url)
        asset = WEB / (url.path.lstrip('/') or 'index.html')
        if url.netloc == 'studio.test' and route.request.method == 'GET':
            if url.path == '/app.js':
                return route.fulfill(path=bundle, content_type='application/javascript')
            if asset.parent == WEB and asset.is_file():
                return route.fulfill(path=asset)
        errors.append(route.request.url)
        route.abort()

    page.route('**/*', serve)
    page.on('pageerror', lambda error: errors.append(str(error)))
    page.on('websocket', lambda socket: errors.append(socket.url))
    page.on('dialog', lambda dialog: dialog.accept())
    page.on('console', lambda msg: errors.append(msg.text) if msg.text.startswith('Unexpected') else None)
    page.add_init_script(STORAGE + (ANDROID if mobile else DOCKER + DOCKER_LOSS))
    page.set_default_timeout(6000)
    page.goto('https://studio.test/')
    click, loc = page.click, page.locator
    originals = [image('scene.png', (1, 40, 90)), image('subject.png', (75, 100, 10)),
                 image('background.png', (200, 45, 130))]
    decoys = [image(f['name'], (25, 10, i)) for i, f in enumerate(originals)]
    copies = [dict(originals[1], name='renamed.png'), dict(originals[0], name='other.png')]
    assert len({len(f['buffer']) for f in originals + decoys + copies}) == 1
    prompt = 'Keep @image2 in @image1, with colors from @image3'
    for count, (text, files) in enumerate([(prompt, originals), ('Unrelated', decoys), ('Donor', copies)], 1):
        expect(loc('#add')).to_be_enabled()
        click('#choices [data-medium=image]')
        page.select_option('#workflow', 'Reference to image')
        page.set_input_files('#refs', files)
        expect(loc('.asset')).to_have_count(len(files))
        page.fill('#s0', text)
        click('#add')
        expect(loc('#queue .job')).to_have_count(count)
        page.reload()

    page.evaluate("""()=>queue(rows=>{
      for(const row of rows)Object.assign(row,{state:'Done',completed:1,finished:Date.now()})
      sessionStorage.damagedJob=rows[0].uid
      if(window.Takechain)for(const ref of rows[0].refs.slice(0,2))delete ref.file
    })""")

    def restore(count):
        page.reload()
        expect(loc('#add')).to_be_enabled()
        click('[data-tab=history]')
        page.fill('#query', 'Keep @image2')
        click('#historyList .record button.primary')
        expect(loc('#s0')).to_have_value(prompt)
        expect(loc('#queue .job')).to_have_count(count)
        assert json.loads(page.input_value('#options'))['contextImages'] == ['@image1', '@image2', '@image3']

    restore(3)
    expect(loc('#missingInputs input')).to_have_count(0)
    expect(loc('.asset .tag')).to_have_text(['@image1', '@image2', '@image3'])
    click('#add')
    expect(loc('#queue .job')).to_have_count(4)
    restored = page.evaluate("""async()=>Promise.all((await queue())[3].refs.map(async ref=>({
      tag:ref.tag, bytes:btoa(String.fromCharCode(...new Uint8Array(await ref.file.arrayBuffer())))
    })))""")
    assert restored == [{'tag': '@image' + str(n), 'bytes': base64.b64encode(f['buffer']).decode()}
                        for n, f in enumerate(originals, 1)]

    # Remove the new copy and replace the donor bytes while retaining its
    # metadata. Neither the stale key nor matching names/sizes prove identity.
    page.evaluate("""()=>queue(rows=>{
      rows.pop()
      rows[2].refs.forEach((ref,i)=>ref.file=rows[1].refs[i].file)
    })""")
    restore(3)
    expect(loc('#missingInputs input')).to_have_count(2)
    expect(loc('.asset .tag')).to_have_text('@image3')
    assert not errors, errors


with TemporaryDirectory() as tmp, sync_playwright() as pw:
    bundle = Path(tmp) / 'app.js'
    subprocess.run(['node_modules/.bin/esbuild', 'client.js', '--bundle',
                    '--alias:@sogni-ai/sogni-client=./tests/mockclient.js', '--outfile=' + str(bundle)],
                   cwd=ROOT, check=True)
    browser = pw.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    for mobile in (True, False):
        page = browser.new_page(viewport={'width': 390 if mobile else 1200, 'height': 850},
                                has_touch=mobile, service_workers='block')
        exercise(page, bundle, mobile)
        page.close()
    browser.close()
print('PASS · Android and Docker exact reference recovery, original order and filename collision rejection')
