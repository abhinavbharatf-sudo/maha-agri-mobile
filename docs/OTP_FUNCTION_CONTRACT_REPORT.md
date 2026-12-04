# MAHA-AGRI — OTP Function Contract Report (Phase 3)

## 1. Root Mismatch Inspected

| Dimension | Track A / `phase0` Standalone Variant | Baseline (`514061a`) / `remediation-20261203` Variant | Selected Canonical Phase 3 Contract |
| --- | --- | --- | --- |
| **Edge Function Name** | `send-letter-signing-otp` *(only existed in `phase0-baseline-reconciliation`, absent from `514061a`, `project/`, and `remediation-20261203`)* | `whatsapp` *(present in `514061a` and remote repo)* | **`whatsapp`** (zero remote function rename required) |
| **Action Routing** | Direct function endpoint (`POST /functions/v1/send-letter-signing-otp`) | `whatsapp` Edge Function action `issueLetterSigningOtp` (`supabase.functions.invoke('whatsapp', { body: { action: 'issueLetterSigningOtp', ... } })`) | **`action: 'issueLetterSigningOtp'`** |
| **Request Parameter** | `letterId` (camelCase) | `letter_id` (snake_case), `channel` | Canonical **`letter_id`** UUID (Edge Function also accepts `letterId` camelCase alias cleanly) |
| **Client Caller** | `phase0/src/careers/lib/api.ts:4064` | `AppointmentLetters.tsx:141` | **`AppointmentLetters.tsx:141`** (`action: 'issueLetterSigningOtp'`, `letter_id`) |
| **SQL RPC Definitions (`20261202040000`)** | `rms_issue_letter_signing_otp(p_letter_id uuid, p_caller_user_id uuid, p_channel text)` + `rms_sign_provisional_appointment_letter(...)` | Identical RPC names (`service_role` only for issuer) | **`20261202040000` Track A RPCs** (compatible without SQL changes) |
| **WhatAPI Failure Behavior** | `HTTP 502` fail-closed | `remediation-20261203` returned `HTTP 200 success: true` with `delivery_error` | **`HTTP 502`** fail-closed (`WHATSAPP_DELIVERY_FAILED`) + `masked_mobile` + **zero plaintext OTP** |

---

## 2. Final End-to-End OTP Security Contract

1. **Client Initiation (`src/careers/dashboard/AppointmentLetters.tsx`):**
   - Invokes `client.functions.invoke('whatsapp', { body: { action: 'issueLetterSigningOtp', letter_id: signingLetter.id, channel: 'whatsapp' } })`.
   - Never generates client-side OTPs or writes to `sessionStorage`.
   - Unwraps `{ data, error: invokeErr }`, captures `challenge_id` & `expires_at` in React state, clears prior OTP input on resend, and validates non-expired `otpExpiresAt` + non-empty `challengeId` before signing.
2. **Edge Function Handler (`supabase/functions/whatsapp/index.ts`):**
   - Verifies non-empty `SUPABASE_URL` & `SUPABASE_SERVICE_ROLE_KEY`.
   - Requires `Authorization: Bearer <token>` (`401`), resolves user via `supabase.auth.getUser(token)` (`401` on invalid/expired JWT).
   - Validates UUID format on `letter_id` (`400` `INVALID_LETTER_ID`).
   - Invokes `service_role` RPC `rms_issue_letter_signing_otp` with server-verified `p_caller_user_id: user.id`.
   - Maps RPC error codes cleanly: `FORBIDDEN`/`UNAUTHORIZED` -> `403`, `RATE_LIMITED`/`COOLDOWN_ACTIVE` -> `429`, other business errors -> `400`.
   - Dispatches WhatsApp template via `callWhatApiWebhook(...)`. If webhook delivery throws, fails closed with **`502 WHATSAPP_DELIVERY_FAILED`**.
   - Returns `{ success: true, challenge_id, expires_at, letter_number, masked_mobile }` — never returns `otp_code`.
3. **Database Challenge Lifecycle & Signing (`Track A` `20261202040000` + `api.ts:signProvisionalAppointmentLetter`):**
   - `rms_issue_letter_signing_otp`: `REVOKE ALL` from `PUBLIC, anon, authenticated`; `GRANT EXECUTE` to `service_role` only. Enforces owner check, invalidates prior unconsumed challenges for `(letter_id, candidate_user_id)`, enforces max 5 requests / 15 min (`RATE_LIMITED`), stores salted `SHA-256` digest in `rms_letter_signing_otps`, sets 10-minute TTL (`expires_at`).
   - `rms_sign_provisional_appointment_letter`: `SECURITY DEFINER SET search_path = public, extensions, pg_temp`. Enforces `auth.uid()`, owner match, `letter_version_hash`, 10-minute expiry (`OTP_EXPIRED`), 5-attempt lockout (`OTP_MAX_ATTEMPTS`), and atomic single-use consumption (`consumed_at = now()`).

---

## 3. Local Validation Results

1. **Static & Contract Suite (`src/careers/portal/__tests__/otpFunctionContractAndSecurity.test.mjs`):** **3/3 PASS (`exit 0`)**.
2. **Live PostgreSQL `17.12` Runtime OTP Suite (`phase3_track_a_validation.mjs` on Staging baseline + Track A):** **`10/10` boolean security assertions `true` (`exit 0`)**:
   - `authenticated_blocked_from_issuer_rpc: true`
   - `authenticated_blocked_from_otp_table: true`
   - `wrong_owner_issue_forbidden: true` (`FORBIDDEN`)
   - `issue_returns_challenge_and_6digit_for_webhook: true`
   - `prior_challenge_invalidated_and_hashed: true`
   - `wrong_otp_rejected_with_attempts: true` (`attempts_remaining: 4`)
   - `lockout_after_5_attempts: true` (`OTP_MAX_ATTEMPTS`)
   - `expired_otp_rejected: true` (`OTP_EXPIRED`)
   - `rate_limit_triggered_after_5_in_15m: true` (`RATE_LIMITED`)
   - `valid_sign_succeeded_and_replay_blocked: true` (`ALREADY_SIGNED`)
3. Remote Edge Function deployment was **NOT** executed per Phase 3 Section F.
