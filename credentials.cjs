// Provision with stdin only. Passwords never enter Docker inspect, arguments or logs.
const fs=require('node:fs')
const {randomBytes,scryptSync}=require('node:crypto')
const dir=process.env.TAKECHAIN_HTTPS_DIR||'/data/.access'
const [username,password,extra]=fs.readFileSync(0,'utf8').split('\n')
if(!/^[A-Za-z0-9_.-]{1,48}$/.test(username)||!password||password.length<14||password.length>128||extra){
 console.error('Use a simple username and a password of 14 to 128 characters.')
 process.exit(1)
}
fs.mkdirSync(dir,{recursive:true,mode:0o700})
const salt=randomBytes(24).toString('hex')
const hash=scryptSync(password,salt,64,{N:32768,r:8,p:3,maxmem:64*1024*1024}).toString('hex')
const name=dir+'/login.json'
fs.writeFileSync(name+'.tmp',JSON.stringify({username,salt,hash}),{mode:0o600})
fs.renameSync(name+'.tmp',name)
