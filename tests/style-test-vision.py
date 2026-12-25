"""Exercise the shared vision helper, without sending any media to Sogni."""
from pathlib import Path
import os
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
with sync_playwright() as runner:
    browser = runner.chromium.launch(executable_path=os.getenv('CHROMIUM'), args=['--no-sandbox'])
    page = browser.new_page()

    def offline(route):
        u = urlsplit(route.request.url)
        if u.hostname == 'test.studio':
            if u.path == '/':
                return route.fulfill(body='<!doctype html>', content_type='text/html')
            if u.path in {'/style-vision.js', '/screenwriter.js', '/style-test.mjs', '/styles.js', '/content-filter.mjs', '/engine.mjs', '/continuity.mjs','/h3.mjs', '/storyboard.mjs'}:
                return route.fulfill(path=ROOT / u.path[1:], content_type='application/javascript')
        route.abort()

    page.route('**/*', offline)
    page.goto('https://test.studio/')
    page.evaluate("""async () => {
      const {analyzeStyle}=await import('./style-vision.js')
      function assert(value,message){if(!value)throw Error(message)}
      const canvas=document.createElement('canvas')
      canvas.width=1536
      canvas.height=768
      const file=new File([await new Promise(ok=>canvas.toBlob(ok))],'private-upload.png',{type:'image/png'})
      const calls=[]
      const controller=new AbortController()
      const input={file,apiKey:'demo-key',model:'vision-test',signal:controller.signal,
        prior:'Cool blue shadows.',feedback:'Less contrast and smoother edges.',
        secrets:'never sent',photos:[file,file]}
      let result='Soft indigo shadows, muted highlights and smooth edges.'
      window.fetch=async(url,{body,headers,signal})=>{
        assert(url==='https://api.sogni.ai/v1/chat/completions','Unexpected endpoint')
        assert(headers['api-key']==='demo-key'&&signal===controller.signal,'Missing key or cancellation')
        const request=JSON.parse(body)
        calls.push(request)
        assert(!/demo-key|private-upload|never sent/.test(body),'Unexpected fields')
        return Response.json({choices:[{message:{content:JSON.stringify({style:result})}}]})
      }
      const notes=await analyzeStyle(input)
      assert(notes===result&&calls.length===1,'Unexpected style extraction')
      const req=calls[0]
      assert(req.model==='vision-test'&&req.billing_mode==='subscription'&&
        req.sogni_tools===false&&req.sogni_tool_execution===false,'Unexpected billing or tools')
      const content=req.messages[1].content,brief=JSON.parse(content[0].text)
      assert(brief.prior===input.prior&&brief.feedback===input.feedback,'Missing revision guidance')
      const pictures=content.filter(row=>row.type==='image_url')
      const img=new Image()
      img.src=pictures[0].image_url.url
      await img.decode()
      assert(pictures.length===1&&img.src.startsWith('data:image/jpeg;base64,')&&
        img.width===1024&&img.height===512,'Expected a single reduced JPEG')
      assert(brief.reference.palette[0]==='#ffffff','Transparent image needs a white matte')
      async function invalid(changes){
        try{await analyzeStyle({...input,...changes})}catch{return}
        throw Error('Invalid input was accepted')
      }
      for(const file of [new Blob(),new Blob(['x'],{type:'video/mp4'}),null])await invalid({file})
      await invalid({prior:'x'.repeat(601)})
      await invalid({feedback:{}})
      assert(calls.length===1,'Invalid data sent to Screenwriter')
      for(result of ['','@person','x'.repeat(601),null,{},['bold'],'<b>bold</b>']){
        const before=calls.length
        await invalid({})
        assert(calls.length===before+1,'Invalid output automatically retried')
      }
      result='Use blue-black shadows and broken strokes.'
      const ctx=canvas.getContext('2d')
      ctx.fillStyle='#102040'
      ctx.fillRect(0,0,canvas.width,canvas.height)
      const preview=await new Promise(ok=>canvas.toBlob(ok))
      await analyzeStyle({...input,preview})
      const comparison=calls.at(-1).messages[1].content
      const measured=JSON.parse(comparison[0].text)
      assert(comparison.filter(p=>p.type==='image_url').length===2,'Missing test for comparison')
      assert(measured.previousTest.palette[0]==='#102040'&&measured.reference.palette[0]==='#ffffff','Mixed up style and test')
      const before=calls.length
      controller.abort()
      await invalid({})
      assert(calls.length===before,'Sent canceled request')
    }""")
    browser.close()
print('PASS · Style extraction, reduced private reference, revisions, invalid output and cancellation')
