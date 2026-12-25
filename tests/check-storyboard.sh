#!/usr/bin/env bash
# Fast isolated browser check. A local fixture replaces the Sogni SDK.
set -eu
wait_for_worker() {
  for attempt in {1..80}; do
    kill -0 "$pid" || return 1
    if curl -fs --noproxy '*' --max-time 2 http://127.0.0.1:8080/ >/dev/null; then return 0; fi
    sleep .25
  done
  echo "Studio fixture did not become ready" >&2
  return 1
}
bash bundle.sh
python -u tests/desktop-studio.py
python -u tests/model-opening.py
python -u tests/workflow-icons.py
python -u tests/learning.py
python -u tests/feedback-studio.py
python -u tests/reverse-engine.py
python -u tests/reverse-studio.py
python -u tests/remake-studio.py
python -u tests/style-test-vision.py
python -u tests/style-capture.py
python -u tests/style-match-studio.py
python -u tests/local-join.py
python -u tests/pair-gateway.py
python -u tests/pair-ui.py
python -u tests/workspace-sync.py
python -u tests/workspace-ui.py
export TEST_DIR="$(mktemp -d)"
export DATA_DIR="$TEST_DIR/data" FFMPEG="${FFMPEG:-ffmpeg}"
ffmpeg -loglevel error -f lavfi -i testsrc2=s=320x180:r=24 -f lavfi -i sine=frequency=440 -t 15.083 -c:v libx264 -c:a aac "$TEST_DIR/test.mp4"
ffmpeg -loglevel error -f lavfi -i color=red:s=768x768 -frames:v 1 -threads 1 "$TEST_DIR/face.png"
node_modules/.bin/esbuild server.cjs --bundle --platform=node --outfile="$TEST_DIR/test.cjs" --alias:@sogni-ai/sogni-client=./tests/fixture.cjs
node "$TEST_DIR/test.cjs" & pid=$!
trap 'kill "$pid" || true; rm -rf "$TEST_DIR"' EXIT
wait_for_worker
python -u tests/storyboard.py
python -u tests/research.py
python -u tests/screenwriter-vision.py
python -u tests/prompt-references.py
python -u tests/cloud-ui.py
python -u tests/history-video.py
python -u tests/feed-playback.py
python -u tests/history-regression.py
python -u tests/backup.py
kill "$pid"
wait "$pid" || true
export DATA_DIR="$TEST_DIR/live-data"
node_modules/.bin/esbuild server.cjs --bundle --platform=node --outfile="$TEST_DIR/live.cjs" --alias:@sogni-ai/sogni-client=./tests/live-fixture.cjs
node "$TEST_DIR/live.cjs" & pid=$!
wait_for_worker
python -u tests/hosted-mcp.py

kill "$pid"
wait "$pid" || true
export DATA_DIR="$TEST_DIR/writer-data"
node --require ./tests/writer-offline.cjs "$TEST_DIR/test.cjs" & pid=$!
wait_for_worker
python -u tests/writer-workspace.py
python -u tests/video-controls.py
python -u tests/sdk-queue.py
node tests/continuous-export.cjs
node --test tests/join-grid.cjs
python -u tests/long-export.py
