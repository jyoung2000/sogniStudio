// Downloads are explicit actions. Never send browser credentials, settings or
// an arbitrary URL to the Android bridge.
export function setupUpdates(){
 const $=id=>document.getElementById(id)
 const mobile=!!window.Takechain
 $('updatePlatform').textContent=mobile?'Android':'Docker'
 $('downloadUpdate').hidden=!mobile
 $('downloadDocker').hidden=$('downloadApk').hidden=mobile
 if(mobile)$('downloadUpdate').onclick=()=>{
  const status=$('updateStatus')
  status.textContent=''
  try{
   if(window.Takechain.openUpdate()===false)throw Error()
  }catch{
   status.textContent='Could not open the download. Check that a browser is installed.'
  }
 }
 $('appUpdates').hidden=false
}
