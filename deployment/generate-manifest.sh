#!/usr/bin/env bash
# generate-manifest.sh (v2) — P3-01 null-delimited SHA-256 manifest generator
set -euo pipefail
PKG_DIR="${1:-release-pkg}"
ARCHIVE="${2:-abf-release.tar.gz}"
test -d "$PKG_DIR" || { echo "ERROR: package directory not found: $PKG_DIR" >&2; exit 1; }
test -f "$ARCHIVE" || { echo "ERROR: archive not found: $ARCHIVE" >&2; exit 1; }

(
  cd -- "$PKG_DIR"
  find . -type f ! -name 'build-SHA256SUMS.txt' -print0 | LC_ALL=C sort -z | xargs -0 sha256sum
) > "$PKG_DIR/build-SHA256SUMS.txt"

sha256sum -- "$ARCHIVE" > "${ARCHIVE}.sha256"
echo "OK: generated null-delimited SHA-256 manifests"
