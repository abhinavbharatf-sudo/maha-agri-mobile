#!/usr/bin/env bash
# verify-checksum.sh (v2) — P2-01 safe realpath resolution before cd
set -euo pipefail
MANIFEST_ARG="${1:?Usage: verify-checksum.sh <manifest-file> [base-dir]}"
BASE_DIR="${2:-.}"

test -r "$MANIFEST_ARG" || { echo "ERROR: manifest missing or unreadable: $MANIFEST_ARG" >&2; exit 1; }
test -d "$BASE_DIR" || { echo "ERROR: base directory not found: $BASE_DIR" >&2; exit 1; }

if command -v realpath >/dev/null 2>&1; then
  MANIFEST_ABS="$(realpath -- "$MANIFEST_ARG")"
elif command -v readlink >/dev/null 2>&1; then
  MANIFEST_ABS="$(readlink -f -- "$MANIFEST_ARG")"
else
  MANIFEST_ABS="$(cd -- "$(dirname -- "$MANIFEST_ARG")" && pwd)/$(basename -- "$MANIFEST_ARG")"
fi

test -s "$MANIFEST_ABS" || { echo "ERROR: manifest is empty: $MANIFEST_ABS" >&2; exit 1; }
(cd -- "$BASE_DIR" && sha256sum -c -- "$MANIFEST_ABS")
echo "OK: all checksums verified against $MANIFEST_ABS"
