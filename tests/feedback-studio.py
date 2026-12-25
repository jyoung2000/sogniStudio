"""Offline integration of the bundled client, saved prompts, feedback and writing."""
import json
import os
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

web = Path(__file__).resolve().parents[1] / 'web'
model = 'z_image_turbo_bf16'
original = 'Small boat, fine grain, warm light'
base = dict(model=model, mode='single', media='image', state='Done', ext='png',
            params={}, shots=[original], refs=[], completed=1, finished=1780000000000)
jobs = [dict(base, uid='result-'+str(i), output=str(i)+'.png', id=i) for i in (1, 2)]
calls = []
errors = []


def route(r):
    u = urlsplit(r.request.url)
    if u.netloc != 'studio.example':
        return r.abort()
    path = u.path
    if path == '/status':
        return r.fulfill(json={'running': False, 'message': 'Ready', 'jobs': jobs})
    if path == '/archive/status':
        return r.fulfill(json={'enabled': False, 'items': []})
    if path.startswith('/gallery/'):
        return r.fulfill(content_type='image/svg+xml', body='<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>')
    if path == '/sogni/v1/chat/completions':
        data = r.request.post_data_json
        calls.append(json.loads(data['messages'][1]['content']))
        return r.fulfill(json={'choices': [{'message': {'content': json.dumps({'shots': ['New boat at sunset']})}}]})
    if path.startswith('/sogni/'):
        parent = {'id': 'other-project', 'appSource': 'sogni-web', 'model': {'id': model, 'type': 'image'}}
        remote = [{'id': 'first', 'prompt': original, 'parentRequest': parent, 'status': 'jobCompleted'},
                  {'id': 'second', 'prompt': 'A different boat', 'parentRequest': parent, 'status': 'jobCompleted'}]
        data = {'/sogni/v1/account/me': {'walletAddress': '0x'+'1'*40},
                '/sogni/v1/jobs/list': {'jobs': remote},
                '/sogni/v1/creative-agent/workflows': {'workflows': []}}.get(path)
        return r.fulfill(status=200 if data else 404, json={'status': 'success', 'data': data})
    file = web / (path.lstrip('/') or 'index.html')
    if file.is_file():
        return r.fulfill(path=file)
    r.abort()


with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=os.environ.get('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page(viewport={'width': 360, 'height': 800})
    page.set_default_timeout(7000)
    page.route('**/*', route)
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('dialog', lambda d: d.accept())
    loc, click, fill = page.locator, page.click, page.fill
    page.goto('https://studio.example/')
    expect(loc('#add')).to_be_enabled()

    def key(value):
        click('#account')
        fill('#key', value)
        expect(loc('#learningShare')).to_be_enabled()
        click('#closeKey')

    key('test-user')
    click('[data-tab=history]')
    expect(loc('.record')).to_have_count(3)
    local = loc('.record').filter(has_text='Takechain').first
    local.locator('button:text-is("Save prompt")').click()
    fill('#savedName', 'Harbor scene')
    click('#saveEntry')
    expect(loc('#savedDialog')).not_to_be_visible()
    click('[data-tab=create]')
    click('#myPrompts')
    expect(loc('.savedGenerationCount')).to_contain_text('3')
    click('.savedGenerationCount')
    expect(loc('.savedGeneration')).to_have_count(3)
    expect(loc('.savedGeneration img')).to_have_count(2)
    preview = loc('.savedGeneration').filter(has=loc('img')).first
    up = preview.get_by_role('button', name='Thumbs up')
    up.click()
    expect(up).to_have_attribute('aria-pressed', 'true')
    preview.locator('.learningNote').click()
    preview.locator('textarea').fill('Keep the rim light')
    preview.get_by_text('Save note').click()
    preview.locator('.savedReuse').click()
    expect(loc('#s0')).to_have_value(original)
    expect(loc('#pick')).to_have_value(model)
    expect(loc('#output [aria-label="Thumbs up"][aria-pressed=true]')).to_have_count(1)

    def improve():
        before = len(calls)
        fill('#s0', 'A boat on the lake')
        if not page.is_visible('#ai'):
            click('#openWriter')
        click('#ai')
        expect(loc('#s0')).to_have_value('New boat at sunset')
        assert len(calls) == before + 1
        return calls[-1]

    assert improve()['memory']['prefer'][0]['feedback'] == 'Keep the rim light'
    fill('#s0', 'The boat glides left past the last pier.')
    if not page.is_visible('#teachPanel summary'):
        click('#openWriter')
    click('#teachPanel summary')
    expect(loc('#teachBefore')).to_have_value('New boat at sunset')
    expect(loc('#teachAfter')).to_have_value('The boat glides left past the last pier.')
    fill('#teachWhy', 'Give travel direction. api_key=discard-this')
    click('#teachSave')
    expect(loc('#teachStatus')).to_contain_text('Lesson saved')
    assert improve()['memory']['corrections'] == [{
        'before':'New boat at sunset','preferred':'The boat glides left past the last pier.',
        'why':'Give travel direction.'}]
    click('#account')
    page.uncheck('#learningShare')
    click('#closeKey')
    assert 'memory' not in improve()
    click('#account')
    page.check('#learningShare')
    click('#closeKey')
    assert improve()['memory']['prefer'][0]['feedback'] == 'Keep the rim light'
    key('other-user')
    expect(loc('#output [aria-pressed=true]')).to_have_count(0)
    assert 'memory' not in improve()
    key('test-user')
    expect(loc('#output [aria-label="Thumbs up"][aria-pressed=true]')).to_have_count(1)
    click('[data-tab=gallery]')
    loc('#output .learningRating').filter(has=loc('[aria-label="Thumbs up"][aria-pressed=false]')).first.get_by_role('button', name='Thumbs down').click()
    expect(loc('#output [aria-label="Thumbs down"][aria-pressed=true]')).to_have_count(1)
    assert page.evaluate('document.body.scrollWidth <= innerWidth')
    click('[data-tab=create]')
    mixed = improve()['memory']
    assert 'prefer' not in mixed and 'avoid' not in mixed
    assert any(e.get('feedback') == 'Liked Keep the rim light' for e in mixed['unrated'])
    # The user's saved entry keeps its older results after editing.
    click('#myPrompts')
    click('.savedEntry [data-action=edit]')
    fill('#savedShot0', 'New harbor prompt')
    click('#saveEntry')
    expect(loc('.savedGenerationCount')).to_contain_text('2')
    click('.savedGenerationCount')
    expect(loc('.savedGeneration')).to_have_count(2)
    expect(loc('.savedGeneration').first).to_contain_text('differs from saved')
    assert not errors, errors
    browser.close()
    print('PASS • distinct render links, library preview and reuse, scoped feedback and consent')
