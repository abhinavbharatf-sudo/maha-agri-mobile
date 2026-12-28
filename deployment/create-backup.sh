#!/usr/bin/env bash
# create-backup.sh (v2) — P1-03 free-space guard, atomic temp file, integrity verify
# Defaults to DRY_RUN=true. Retention count requires explicit owner policy (default: 0 = no auto-delete).
set -euo pipefail
SITE_KEY="${1:?Usage: create-backup.sh <main|careers> <docroot> <backup-dir> <sha>}"
DOCROOT="${2:?}"
BACKUP_DIR="${3:?}"
SHA="${4:-manual}"
DRY_RUN="${DRY_RUN:-true}"
MIN_FREE_MB="${MIN_FREE_MB:-5120}"
RETENTION_KEEP="${RETENTION_KEEP:-0}" # 0 = do not auto-delete until owner confirms policy

case "$SITE_KEY" in
  main)    EXPECTED_ROOT="/home/abhinavb/public_html" ;;
  careers) EXPECTED_ROOT="/home/abhinavb/careers.abfindiagov.org" ;;
  *) echo "ERROR: invalid SITE_KEY '$SITE_KEY' (must be main or careers)" >&2; exit 1 ;;
esac

if [[ "$DOCROOT" != "$EXPECTED_ROOT" ]]; then
  echo "ERROR: DOCROOT '$DOCROOT' does not match approved path '$EXPECTED_ROOT' for '$SITE_KEY'" >&2
  exit 1
fi

TS="$(date -u +%Y%m%d-%H%M%S)"
ARCHIVE="${BACKUP_DIR}/${SITE_KEY}-backup-${TS}-${SHA:0:12}.tar.gz"
TMP_ARCHIVE="${ARCHIVE}.partial"

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY-RUN] Would check >=${MIN_FREE_MB}MB free on $BACKUP_DIR and create $ARCHIVE from $DOCROOT"
  exit 0
fi

mkdir -p -- "$BACKUP_DIR"
test -w "$BACKUP_DIR" || { echo "ERROR: backup directory not writable: $BACKUP_DIR" >&2; exit 1; }

AVAIL_MB="$(df -Pm -- "$BACKUP_DIR" | awk 'NR==2 {print $4}')"
if [[ -z "$AVAIL_MB" || "$AVAIL_MB" -lt "$MIN_FREE_MB" ]]; then
  echo "ERROR: insufficient disk space (${AVAIL_MB:-unknown}MB free; require >=${MIN_FREE_MB}MB)" >&2
  exit 1
fi

trap 'rm -f -- "$TMP_ARCHIVE"' EXIT
tar -czpf "$TMP_ARCHIVE" -C "$DOCROOT" .
tar -tzf "$TMP_ARCHIVE" >/dev/null
mv -- "$TMP_ARCHIVE" "$ARCHIVE"
sha256sum -- "$ARCHIVE" > "${ARCHIVE}.sha256"
echo "OK: backup created and verified -> $ARCHIVE"

# Safe retention (disabled unless RETENTION_KEEP >= 2 explicitly set by owner)
if [[ "$RETENTION_KEEP" -ge 2 ]]; then
  mapfile -t OLD < <(ls -1t -- "${BACKUP_DIR}/${SITE_KEY}-backup-"*.tar.gz 2>/dev/null | tail -n "+$((RETENTION_KEEP + 1))")
  for f in "${OLD[@]:-}"; do
    [[ -n "$f" && "$f" != "$ARCHIVE" ]] || continue
    rm -f -- "$f" "${f}.sha256"
    echo "PRUNED: $f"
  done
fi
