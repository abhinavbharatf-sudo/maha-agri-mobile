#!/usr/bin/env bash
# package-allowlist.sh (v2) — Strictly allowlist production SPA assets only
set -euo pipefail
DIST_DIR="${1:-dist}"
OUT_DIR="${2:-release-pkg}"
ARCHIVE="${3:-abf-release.tar.gz}"
RELEASE_SHA="${4:-UNKNOWN}"

test -f "$DIST_DIR/index.html" || { echo "ERROR: missing $DIST_DIR/index.html" >&2; exit 1; }
test -f "$DIST_DIR/favicon.svg" || { echo "ERROR: missing $DIST_DIR/favicon.svg" >&2; exit 1; }
test -d "$DIST_DIR/assets" || { echo "ERROR: missing $DIST_DIR/assets" >&2; exit 1; }

rm -rf -- "$OUT_DIR" && mkdir -p -- "$OUT_DIR/assets"
cp -- "$DIST_DIR/index.html" "$OUT_DIR/index.html"
cp -- "$DIST_DIR/favicon.svg" "$OUT_DIR/favicon.svg"
cp -r -- "$DIST_DIR/assets/." "$OUT_DIR/assets/"

for forbidden in candidate-portal-preview.html preview-step1-master-profile.html test-step2-verification.html .htaccess; do
  if [[ -e "$OUT_DIR/$forbidden" ]]; then
    echo "ERROR: Forbidden file detected in allowlist package: $forbidden" >&2
    exit 1
  fi
done

printf '%s\n' "$RELEASE_SHA" > "$OUT_DIR/RELEASE_SHA.txt"
tar -czf "$ARCHIVE" -C "$OUT_DIR" .
echo "OK: packaged $ARCHIVE"
