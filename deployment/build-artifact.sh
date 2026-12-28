#!/usr/bin/env bash
# build-artifact.sh (v2) — Clean deterministic frontend build with P2-04 script guard
set -euo pipefail
test -f package.json || { echo "ERROR: package.json not found" >&2; exit 1; }

node -e "
  const p = require('./package.json');
  for (const s of ['typecheck', 'test:unit', 'build']) {
    if (!p.scripts || !p.scripts[s]) {
      console.error('ERROR: Missing required npm script in package.json: ' + s);
      process.exit(1);
    }
  }
"

npm ci --no-audit --no-fund
npm run typecheck
npm run test:unit
VITE_ENABLE_DUMMY_OTP=false npm run build
test -f dist/index.html || { echo "ERROR: dist/index.html missing" >&2; exit 1; }
echo "OK: build complete"
