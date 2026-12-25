#!/bin/bash
# Run from the studio directory with Node dependencies, FFmpeg and Python Playwright installed.
set -eu
bash bundle.sh
tmp=$(mktemp -d)
export TEST_DIR="$tmp"
if command -v javac >/dev/null; then
 javac -d "$tmp" android/VideoRange.java tests/VideoRangeTest.java
 java -cp "$tmp" studio.takechain.queue.VideoRangeTest
 javac -d "$tmp" android/SogniHeaders.java tests/SogniHeadersTest.java
 java -cp "$tmp" studio.takechain.queue.SogniHeadersTest
 javac -d "$tmp" android/QueueRun.java tests/QueueRunTest.java
 java -cp "$tmp" studio.takechain.queue.QueueRunTest
 javac -d "$tmp" android/ReferenceInputs.java android/MediaNotes.java tests/ReferenceInputsTest.java
 java -cp "$tmp" studio.takechain.queue.ReferenceInputsTest
fi
node_modules/.bin/esbuild client.js --bundle --alias:@sogni-ai/sogni-client=./tests/mockclient.js --outfile="$tmp/mockapp.js"
ffmpeg -loglevel error -f lavfi -i testsrc2=s=320x180:r=24 -f lavfi -i sine=frequency=440 -t 15.083 -c:v libx264 -c:a aac "$tmp/test.mp4"
ffmpeg -loglevel error -i "$tmp/test.mp4" -t 4 -c copy "$tmp/motion.mp4"
ffmpeg -loglevel error -f lavfi -i color=red:s=768x768 -frames:v 1 -threads 1 "$tmp/face.png"
export DATA_DIR="$tmp/data"
export FFMPEG=${FFMPEG:-ffmpeg}
node_modules/.bin/esbuild server.cjs --bundle --platform=node --outfile="$tmp/test.cjs" --alias:@sogni-ai/sogni-client=./tests/fixture.cjs
node "$tmp/test.cjs" & pid=$!
trap 'kill "$pid" || true' EXIT
python -u tests/recovery.py
python -u tests/batch.py
python -u tests/history.py
python -u tests/history-video.py
python -u tests/feed-playback.py
python -u tests/history-regression.py
python -u tests/restore-external.py
python -u tests/settings.py
python -u tests/docker-account.py
python -u tests/backup.py
python -u tests/studio.py
python -u tests/persona-preview.py
python -u tests/character-sheet.py
python -u tests/sheet-request.py
python -u tests/reuse.py
python -u tests/reuse-seconds.py
python -u tests/archive-ui.py
python -u tests/create-reset.py
python -u tests/recover-references.py
python -u tests/remote-copies.py
python -u tests/styles.py
python -u tests/styles-named.py
python -u tests/saved-store.py
python -u tests/saved-ui.py
python -u tests/prompt-results.py
python -u tests/learning.py
python -u tests/reverse-ui.py
python -u tests/reverse-engine.py
python -u tests/reverse-studio.py
python -u tests/remake-studio.py
node --test tests/reuse-seconds.mjs tests/reference-recovery.mjs tests/coverage.mjs tests/image-references.mjs tests/cloud-upload.mjs tests/cloud-runtime.mjs tests/text-video.mjs tests/video-sizes.mjs tests/style-test.mjs
python -u tests/whole-studio.py
python -u tests/create-order.py
python -u tests/default-workflows.py
python -u tests/model-defaults.py
python -u tests/workflow-icons.py
python -u tests/image-size.py
python -u tests/video-controls.py
python -u tests/protected-ui.py
python -u tests/image-upload.py
python -u tests/cloud-inputs.py
python -u tests/cloud-ui.py
python -u tests/generate-now.py
python -u tests/cancel.py
python -u tests/sdk-queue.py
python -u tests/style-test-vision.py
python -u tests/style-capture.py
python -u tests/style-match-studio.py
python -u tests/local-join.py
node --test tests/join-grid.cjs
python -u tests/feedback-studio.py
python -u tests/screenwriter-vision.py
python -u tests/prompt-references.py
node --test tests/storyboard.mjs
node --test tests/h3-director.mjs tests/screenwriter.mjs tests/render-monitor.mjs tests/queue-recovery.mjs
node tests/sequences.mjs
node tests/archive-sync.cjs
node --test tests/reference-archive.cjs
node --test tests/sync-server.cjs tests/library-codec.mjs tests/history-metadata.mjs tests/history-import.mjs tests/history-media.mjs tests/archived-result.mjs tests/docker-inputs.cjs tests/run-selection.cjs tests/server-guard.cjs
python -u tests/sync-cross.py
python -u tests/sourcecuts.py
python -u tests/pair-ui.py
python -u tests/timeline.py
python -u tests/long-export.py
# Give storyboard tests a fresh Docker queue, independent of prior batch fixtures.
kill "$pid"
wait "$pid" || true
export DATA_DIR="$tmp/storyboard"
node "$tmp/test.cjs" & pid=$!
python -u tests/storyboard.py
