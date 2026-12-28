#!/usr/bin/env bash
# preflight.sh (v2) — Fail-closed pre-deployment environment validation
set -euo pipefail

APP_ENV="${APP_ENV:-production}"
: "${VITE_API_BASE_URL:?VITE_API_BASE_URL is required}"
: "${VITE_SUPABASE_URL:?VITE_SUPABASE_URL is required}"
: "${VITE_TURNSTILE_SITE_KEY:?VITE_TURNSTILE_SITE_KEY is required}"

[[ "$VITE_API_BASE_URL" == https://* ]] || { echo "ERROR: VITE_API_BASE_URL must use https://" >&2; exit 1; }
echo "$VITE_API_BASE_URL" | grep -qiE 'localhost|127\.0\.0\.1' && { echo "ERROR: localhost forbidden" >&2; exit 1; }
echo "$VITE_SUPABASE_URL" | grep -qi 'dmtetjahbxedugszztla' && { echo "ERROR: quarantined Supabase ref forbidden" >&2; exit 1; }
if [[ "$APP_ENV" == "production" ]] && echo "$VITE_TURNSTILE_SITE_KEY" | grep -qE '^[123]x0{10,}'; then
  echo "ERROR: Turnstile test sitekey forbidden in production" >&2; exit 1
fi
echo "OK: preflight validation passed for APP_ENV=${APP_ENV}"
