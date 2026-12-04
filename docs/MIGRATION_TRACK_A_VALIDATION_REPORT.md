# MAHA-AGRI — Migration Track A Validation & Set 2 Security Audit (Phase 3)

Performed strictly read-only against local ephemeral **PostgreSQL 17.12** (`phase3_track_a_validation.mjs`, restored from decrypted `staging_public.dump.enc`, cleaned up immediately afterward) plus static audit of Staging metadata (`staging_metadata.json`, `storage_metadata.json`) and quarantined Set 2 files. **Zero migration files were modified, zero Set 2 scripts were executed, and neither Staging nor Production was touched.**

---

## 1. Track A (`20261202010000`–`20261202040000`) Validation Summary

| Verification Gate | Exact Outcome | Exit Code | Notes |
| --- | --- | :---: | --- |
| **Forward Migration (`010000` -> `040000`)** | **4 / 4 PASS** | `0` | Applied cleanly over Staging `public` + `29` `_maha_migration_history` baseline |
| **Forward Idempotency (2nd Pass)** | **4 / 4 PASS** | `0` | All 4 migrations re-ran cleanly without errors |
| **Phase 1 Staging Verification Harness** (`phase1_staging_rls_and_concurrency_check.sql`) | **PASS** (`BEGIN; ... ROLLBACK;`) | `0` | All 14 out-of-band / Phase 1 tables RLS-enabled, 0 `USING(true)` on those 14 tables, `1` canonical `rms_book_interview_slot` overload |
| **Live OTP PostgreSQL Security Tests** | **10 / 10 PASS** | `0` | Verified `authenticated` denied direct OTP table/issuer RPC access (`FORBIDDEN`/`permission denied`), salted SHA-256 hashing, prior-challenge invalidation, 5-attempt lockout (`OTP_MAX_ATTEMPTS`), expiry (`OTP_EXPIRED`), 5/15m rate limit (`RATE_LIMITED`), and single-use replay protection (`ALREADY_SIGNED`) |
| **Reviewed Rollback Sequence** (`rollbacks_reviewed/*.reviewed.sql` + `010000` rollback) | **4 / 4 PASS** | `0` | Clean transactional rollback without introducing permissive `_all_access` policies or RLS disablement |

---

## 2. Residual Track A / Pre-Phase-1 Baseline Gaps (Transparently Reported)

Even though Track A passes all Phase 1 targets cleanly (`verification_harness_exit: 0`), Post-Track A full-schema PG `17.12` catalog inspection across **all** pre-existing `rms_*` tables surfaced three legacy baseline gaps from earlier migrations (not regressions introduced by Track A, and out of scope of Set 2):

1. **Legacy Permissive/`anon` Policies on Older `rms_*` Tables (`62` policies remaining after Track A reduced `69` -> `62`):**
   - E.g. `rms_application_notes`, `rms_application_stage_log`, `rms_application_status_log`, `rms_application_workflow_state`, `rms_payment_receipts`, `rms_notification_queue`, `rms_notification_delivery_log`, `rms_vacancy_audit`, `rms_drive_registrations`, etc. retain pre-Phase-1 `USING (true)` policies for `{authenticated}` or public catalog `{anon}` policies (`rms_interview_slots_anon_select`).
   - Also **`86` pre-Phase-1 `anon` table privileges** (`GRANT` metadata from `pg_dump`/baseline across `40` `rms_*` tables) and **`13` pre-Phase-1 `SECURITY DEFINER` functions** lacking `SET search_path` remain outside Track A's 14-table scope.
2. **Staging Out-of-Band Storage Policy Not Tracked in Git Migrations:**
   - Staging live catalog (`storage_metadata.json`) includes `candidate_docs_staff_select` (`bucket_id = 'candidate-docs' AND (is_admin() OR is_hr_or_admin() OR is_staff())`), **which is missing from Git `supabase/migrations/*.sql`**. Fresh databases/Production would deny HR/Interviewer `createSignedUrl` unless reconciled.

### Proposed SQL Patch (REPORTED ONLY — NOT APPLIED)
To close the Staging out-of-band `storage.objects` drift idempotently on Track A without modifying existing files yet:
```sql
-- Proposed Phase 1E+ Storage RLS Reconciliation (do not apply without separate approval)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'candidate_docs_staff_select'
  ) THEN
    CREATE POLICY "candidate_docs_staff_select"
      ON storage.objects FOR SELECT TO authenticated
      USING (
        bucket_id = 'candidate-docs'::text
        AND (public.is_admin() OR public.is_hr_or_admin() OR public.is_staff())
      );
  END IF;
END $$;
```
And separately (if desired as a future Track A+ hardening migration, **not** Set 2): explicitly revoke `anon` DML privileges on PII/operational `rms_*` tables and replace legacy `USING (true)` policies on `rms_application_notes` / `rms_payment_receipts` / `rms_notification_queue` using `is_admin() OR is_hr_or_admin() OR is_staff()`.

---

## 3. Separate Security Audit of Quarantined Set 2 (`20261203*`, `20261204*`)

**Status:** **QUARANTINED — NOT EXECUTED IN PHASE 3.** Static file-by-file inspection confirms the following defects:

1. **`20261203000000_rms_letter_signing_otp_security.sql`:**
   - Hard dependency on Track A (`rms_vacancy_holds`, `offer_response_status`, `vacancy_hold_id`); fails at runtime without `20261202*` and collides with `20261202040000`'s identical RPC names if stacked.
2. **`20261204000000_rms_explicit_grants_and_portability.sql`:**
   - `L19`: `GRANT SELECT ON public.rms_letter_signing_otps TO authenticated;` exposes challenge table metadata/hashes to client role.
   - `L82`: Fails on baseline (`public.rms_vacancy_holds` missing).
   - `L87-89`: Grants only `SELECT` (omits `INSERT`/`UPDATE`) on `rms_payments` to `authenticated`, breaking client fallback payment creation.
3. **`20261204000001_rms_workflow_mode_sync.sql`:**
   - `L74`: Fails on baseline (`jp.interview_workflow_mode` missing); stacked on Track A adds duplicate trigger `trg_rms_sync_effective_workflow_mode` alongside `20261202030000`'s `trg_sync_rms_application_workflow_mode`.
4. **`20261204000002_rms_rls_security_definer_hardening.sql`:**
   - **CRITICAL (`L111-129`):** Creates `"rms_apt_letters_auth_update"` (`FOR UPDATE TO authenticated` for application owner) without column restriction — **candidates can directly `PATCH` `signature_status = 'signed'`, `onboarding_payment_status = 'waived'`, or `letter_type = 'final'`**, bypassing OTP and HR verification.
   - **CRITICAL (`L48-55`):** Creates `"rms_letter_signing_otps_auth_select"` exposing `otp_hash` & `otp_salt` for candidate's active 6-digit OTP challenges.
   - **CRITICAL Bypass (`L227`):** Crashes standalone (`rms_vacancy_holds` missing) and omits `DROP POLICY` on legacy `USING (true)` policy names (`rms_notes_*`, `rms_wf_*`), leaving permissive OR-ed policies open; `ALTER FUNCTION ... SET search_path = public, pg_temp` (`L30`) excludes `extensions`.
5. **Quarantined Rollbacks (`rollback_20261203*` / `20261204*`):**
   - `rollback_20261203000000:15-95`: Restores 4-arg unverified OTP signing RPC.
   - `rollback_20261204000000:9-30`: Revokes all privileges from `authenticated, service_role` across 14 RMS tables & sequences.
   - `rollback_20261204000001:15-16`: Drops `effective_workflow_mode` data.
   - **`rollback_20261204000002:29-41` (CRITICAL):** `GRANT SELECT ON ... rms_letter_signing_otps, rms_appointment_letters, rms_applications, rms_candidate_profiles, rms_candidate_documents, rms_payments, rms_interview_evaluations ... TO anon;` — exposes PII, payments, and OTP hashes to anonymous unauthenticated callers.
