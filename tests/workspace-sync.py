"""Real browser IndexedDB and workspace protocol on a disposable loopback hub."""
import os
from pathlib import Path
import subprocess
import tempfile

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
SERVER = r"""
const fs=require('node:fs'),http=require('node:http')
const {createWorkspace}=require('./workspace-server.cjs')
const dir=process.env.DATA_DIR,uid='11111111-1111-1111-1111-111111111111'
const jobs=[{uid,id:1,mode:'sequence',shots:['Start','Continue'],completed:2,state:'Done',
 media:'video',ext:'mp4',output:'Takechain-test.mp4',refs:[{name:'source.png'}]},
 {uid:'22222222-2222-2222-2222-222222222222',id:2,mode:'single',archiveCopy:true,
 shots:['Saved image'],completed:1,state:'Done',output:'Takechain-backup.png'}]
fs.mkdirSync(dir+'/gallery')
fs.mkdirSync(dir+'/'+uid)
fs.writeFileSync(dir+'/gallery/Takechain-test.mp4',Buffer.alloc(411000,71))
fs.writeFileSync(dir+'/gallery/Takechain-backup.png','backup')
fs.writeFileSync(dir+'/'+uid+'/asset0','input')
fs.writeFileSync(dir+'/'+uid+'/0.mp4','first')
fs.writeFileSync(dir+'/'+uid+'/1.mp4','second')
async function adopt(entries,apiKey,authorize){
 authorize()
 if(apiKey!=='fake-test-value'||entries.length!==1)throw Error('Unexpected handoff')
 const row=entries[0]
 if(fs.readFileSync(row.path('ref0'),'utf8')!=='photo'||fs.readFileSync(row.path('board0'),'utf8')!=='frame')
  throw Error('Missing render inputs')
 jobs.push({...row.job,handoffOwner:row.owner,state:'Generating',percent:11})
 return {accepted:true,uids:[row.uid]}
}
const server=createWorkspace({dir,jobs:()=>jobs,adopt})
const hub='abcdef01-1234-1234-1234-abcdef123456'
const fixture=http.createServer(async(req,res)=>{
 if(req.url==='/')return res.end('<!doctype html><title>Test</title>')
 try{
  let body=''
  for await(const b of req)body+=b
  const response=await server.sync(req.url,JSON.parse(body),()=>{})
  res.end(JSON.stringify({...response,hub}))
 }catch(e){res.statusCode=e.workspaceStatus||500;res.end()}
})
fixture.listen(0,'127.0.0.1',()=>console.log(fixture.address().port))
"""
SETUP = """
async mobile=>{
 const hub='abcdef01-1234-1234-1234-abcdef123456'
 const blob=(value,type)=>new Blob([value],{type})
 const job={id:1,uid:'77777777-7777-7777-7777-777777777777',mode:'sequence',
  shots:['Hello','Again'],media:'video',completed:0,state:'Generating',percent:35,
  params:{seed:3,apiKey:'secret',mediaUrl:'https://invalid.test/'},refs:[{file:blob('photo','image/png')}],
  board:[{file:blob('frame','image/png')}],files:[]}
 const backup={id:2,uid:'22222222-2222-2222-2222-222222222222',mode:'single',archiveCopy:true,
  shots:['Saved image'],state:'Done',output:{size:6,type:'image/png',slice:(start,end)=>blob('backup','image/png').slice(start,end)}}
 window.calls=[]
 window.jobs=mobile?[job]:[]
 window.reads=0
 window.done=()=>{
  Object.assign(job,{completed:2,state:'Done',ext:'mp4',percent:100,output:blob(new Uint8Array(810000).fill(45),'video/mp4'),
   files:[blob('one','video/mp4'),blob('two','video/mp4')]})
 }
 const request=async(method,data)=>{
  if(method==='workspace-put'&&JSON.stringify(data.item).includes('secret'))throw Error('Leaked secret')
  if(method==='workspace-read')reads++
  const res=await fetch('/library/'+method,{method:'POST',body:JSON.stringify(data)})
  if(!res.ok)throw Object.assign(Error(method),{status:res.status})
  const value=await res.json()
  calls.push([method,data.slot,data.offset,value.offset])
  if(method==='workspace-upload'&&data.slot==='output'&&data.size===810000&&window.drop){
   window.drop=false
   throw Error('Lost reply')
  }
  return value
 }
 const api=window.api=mirrors.setupWorkspace({mobile,jobs,onChange:rows=>window.rows=rows,backups:async()=>[backup]})
 window.sync=()=>api.sync(hub,request)
 window.restore=()=>api.restore(hub)
 window.legacy=()=>api.sync(hub,async()=>{throw Object.assign(Error(),{status:404})})
 window.wrong=()=>api.sync(hub,async()=>({items:[],hub:'wrong'})).then(()=>false,()=>true)
 await restore()
}
"""


def exercise(browser, url, bundle):
    phone=browser.new_page()
    desktop=browser.new_page()

    def load(page):
        page.goto(url)
        page.add_script_tag(content=bundle)
        page.evaluate(SETUP,page is phone)

    load(phone)
    load(desktop)
    assert phone.evaluate('legacy()')['unsupported']
    assert phone.evaluate('sync()')['sent']==2
    phone.wait_for_function("calls.some(c=>c[0]==='workspace-upload'&&c[1]==='board0')")
    phone.wait_for_function("rows.length===1&&rows[0].output&&rows[0].files.length===2")
    assert phone.evaluate("rows[0].output.size===411000&&rows[0].files[0].text().then(s=>s==='first')")
    assert phone.evaluate("api.read(rows[0],'ref0').then(f=>f.text())")=='input'
    assert desktop.evaluate("sync()")['received']==1
    assert desktop.evaluate("!jobs.length&&rows[0].percent===35&&rows[0].params.seed===3&&!rows[0].params.apiKey")
    assert desktop.evaluate("api.read(rows[0],'board0').then(f=>f.text())")=='frame'
    phone.evaluate('window.drop=true;done();sync()')
    phone.wait_for_function("!window.drop&&calls.filter(c=>c[1]==='shot1'&&c[0]==='workspace-upload').length>0")
    # Restart the phone after losing the first acknowledgement. Its original
    # job still exists locally, and the hub remembers the same owner and bytes.
    load(phone)
    assert phone.evaluate("rows.length===1&&rows[0].output.size===411000")
    assert phone.evaluate("api.read(rows[0],'ref0').then(f=>f.text())")=='input'
    assert phone.evaluate("done();sync()")['sent']==0
    phone.wait_for_function("calls.some(c=>c[3]===810000)")
    assert phone.evaluate("calls.some(c=>c[2]===393216)&&reads===0")
    desktop.evaluate('sync()')
    desktop.wait_for_function("rows.length===1&&rows[0].output&&rows[0].files.length===2")
    assert desktop.evaluate("rows[0].state==='Done'&&!jobs.length&&rows[0].output.arrayBuffer().then(b=>new Uint8Array(b).every(x=>x===45))")
    assert desktop.evaluate("api.read(rows[0],'ref0').then(f=>f.text())")=='photo'
    assert desktop.evaluate("window.previous=rows[0];sync().then(()=>previous===rows[0])")
    assert desktop.evaluate("wrong()")
    assert desktop.evaluate("rows[0]===previous")
    # Missing local records alone must never delete a remote job.
    phone.evaluate('window.old=jobs.pop();sync()')
    desktop.evaluate('sync()')
    assert desktop.evaluate("rows.length===1")
    phone.evaluate('api.forget(old.uid).then(()=>sync())')
    desktop.evaluate('sync()')
    assert desktop.evaluate("rows.length===0")
    phone.evaluate('api.unlink()')
    assert phone.evaluate("rows.length===0")
    assert phone.evaluate("restore().then(()=>rows.length===0)")
    assert phone.evaluate("sync()")['sent']==0
    assert phone.evaluate("""async()=>{
      const draft={...old,uid:crypto.randomUUID(),model:'mock',state:'Waiting',params:{seed:23},output:null,files:[],completed:0}
      jobs.push(draft)
      const privateDraft={...draft,uid:crypto.randomUUID(),params:{temporaryUrl:'https://invalid.test'}}
      jobs.push(privateDraft)
      if(!await api.prepare([privateDraft]).then(()=>false,()=>true))return false
      if(!await api.prepare([rows[0]]).then(()=>false,()=>true))return false
      jobs.pop()
      const data=await api.prepare([draft])
      const requestId=crypto.randomUUID()
      if(data.uids.length!==1||data.uids[0]!==draft.uid)return false
      draft.handoff={hub:api.hub(),requestId}
      const body={...data,requestId,apiKey:'fake-test-value'}
      await api.request('workspace-run',body)
      // A lost reply must resolve through a receipt without replaying work.
      const receipt=await api.check(data.uids,requestId)
      if(!receipt.accepted||!await api.prepare([draft]).then(()=>false,()=>true))return false
      const stats=await sync()
      const linked=rows.filter(x=>x.linked.uid===draft.uid)
      return !stats.sent&&linked.length===1&&linked[0].linked.owner==='docker'&&linked[0].percent===11
    }""")
    assert desktop.evaluate("sync().then(()=>rows.length===0&&!jobs.length)")
    print('PASS selected-job handoff, private link rejection, receipt recovery, canonical progress and no replay')
    print('PASS workspace ownership, progress, offline previews and inputs, backup deduplication, resume, forget and unlink')


if __name__=='__main__':
    with tempfile.TemporaryDirectory() as tmp:
        bundle=subprocess.check_output(['node_modules/.bin/esbuild','workspace-sync.js','--bundle',
            '--global-name=mirrors','--log-level=error'],cwd=ROOT,text=True)
        server=subprocess.Popen(['node','-e',SERVER],cwd=ROOT,env={**os.environ,'DATA_DIR':tmp},
            stdout=subprocess.PIPE,text=True)
        try:
            url='http://127.0.0.1:%d/'%int(server.stdout.readline())
            with sync_playwright() as runner:
                browser=runner.chromium.launch(executable_path=os.getenv('CHROMIUM'),args=['--no-sandbox','--no-proxy-server'])
                try:
                    exercise(browser,url,bundle)
                finally:
                    browser.close()
        finally:
            server.terminate()
            server.wait(timeout=10)
