"""No credentials or live network. Run against the isolated storyboard fixture."""
import os
from playwright.sync_api import expect, sync_playwright

BRIDGE="""(mobile=>{
 const real=fetch.bind(window)
 const key='example-credential'
 const ok=()=>({active:true,tier:'unlimited'})
 const reply=(path,body)=>{
  if(path.endsWith('/completions')){
   const r=JSON.parse(body)
   if(r.safe_content_filter!==false||r.billing_mode!=='subscription'||r.sogni_tools!==false||r.model!=='deepseek-v4-flash-vision-exp-dspark-1m')throw Error('billing')
   writes++
   return {choices:[{message:{content:JSON.stringify({shots:['A red marble rolls and rings the bell.']})}}]}
  }
  return {status:'success',data:{username:'Test',subscription:ok(),spark:{net:'12',premiumCredit:'0'}}}
 }
 const answer=(rpc,sid)=>{
  if(rpc.method!=='initialize'&&sid!=='local-test-session')throw Error('missing session')
  const tools=['get_balance','generate_video','quote'].map(name=>({name,inputSchema:{properties:{tool:{}}}}))
  let result={protocolVersion:'2025-06-18',tools}
  if(rpc.method==='tools/call'){
   const {name,arguments:a}=rpc.params
   if(!['get_balance','quote'].includes(name))throw Error('unexpected MCP tool')
   if(name==='quote'){
    const p=a.arguments
    if(p.safe_content_filter!==false||a.tool!=='generate_video'||p.billing_mode!=='subscription'||p.duration!==8||
       p.model!=='minimax-h3-fastvideo-int8_t2v_turbo'||!p.prompt.includes('integrated_multimodal_description'))throw Error('quote mismatch')
    quotes++
   }
   result={structuredContent:{data:name==='quote'?{available:true,covered_by_subscription:covered}:{subscription:ok()}}}
  }
  return {id:rpc.id,jsonrpc:'2.0',result}
 }
 window.covered=false;window.quotes=0;window.writes=0
 if(mobile)window.Takechain={
  loadApiKey:()=>key,saveApiKey:()=>true,forgetApiKey:()=>true,background(){},progress(){},archive(){return '{}'},
  rest(id,url,m,k,mime,body){const response=reply(url,body);setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify(response))),5)},
  hostedRead(id,k,body,sid,version){
   if(k!==key)throw Error('bad key')
   const response=answer(JSON.parse(body),sid)
   setTimeout(()=>tcResponse(id,200,btoa(JSON.stringify(response)),'local-test-session'),5)
  }
 }
 window.fetch=async (input,init)=>{
  if(input==='/mcp-read'){
   if(init.headers['api-key']!==key)throw Error('bad key')
   return Response.json(answer(JSON.parse(init.body),init.headers['MCP-Session-Id']),{headers:{'MCP-Session-Id':'local-test-session'}})
  }
  if(String(input).startsWith('/sogni/'))return Response.json(reply(input,init.body&&new TextDecoder().decode(init.body)))
  return real(input,init)
 }
})(MOBILE)"""

with sync_playwright() as runner:
    browser=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
    for mobile in (True,False):
        page=browser.new_page(viewport={'width':360,'height':812})
        errors=[]
        page.on('pageerror',lambda e:errors.append(str(e)))
        page.on('dialog',lambda d:d.accept())
        page.set_default_timeout(8000)
        page.route('https://**',lambda r:r.abort())
        page.add_init_script(BRIDGE.replace('MOBILE',str(mobile).lower()))
        page.goto('http://127.0.0.1:8080/')
        click,loc=page.click,page.locator
        expect(loc('#add')).to_be_enabled()
        initial=loc('.job').count()
        click('#account')
        page.check('#contentFilter')
        if not mobile:
            click('#checkMcp')
            expect(loc('#mcpStatus')).to_contain_text('Save your developer key')
            page.fill('#key','example-credential')
            click('#saveKey')
            expect(loc('#saveStatus')).to_contain_text('Saved')
        click('#checkMcp')
        expect(loc('#mcpStatus')).to_contain_text('Turn on Unlimited')
        click('#unlimitedOnly')
        expect(loc('#unlimitedOnly')).to_be_checked()
        click('#runH3Test')
        expect(loc('#mcpStatus')).to_contain_text('No confirmed Unlimited quote')
        assert page.evaluate('[writes,quotes]')==[2,1]
        assert loc('.job').count()==initial
        page.evaluate('window.covered=true')
        click('#checkMcp')
        expect(loc('#mcpStatus')).to_contain_text('No writing or video')
        assert page.evaluate('[writes,quotes]')==[2,2]
        if not mobile:
            click('#runH3Test')
            expect(loc('#queueTab')).to_be_visible()
            expect(loc('.job').last).to_contain_text('Done',timeout=30000)
            assert page.evaluate('[writes,quotes]')==[4,3]
            assert loc('.job').count()==initial+1
        assert not errors,errors
        assert 'example-credential' not in page.locator('body').inner_text()
        page.close()
        print('PASS', 'Android' if mobile else 'Docker', 'saved-key MCP checks and blocked uncovered render')
