// Record only event names and bounded counters. No console capture, exception
// strings, response bodies, URLs, headers, model inputs or user identifiers.
const $=id=>document.getElementById(id)
const storage='takechain.diagnostics.v1'
const events=new Set(('start visible background online offline script_error unhandled_error network_error chat account history workflow models '+
 'prepare references draft review check complete recovered interrupted writer_failed storage_error reconnect queue render_error '+
 'batch_start batch_recover shot_submit shot_resume shot_saved job_saved storyboard history_sync history_error action_failed validation_error timeout auth_error quota_error filter_error transport_error').split(' '))
const valid=row=>Array.isArray(row)&&row.length>=2&&row.length<=6&&Number.isSafeInteger(row[0])&&row[0]>0&&row[0]<8640000000000000&&events.has(row[1])&&row.slice(2).every(n=>Number.isInteger(n)&&n>=0&&n<=9999999)
let rows=[],lastQueue
try{rows=JSON.parse(localStorage.getItem(storage)||'[]').filter(valid).slice(-300)}catch{}
function report(){
 return 'Takechain 0.37 · '+(window.Takechain?'Android':'Docker')+' · UTC\n'+rows.map(([time,event,...n])=>{
  const labels=/^batch_/.test(event)?['jobs','rendersLeft']:/^shot_|^job_saved$/.test(event)?['job','shot','of']:
   event==='queue'?['jobs','active','done','stopped']:event==='prepare'?['prompts','references','passes']:
   event==='complete'?['prompts','ms']:event==='script_error'?['line','column']:['HTTP','ms']
  return new Date(time).toISOString()+'  '+event+n.map((v,i)=>' '+labels[i]+'='+v).join('')
 }).join('\n')
}
function paint(){
 const view=$('logView')
 if(!view)return
 const end=view.scrollHeight-view.scrollTop<=view.clientHeight+24
 view.textContent=report()
 if(end)view.scrollTop=view.scrollHeight
}
export function logEvent(event,...numbers){
 const row=[Date.now(),event,...numbers]
 if(!valid(row))return
 rows.push(row)
 if(rows.length>300)rows.shift()
 try{localStorage.setItem(storage,JSON.stringify(rows))}catch{}
 paint()
}
export function logError(error){
 const s=String(error?.message||'')
 logEvent(/401|403|developer key/i.test(s)?'auth_error':/402|429|plan availability|Unlimited only/i.test(s)?'quota_error':
  /filter|declined|withheld/i.test(s)?'filter_error':/timeout|timed out/i.test(s)?'timeout':
  /connection|fetch|network/i.test(s)?'transport_error':/shot|draft|prompt|reference/i.test(s)?'validation_error':'action_failed')
}
export function logQueue(jobs,active){
 const values=[jobs.length,+active,jobs.filter(j=>j.state==='Done').length,jobs.filter(j=>['Stopped','Interrupted','Failed'].includes(j.state)).length]
 if(lastQueue===values.join())return
 lastQueue=values.join()
 logEvent('queue',...values)
}
export async function copyText(text,field){
 try{await navigator.clipboard.writeText(text);return true}catch{}
 const box=field||document.createElement('textarea')
 if(!field){box.value=text;box.style.position='fixed';box.style.top='0';box.readOnly=true;document.body.append(box)}
 try{box.focus();box.select();return document.execCommand('copy')}catch{return false}
 finally{if(!field)box.remove()}
}
export function setupDiagnostics(){
 logEvent('start')
 document.addEventListener('visibilitychange',()=>logEvent(document.hidden?'background':'visible'))
 for(const event of ['online','offline'])window.addEventListener(event,()=>logEvent(event))
 window.addEventListener('error',e=>logEvent('script_error',e.lineno||0,e.colno||0))
 window.addEventListener('unhandledrejection',()=>logEvent('unhandled_error'))
 const info=s=>$('logStatus').textContent=s
 $('diagnostics').querySelector('details').ontoggle=()=>{$('logView').scrollTop=$('logView').scrollHeight}
 $('clearLog').onclick=()=>{rows=[];try{localStorage.removeItem(storage)}catch{}paint();info('Cleared')}
 $('copyLog').onclick=async()=>{
  if(await copyText(report()))return info('Copied for Codex')
  const selection=getSelection()
  selection.selectAllChildren($('logView'))
  info('Select Copy or export the file.')
 }
 $('exportLog').onclick=()=>{
  const text=report()
  if(window.Takechain){
   try{if(Takechain.exportLog(text))return info('Saved to Downloads/Takechain')}catch{}
   return info('Export failed. Try Copy logs.')
  }
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}))
  a.download='Takechain-log-'+Date.now()+'.txt'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),30000)
  info('Download requested')
 }
}
