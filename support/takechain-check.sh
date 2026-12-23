#!/usr/bin/env bash
# One-hour, read-only diagnostic session for Takechain 0.34 on Unraid.
# A fixed probe can call only the loopback app. The separate TRIGGERcmd
# container sees a read-only pipe, never the Docker socket or app volume.
takechain_check() (
  set -euo pipefail
  set +x
  umask 077
  local work agent image app probe secret
  agent=rvmey/triggercmdagent@sha256:2bf4edc5a435194eaf7b973a9d148ccbbd127a448dcf88c26342b295df280579
  app=$(docker inspect --type container -f '{{if .State.Running}}{{.Id}}{{end}}' takechain-studio)
  [[ -n "$app" ]] || { echo 'Start takechain-studio first.' >&2; exit 1; }
  image=$(docker inspect --type container -f '{{.Image}}' "$app")
  work=$(mktemp -d)
  probe=''
  cleanup_check() {
    if [[ -n "$probe" ]]; then docker stop -t 2 "$probe" >/dev/null 2>&1 || true; fi
    rm -rf -- "$work"
  }
  trap cleanup_check EXIT
  trap 'exit 130' INT TERM HUP
  mkdir "$work/view" "$work/code"
  chmod 0711 "$work/view" "$work/code"
  mkfifo "$work/view/report"
  chown 99:10001 "$work/view/report"
  chmod 0240 "$work/view/report"
  cat > "$work/code/check.cjs" <<'PROBE'
'use strict'
const fs=require('node:fs')
const {execFileSync}=require('node:child_process')
const origin='http://127.0.0.1:8080'
async function read(path){
  const r=await fetch(origin+path,{headers:{'x-takechain':'1',connection:'close'},redirect:'error',signal:AbortSignal.timeout(5000)})
  if(!r.ok)throw Error()
  return r.json()
}
const count=(rows,fn)=>rows.filter(fn).length
function summary(s){
  if(s.unlimitedOnly!==true)return {blocked:'Enable Unlimited only in Docker Settings'}
  const jobs=s.jobs
  const h3=jobs.filter(j=>j.media==='video'&&j.mode==='sequence'&&String(j.model).startsWith('minimax-h3-'))
  const continuous=h3.filter(j=>j.continuous===true)
  const shots=(rows,done)=>rows.reduce((n,j)=>n+(done?Number.isSafeInteger(j.completed)?Math.min(j.completed,j.shots.length):0:j.shots.length),0)
  return {
    unlimitedOnly:true,running:s.running===true,total:jobs.length,
    done:count(jobs,j=>j.state==='Done'),waiting:count(jobs,j=>j.state==='Waiting'),
    interrupted:count(jobs,j=>['Interrupted','Stopped','Paused'].includes(j.state)),
    h3:{jobs:h3.length,shots:shots(h3,false),finished:shots(h3,true),
      withPhotos:count(h3,j=>j.refs?.some(r=>r.kind==='image')),
      withVideo:count(h3,j=>j.refs?.some(r=>r.kind==='video')),
      continuous:continuous.length,continuousDone:count(continuous,j=>j.state==='Done'),
      builtInTestDone:count(h3,j=>j.screenwriterTest===true&&j.state==='Done')}
  }
}
function exportTest(){
  const {prepareShot,finishMovie}=require('/studio/web/stitch.js')
  const cwd=fs.mkdtempSync('/tmp/check-')
  const run=(args)=>execFileSync('ffmpeg',args,{cwd,stdio:'ignore',timeout:12000})
  try{
    run(['-v','error','-f','lavfi','-i','testsrc2=s=160x96:r=24','-f','lavfi','-i','sine=frequency=440:r=48000',
      '-t','15.083','-c:v','libx264','-threads','1','-c:a','aac','clip.mp4'])
    let list=''
    for(let i=0;i<4;i++){
      run(prepareShot('clip.mp4',15,i+'.mov',{previous:i?(i-1)+'.mov':null,previousSeconds:15,offset:[0,2,1,2][i],continuous:true}))
      list+='file '+i+'.mov\nduration 15\n'
    }
    fs.writeFileSync(cwd+'/list.txt',list)
    run(finishMovie('list.txt',60,'out.mp4'))
    const {streams,packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',
      '-show_entries','stream=codec_name,index,duration:packet=stream_index,pts_time','out.mp4'],{cwd,timeout:12000}))
    const video=streams.find(s=>s.codec_name==='h264')
    const frames=packets.filter(p=>p.stream_index===video.index)
    return {frames:frames.length,clock24:frames.length===1440&&frames.every((p,i)=>Math.abs(+p.pts_time-i/24)<.00001),
      audio60:streams.some(s=>s.codec_name==='aac'&&Math.abs(+s.duration-60)<.05)}
  }catch{return {failed:true}}
  finally{fs.rmSync(cwd,{recursive:true,force:true})}
}
async function main(){
  const initial=summary(await read('/status'))
  if(initial.blocked){console.error(initial.blocked);process.exitCode=2;return}
  const models=await read('/models.json')
  const has=id=>models.some(m=>m.id===id)
  const checks={writerListed:has('deepseek-v4-flash-vision-exp-dspark-1m'),
    fastH3Listed:has('minimax-h3-fastvideo-int8_t2v_turbo'),continuationListed:has('minimax-h3-fastvideo-int8_i2v_turbo'),
    syntheticMinute:exportTest()}
  if(process.argv[2]==='local'){console.log(JSON.stringify({...initial,...checks}));return}
  process.on('SIGTERM',()=>process.exit(0))
  while(true){
    // Wait for a reader before checking. No bytes from the reader are consumed.
    const fd=fs.openSync('/view/report',fs.constants.O_WRONLY)
    try{
      let report
      try{
        const status=summary(await read('/status'))
        report=status.blocked?status:{...status,...checks,checkedUTC:new Date().toISOString()}
      }catch{report={error:'Local status unavailable'}}
      fs.writeSync(fd,JSON.stringify(report)+'\n')
    }catch{}finally{fs.closeSync(fd)}
    await new Promise(done=>setTimeout(done,1500))
  }
}
main().catch(()=>{console.error('Takechain check unavailable. Verify the app is running.');process.exitCode=1})
PROBE
  chmod 0444 "$work/code/check.cjs"
  local -a limits=(--rm --read-only --cap-drop ALL --security-opt no-new-privileges --pids-limit 96 --memory 384m --cpus 1 --tmpfs /tmp:rw,noexec,nosuid,nodev,size=64m,mode=1777)
  local -a testopts=("${limits[@]}" --user 99:100 --network "container:$app" --mount "type=bind,src=$work/code,dst=/check,readonly")
  echo 'Checking local Takechain and synthetic video. No Sogni requests.'
  docker run "${testopts[@]}" --entrypoint node "$image" /check/check.cjs local
  [[ ${1:-} != --local ]] || exit 0
  echo 'TRIGGERcmd receives these counters and checks on request plus connection metadata.'
  echo 'TRIGGERcmd retains run records for eight months. No Sogni credentials are needed.'
  echo 'Use a dedicated TRIGGERcmd account. Do not enter a Sogni key here.'
  docker pull "$agent" >/dev/null
  read -r -s -p 'TRIGGERcmd agent token (hidden, Enter to cancel): ' secret </dev/tty
  printf '\n'
  [[ -n "$secret" ]] || exit 0
  probe=$(docker run -d "${testopts[@]}" --name takechain-check-probe \
    --mount "type=bind,src=$work/view,dst=/view,readonly" --entrypoint /usr/bin/timeout "$image" -k 3 3600 node /check/check.cjs)
  echo 'Keep this terminal open. Press Ctrl+C to disconnect. Session expires in one hour.'
  # Deliver the token over stdin to a temporary in-memory file. No credentials
  # in Docker configuration, command parameters, persistent appdata or images.
  printf '%s\n' "$secret" | docker run -i "${limits[@]}" --name takechain-check-link --user 10001:10001 -e HOME=/home/agent \
    --tmpfs /home/agent/.TRIGGERcmdData:rw,noexec,nosuid,nodev,size=8m,uid=10001,gid=10001,mode=0700 \
    --mount "type=bind,src=$work/view,dst=/view,readonly" \
    -e TCMD_TOKEN_FILE=/tmp/agent-token -e TCMD_COMPUTER_NAME=TakechainCheck \
    -e TCMD_NO_DEFAULT_COMMANDS=1 -e TCMD_NO_PARAMS=1 -e TCMD_NO_OUTPUT_LOG=1 \
    -e 'COMMANDS=[{"trigger":"Takechain audit","command":"/usr/bin/timeout 25 /usr/bin/cat /view/report","ground":"foreground","allowParams":"false","returnOutput":"true","mcpToolDescription":"Read fresh numeric Takechain queue and Unlimited status and session startup synthetic FFmpeg checks. No generation or changes."}]' \
    "$agent" /bin/sh -ec 'umask 077; cat > /tmp/agent-token; exec /usr/bin/timeout -k 3 3600 /start.sh'
)
takechain_check "$@"
