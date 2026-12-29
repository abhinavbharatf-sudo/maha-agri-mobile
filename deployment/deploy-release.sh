#!/usr/bin/env bash
# deploy-release.sh (v2) — P1-02 strict DOCROOT allowlist + confirmation gate + DRY_RUN default
set -euo pipefail
SITE_KEY="${1:?Usage: deploy-release.sh <main|careers> <archive> <docroot> <stage-dir>}"
ARCHIVE="${2:?}"
DOCROOT="${3:?}"
STAGE_DIR="${4:?}"
DRY_RUN="${DRY_RUN:-true}"
CONFIRM_PROD_MUTATION="${CONFIRM_PROD_MUTATION:-NO}"

case "$SITE_KEY" in
  main)    APPROVED_ROOT="/home/abhinavb/public_html" ;;
  careers) APPROVED_ROOT="/home/abhinavb/careers.abfindiagov.org" ;;
  *) echo "ERROR: invalid SITE_KEY '$SITE_KEY' (must be main or careers)" >&2; exit 1 ;;
esac

# Fail closed: exact allowlist check before any filesystem operation
case "$DOCROOT" in
  /home/abhinavb/public_html|/home/abhinavb/careers.abfindiagov.org) ;;
  *) echo "ERROR: DOCROOT '$DOCROOT' rejected (not in approved allowlist)" >&2; exit 1 ;;
esac
[[ "$DOCROOT" == "$APPROVED_ROOT" ]] || { echo "ERROR: SITE_KEY '$SITE_KEY' does not match DOCROOT '$DOCROOT'" >&2; exit 1; }
[[ "$DOCROOT" != *".."* ]] || { echo "ERROR: path traversal rejected" >&2; exit 1; }
test -f "$ARCHIVE" || { echo "ERROR: archive not found: $ARCHIVE" >&2; exit 1; }

if [[ "$DRY_RUN" == "true" ]]; then
  echo "[DRY-RUN] Verified SITE_KEY=$SITE_KEY DOCROOT=$DOCROOT"
  echo "[DRY-RUN] Would extract $ARCHIVE -> $STAGE_DIR and rsync (preserving .htaccess, cgi-bin/, .well-known/, php.ini, .user.ini)"
  tar -tzf "$ARCHIVE"
  exit 0
fi

[[ "$CONFIRM_PROD_MUTATION" == "YES_I_APPROVE" ]] || {
  echo "ERROR: real mutation blocked — set CONFIRM_PROD_MUTATION=YES_I_APPROVE explicitly" >&2
  exit 1
}

test ! -L "$DOCROOT" || { echo "ERROR: refusing to deploy through symlink DOCROOT" >&2; exit 1; }
rm -rf -- "$STAGE_DIR" && mkdir -p -- "$STAGE_DIR"
tar -xzf "$ARCHIVE" -C "$STAGE_DIR"
test -f "$STAGE_DIR/index.html" || { echo "ERROR: staging index.html missing" >&2; exit 1; }

rsync -a --delete-after \
  --exclude='.htaccess' \
  --exclude='cgi-bin/' \
  --exclude='.well-known/' \
  --exclude='php.ini' \
  --exclude='.user.ini' \
  "$STAGE_DIR/" "$DOCROOT/"

echo "OK: deployed $ARCHIVE to $DOCROOT (hosting config preserved)"
