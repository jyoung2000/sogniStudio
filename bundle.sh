#!/bin/bash
set -e
cp node_modules/@ffmpeg/core/dist/umd/ffmpeg-core.{js,wasm} web/
node_modules/.bin/esbuild client.js --bundle --minify --alias:isomorphic-ws=./socket.js --outfile=web/app.js
node_modules/.bin/esbuild server.cjs --bundle --platform=node --outfile=worker.cjs --external:bufferutil --external:utf-8-validate
