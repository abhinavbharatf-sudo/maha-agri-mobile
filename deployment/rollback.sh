#!/usr/bin/env bash
# rollback.sh (v2) — P1-02 DOCROOT allowlist + P2-05 post-rollback live verification
set -euo pipefail
SITE_KEY="${1:?Usage: rollback.sh <main|careers> <backup.tar.gz> <docroot>}"
BACKUP_ARCHIVE="${2:?}"
DOCROOT="${3:?}"
DRY_RUN="${DRY_RUN:-true}"
CONFIRM_PROD_MUTATION="${CONFIRM_PROD_MUTATION:-NO}"
SCRIPT_DIR="$(cd -- "$(dirname -- "$0")" && pwd)"

case "$SITE_KEY" in
  main)    APPROVED_ROOT="/home/abhinavb/public_html"; DOMAIN="https://abfindiagov.org" ;;
  careers) APPROVED_ROOT="/home/abhinavb/careers.abfindiagov.org"; DOMAIN="https://careers.abfindiagov.org" ;;
  *) echo "ERROR: invalid SITE_KEY '$SITE_KEY'" >&2; exit 1 ;;
esac

case "$DOCROOT" in
  /home/abhinavb/public_html|/home/abhinavb/careers.abfindiagov.org) ;;
  *) echo "ERROR: DOCROOT '$DOCROOT' rejected (not in approved allowlist)" >&2; exit 1 ;;
esac
[[ "$DOCROOT" == "$APPROVED_ROOT" ]] || { echo "ERROR: SITE_KEY '$SITE_KEY' does not match DOCROOT '$DOCROOT'" >&2; exit 1; }
[[ "$DOCROOT" != *".."* ]] || { echo "ERROR: path traversal rejected" >&2; exit 1; }
test -f "$BACKUP_ARCHIVE" || { echo "ERROR: backup archive not found: $BACKUP_ARCHIVE" >&2; exit 1; }

if [[ -f "${BACKUP_ARCHIVE}.sha256" ]]; then
  (cd -- "$(dirname -- "$BACKUP_ARCHIVE")" && sha256sum -c -- "$(basename -- "${BACKUP_ARCHIVE}.sha256")")
fi
tar -tzf "$BACKUP_ARCHIVE" >/dev/null

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY-RUN] Verified rollback plan: $BACKUP_ARCHIVE -> $DOCROOT (then verify $DOMAIN)"
  exit 0
fi

[[ "$CONFIRM_PROD_MUTATION" == "YES_I_APPROVE" ]] || {
  echo "ERROR: real rollback blocked — set CONFIRM_PROD_MUTATION=YES_I_APPROVE explicitly" >&2
  exit 1
}

test ! -L "$DOCROOT" || { echo "ERROR: refusing to rollback through symlink DOCROOT" >&2; exit 1; }
TMP_RESTORE="$(mktemp -d)"
trap 'rm -rf -- "$TMP_RESTORE"' EXIT
tar -xzpf "$BACKUP_ARCHIVE" -C "$TMP_RESTORE"
rsync -a --delete \
  --exclude='cgi-bin/' \
  --exclude='.well-known/' \
  "$TMP_RESTORE/" "$DOCROOT/"

# P2-05: Mandatory post-rollback live check (emergency alert on failure)
if ! bash "$SCRIPT_DIR/verify-live.sh" "$DOMAIN" "$SITE_KEY"; then
  echo "EMERGENCY: post-rollback live verification FAILED for $DOMAIN" >&2
  exit 2
fi
echo "OK: rolled back and verified $DOMAIN from $BACKUP_ARCHIVE"
