#!/usr/bin/env bash
# Exercise the embedded observer against the actual worker. No agent, token
# or public requests. Only replace container paths and use a private FIFO.
set -euo pipefail
work=$(mktemp -d)
pids=()
cleanup() {
  for pid in "${pids[@]}"; do kill -KILL "$pid" 2>/dev/null || true; done
  rm -rf -- "$work"
}
trap cleanup EXIT
bash -n support/takechain-check.sh
mkfifo "$work/report"
export DATA_DIR="$work/data"
mkdir "$DATA_DIR"
echo true > "$DATA_DIR/unlimited-only.json"
echo '[{"state":"Done","shots":["PRIVATE1","PRIVATE2"],"completed":2,"continuous":true,"screenwriterTest":true,"model":"minimax-h3-test","media":"video","mode":"sequence","refs":[{"kind":"image","name":"PRIVATE3"}],"uid":"PRIVATE4","params":{"prompt":"PRIVATE5"}}]' > "$DATA_DIR/queue.json"
sed -n "/<<'PROBE'/,/^PROBE$/p" support/takechain-check.sh | sed -e '1d;$d' -e "s|/studio/web|$PWD/web|g" -e "s|/view/report|$work/report|g" > "$work/check.cjs"
# Keep the policy test isolated from any previously running server.
if curl --max-time 2 -s http://127.0.0.1:8080/ >/dev/null; then
  echo 'Use a test environment with port 8080 free.' >&2
  exit 1
fi
node worker.cjs >"$work/log" 2>&1 & pids+=("$!")
for i in {1..30}; do
  if curl -fs -H 'x-takechain: 1' http://127.0.0.1:8080/status | grep -q PRIVATE1; then break; fi
  sleep 0.3
done
kill -0 "${pids[0]}"
curl -fsS -H 'x-takechain: 1' http://127.0.0.1:8080/status | grep -F PRIVATE1 >/dev/null
node "$work/check.cjs" local > "$work/output"
node "$work/check.cjs" & pids+=("$!")
timeout 40 cat "$work/report" > "$work/current"
node - "$work/output" "$work/current" <<'NODE'
const assert=require('node:assert/strict')
for(const name of process.argv.slice(2)){
 const value=require('node:fs').readFileSync(name,'utf8')
 assert(!value.includes('PRIVATE'))
 const r=JSON.parse(value)
 assert(r.writerListed&&r.fastH3Listed&&r.continuationListed)
 assert(r.unlimitedOnly&&r.h3.withPhotos===1&&r.h3.continuousDone===1&&r.h3.finished===2)
 assert.deepEqual(r.syntheticMinute,{frames:1440,clock24:true,audio60:true})
}
NODE
curl -fsS -X POST -H 'x-takechain: 1' -H 'content-type: application/json' -d '{"enabled":false}' http://127.0.0.1:8080/unlimited-only >/dev/null
test "$(timeout 10 cat "$work/report")" = '{"blocked":"Enable Unlimited only in Docker Settings"}'
if node "$work/check.cjs" local 2>/dev/null; then exit 1; fi
echo 'PASS · fixed local report, FIFO refresh, private fixture exclusion and mid-session Unlimited guard'
