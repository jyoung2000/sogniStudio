"""Explicit search, approved research and visual continuity with no public traffic."""
import os
from pathlib import Path
from urllib.parse import urlsplit, parse_qs
from playwright.sync_api import sync_playwright, expect

root=Path(os.environ['TEST_DIR'])
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    p=browser.new_page(viewport={'width':360,'height':810})
    p.set_default_timeout(10000)
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("""window.Takechain={background(){},rest(id){setTimeout(()=>tcResponse(id,401,btoa('{}')),5)},
     openSearch(url){window.externalSearch=url;return true}}""")
    queries=[]
    def respond(route):
        r=route.request
        u=urlsplit(r.url)
        if u.hostname not in ('en.wikipedia.org','commons.wikimedia.org','upload.wikimedia.org'):
            return route.abort()
        assert not {'cookie','referer','authorization','api-key'} & r.headers.keys()
        assert 'private' not in u.query
        headers={'Access-Control-Allow-Origin':'*'}
        if u.hostname=='upload.wikimedia.org':
            return route.fulfill(path=root/'face.png',headers=headers)
        query=parse_qs(u.query)['gsrsearch'][0]
        queries.append(query)
        if u.hostname=='commons.wikimedia.org':
            return route.fulfill(status=503,headers=headers)
        route.fulfill(headers=headers,json={'query':{'pages':[
            {'title':'Clockwork','extract':'The robot has a red casing.','thumbnail':{'source':'https://upload.wikimedia.org/robot.png'}},
            {'title':'Unused','extract':'Not approved','thumbnail':{'source':'https://upload.wikimedia.org.example.com/bad.png'}}]}})
    p.route('**/*',lambda r: respond(r) if r.request.url.startswith('https:') else r.continue_())
    p.goto('http://127.0.0.1:8080/')
    loc,click=p.locator,p.click
    expect(loc('#add')).to_be_enabled()
    click('#account')
    p.fill('#key','private-test')
    click('#closeKey')
    p.select_option('#workflow','Text to video')
    click('[data-secs="60"]')
    expect(loc('#continuous')).to_be_checked()
    expect(loc('#takeMode')).to_contain_text('image to video')
    p.fill('#s0','A private story')
    click('#findImages')
    p.fill('#webQuery','robot')
    click('#webSubmit')
    expect(loc('#webResults article')).to_have_count(1)
    click('#webExternal')
    assert p.evaluate('externalSearch')=='https://duckduckgo.com/?q=robot&iax=images&ia=images'
    click('#webResults .mini')
    expect(loc('#searchInfo')).to_contain_text('@image1 added')
    click('#closeSearch')
    expect(loc('#elementMap')).to_contain_text('@image1 · Character A')
    expect(loc('#takeMode')).to_contain_text('last frame')
    p.fill('#s0','@image1 rolls downhill.')
    click('#openWriter')
    click('#writerSearch')
    click('#webSubmit')
    loc('#webResults .mini').first.click()
    click('#closeSearch')
    expect(loc('#webSources button')).to_have_count(1)
    assert len(queries)==3
    p.evaluate("""()=>{
      const original=window.fetch
      window.fetch=async (url,init)=>{
        if(!String(url).endsWith('/v1/chat/completions'))return original(url,init)
        window.draft=JSON.parse(init.body).messages
        return Response.json({choices:[{message:{content:JSON.stringify({shots:Array(4).fill('@image1 rolls downhill.')})}}]})
      }
    }""")
    click('#expandShots')
    expect(loc('#writerStatus')).to_contain_text('Review your 4 shots')
    assert p.evaluate("""()=>{
     const parts=draft[1].content
     const brief=JSON.parse(parts.find(x=>x.type==='text'&&x.text.startsWith('{')).text)
     return brief.research.length===1&&brief.research[0].title==='Clockwork'&&
      parts.some(x=>x.type==='image_url')&&JSON.stringify(brief).includes('uninterrupted take')
    }""")
    expect(loc('#webSources button')).to_be_enabled()
    click('#webSources button')
    expect(loc('#webSources button')).to_have_count(0)
    assert not errors,errors
    browser.close()
print('PASS · reviewed article and safe image attachment in the visual script request')
