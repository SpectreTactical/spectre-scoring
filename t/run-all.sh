#!/bin/sh
# Run Spectre Scoring tests. Starts nothing else: test-qualifier.js serves the repo on 127.0.0.1:8765.
set -e
cd "$(dirname "$0")/.."
if [ ! -d node_modules/puppeteer-core ]; then
  npm install --no-fund --no-audit puppeteer-core@23
fi
node t/test-qualifier.js
node t/test-history.js
node t/test-stagedef.js
node t/test-live.js
