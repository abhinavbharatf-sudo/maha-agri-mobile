#!/usr/bin/env bash
# verify-live.sh (v2) — P2-03 bounded timeouts, retries, strict HTTP 200 / 404 assertions
set -euo pipefail
DOMAIN="${1:?Usage: verify-live.sh <https://domain> <main|careers>}"
SITE_KEY="${2:?}"

[[ "$DOMAIN" == https://* ]] || { echo "ERROR: domain must use https://" >&2; exit 1; }
CURL_OPTS=(--silent --show-error --connect-timeout 10 --max-time 15 --retry 2 --retry-delay 2)

if [[ "$SITE_KEY" == "main" ]]; then
  ROUTES=("/" "/careers" "/district-partner" "/contact")
elif [[ "$SITE_KEY" == "careers" ]]; then
  ROUTES=("/" "/home" "/careers" "/login" "/district-partner")
else
  echo "ERROR: invalid SITE_KEY '$SITE_KEY'" >&2; exit 1
fi

for r in "${ROUTES[@]}"; do
  code="$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' "${DOMAIN}${r}")"
  echo "GET ${DOMAIN}${r} -> HTTP ${code}"
  [[ "$code" -eq 200 ]] || { echo "FAIL: expected HTTP 200 for ${r}, got ${code}" >&2; exit 1; }
done

miss_code="$(curl "${CURL_OPTS[@]}" -o /dev/null -w '%{http_code}' "${DOMAIN}/assets/does-not-exist.js")"
echo "GET ${DOMAIN}/assets/does-not-exist.js -> HTTP ${miss_code}"
[[ "$miss_code" -eq 404 ]] || { echo "FAIL: expected HTTP 404 for missing asset, got ${miss_code}" >&2; exit 1; }
echo "OK: live verification passed for ${DOMAIN}"
