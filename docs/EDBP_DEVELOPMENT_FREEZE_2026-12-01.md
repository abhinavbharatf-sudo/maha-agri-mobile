# MAHA-AGRI — EDBP Development Freeze & Protection Policy
**Document Date:** 1 December 2026  
**Effective Date:** 1 December 2026  
**Module:** Exclusive District Business Partner (EDBP)  
**Active Priority Shift:** MAHA-AGRI Careers Portal & Recruitment Management System (RMS)  
**Approved Baseline Tag:** `MAHA-AGRI-APPROVED-BASELINE-2026-11-28-R1` (`b5a5ce6b3229d2203edf81a31e51df574179f4a0`)  
**Feature Branch:** `feat/exclusive-district-business-partner`  
**Checkpoint Branch:** `checkpoint/edbp-freeze-2026-12-01`  
**Staging Target:** `vlpschmvotaunsxcunnn` (100% Untouched by EDBP)  
**Production Target:** `dmtetjahbxedugszztla` (Strictly Quarantined & 100% Untouched)

---

## A. Freeze Declaration

Exclusive District Business Partner (EDBP) development is **temporarily paused / frozen as of 1 December 2026** so that engineering focus can switch exclusively to completing and launching the **MAHA-AGRI Careers Portal**.

**Mandatory Freeze Mandate:**
- No further EDBP source code, database schema, authentication, UI/UX, workflow engine, API contract, Edge Function, migration, or deployment changes are authorized until the user explicitly authorizes resumption of EDBP development.
- EDBP Sprint 1B, Staging EDBP database migration, and any Production EDBP deployment remain strictly on **HOLD**.
- Existing EDBP implementation, tests, documentation, and uncommitted work-in-progress are preserved intact and checkpointed without destructive Git operations.

---

## B. Frozen Implementation Scope

The following EDBP components, logic, and artifacts are frozen and must remain preserved intact:

1. **All Five EDBP Applicant & Public UI Screens (plus Admin Management UI):**
   - `src/edbp/pages/PartnerInfoPage.tsx` — Partnership information overview, terms/disclaimers (non-government, non-franchise clarifications), and acceptance flow (`/district-partner/info`).
   - `src/edbp/pages/PartnerAuthPage.tsx` — WhatsApp OTP authentication UI with isolated session keys (`/district-partner/auth`).
   - `src/edbp/pages/PartnerProfilePage.tsx` — Partner Master Profile editor covering Sub-stages **3A** (Personal & Legal Entity Details) and **3B** (Geographic Base & Residential Address) (`/district-partner/profile`).
   - `src/edbp/pages/PartnerApplicationForm.tsx` — 8-section District Business Partner Application Form covering Sub-stage **3C** (District Partnership Selection), true section-validation progress tracking, and profile snapshot creation (`/district-partner/apply`).
   - `src/edbp/pages/PartnerApplicantDashboard.tsx` — Applicant Command Center dashboard (`/district-partner/dashboard`) with 16-stage tracker, profile completion gate, meeting slot booking UI, document upload UI, payment UI, and onboarding tasks UI.
   - `src/edbp/pages/PartnerAdminManagement.tsx` — Admin District Partner management view (`/admin/district-partners`, `/maha-agri/district-partners`).

2. **Core Workflow Engine, Types, API & Isolation:**
   - `src/edbp/types.ts` — Canonical EDBP workflow statuses, entity types, profile, application, document, meeting, payment, and onboarding models.
   - `src/edbp/workflowEngine.ts` — Approved 16-stage sequential workflow evaluator (`EDBP_STAGES`, `evaluateEdbpWorkflow`), profile completion validator (`isPartnerProfileComplete`, `getPartnerProfileMissingFields`), and Sub-stage `3A` / `3B` / `3C` gating (`evaluateApplicationSubStages`).
   - `src/edbp/api.ts` — Isolated EDBP API client with Sprint 1A `MOCK / NON-PROD` client-state persistence (`edbp_mock_*` / `localStorage`), profile snapshot handling, and zero live database mutations.
   - `src/lib/supabase/client.ts` (`partnerSupabase`) — Dedicated EDBP Supabase client with isolated storage key `maha_edbp_auth_token`.

3. **Routing & Navigation Entry Points:**
   - `src/App.tsx` — Dedicated `/district-partner/*`, `/admin/district-partners`, and `/maha-agri/district-partners` route bindings.
   - `src/components/layout/Header.tsx` — Desktop & mobile `"Become a District Partner"` CTA links routing to `/district-partner/info`.

4. **EDBP Edge Functions, Database Artifacts & Automated Tests:**
   - `supabase/functions/edbp-razorpay-webhook/index.ts` — EDBP Razorpay webhook implementation (not deployed).
   - `supabase/migrations/20261129000000_exclusive_district_business_partner_module.sql` — Proposed EDBP schema & RLS migration (HOLD — unexecuted).
   - `supabase/migrations/rollback_20261129000000_exclusive_district_business_partner_module.sql` — Surgical EDBP rollback script (HOLD — unexecuted).
   - `src/edbp/__tests__/edbpAuthRlsIsolation.test.mjs`
   - `src/edbp/__tests__/edbpCriticalSecurityRemediation.test.mjs`
   - `src/edbp/__tests__/edbpProfileFirst.test.mjs`
   - `src/edbp/__tests__/edbpSecurityRemediation.test.mjs`
   - `src/edbp/__tests__/edbpWorkflowSecurity.test.mjs`
   - All prior EDBP audit, security remediation, blueprint, Sprint 1A, and design-parity reports preserved in conversation artifacts.

---

## C. Locked Canonical Workflow (16 Stages)

The canonical 16-stage EDBP lifecycle in `src/edbp/workflowEngine.ts` is permanently locked. **Do not rename, reorder, add, or remove any stage:**

| Order | Stage Key | Canonical Label | Sub-Stages / Notes |
| :---: | :--- | :--- | :--- |
| 1 | `information_acceptance` | Information & Acceptance | Partnership Information & Acceptance |
| 2 | `whatsapp_auth` | WhatsApp Authentication | WhatsApp OTP Authentication (`edbp_verified_mobile`) |
| 3 | `application_form` | Application Form | Sub-stages **3A** & **3B** (Master Profile) + **3C** (Application Form) |
| 4 | `application_submission` | Application Submission | Final submission, snapshot capture, & application number |
| 5 | `admin_screening` | Admin Screening | Initial eligibility verification by Screening Staff |
| 6 | `meeting_booking` | Online Meeting Slot Booking | Atomic slot reservation by eligible applicant |
| 7 | `online_meeting` | Online Meeting | Video interview & expectation alignment |
| 8 | `final_evaluation` | Final Evaluation | 100-point multi-parameter scoring |
| 9 | `provisional_selection` | Provisional Selection | Management Provisional Selection issuance |
| 10 | `document_upload` | Document Upload | Entity-specific legal & registration KYC upload |
| 11 | `document_verification` | Document Verification | Inspection & verification of uploaded documents |
| 12 | `final_selection` | Final Selection | Executive Management Final Selection approval |
| 13 | `onboarding_payment` | Partner Onboarding Payment | Initiation via approved Razorpay adapter |
| 14 | `payment_verification` | Payment Verification | Server-side verification & receipt generation |
| 15 | `onboarding_training` | Partner Onboarding & Training | Agreement signing, orientation, & induction |
| 16 | `official_partner` | Official District Business Partner | Authorized District Partner activation |

- **Sub-stage Encapsulation:** Profile creation (`3A`) and completion (`3B`) remain internal sub-stages of Stage 3; application details remain Sub-stage `3C`.

---

## D. Known Unresolved Blockers (Sprint 1B Blocker Register)

All previously identified Sprint 1B blockers remain **OPEN / UNRESOLVED** and must **NOT** be marked completed without live verified evidence:

| ID | Blocker | Severity | Status |
| :---: | :--- | :---: | :---: |
| **B1** | **WhatsApp OTP-to-GoTrue Secure Session Architecture:** Dedicated EDBP Edge Function to issue verified GoTrue JWT sessions without touching shared `supabase/functions/whatsapp/index.ts`. | CRITICAL | **OPEN / HOLD** |
| **B2** | **Staging Database Schema & Migration Deployment:** Reviewing, reconciling, and deploying `edbp_partner_profiles` and EDBP tables/triggers to Staging (`vlpschmvotaunsxcunnn`) with explicit authorization. | CRITICAL | **OPEN / HOLD** |
| **B3** | **Live RLS Ownership Verification:** Enforcing `user_id = auth.uid()` across all EDBP tables with live authenticated JWT verification. | CRITICAL | **OPEN / HOLD** |
| **B4** | **Server-Side Profile ID Generation:** PostgreSQL atomic sequence `edbp_partner_profile_id_seq` producing `EDBP-P-YYYYMM-XXXX`. | HIGH | **OPEN / HOLD** |
| **B5** | **Single-Active-Application Database Constraint:** Partial unique index `idx_edbp_applications_single_active` enforced at database level. | HIGH | **OPEN / HOLD** |
| **B6** | **Snapshot Immutability:** Database trigger enforcing immutable `profile_snapshot` after submission. | HIGH | **OPEN / HOLD** |
| **B7** | **Profile Revision Ledger:** Append-only `edbp_application_profile_revisions` audit table and trigger. | HIGH | **OPEN / HOLD** |
| **B8** | **Authoritative Verification Status:** Server-enforced `verification_status` enum & transition control. | MEDIUM | **OPEN / HOLD** |
| **B9** | **Staff Role Separation:** Authoritative `is_edbp_staff()` / executive management separation in database RPCs & policies. | MEDIUM | **OPEN / HOLD** |
| **B10** | **Live Authenticated Multi-User Security Tests:** Automated REST/RPC tests proving cross-applicant isolation against Staging. | HIGH | **OPEN / HOLD** |
| **B11** | **Rollback Validation:** Verified clean execution and state restoration of EDBP rollback SQL on Staging. | MEDIUM | **OPEN / HOLD** |
| **B12** | **Cross-Tab Session Concurrency:** `BroadcastChannel` / `storage` event handling for concurrent tabs in `partnerSupabase`. | LOW | **OPEN / HOLD** |
| **B13** | **Direct Route Guard in `PartnerProfilePage.tsx`:** Immediate mount redirect to `/district-partner/auth` if unauthenticated. | LOW | **OPEN / HOLD** |
| **B14** | **In-Memory Deep Clone for `profile_snapshot`:** Use `structuredClone()` client-side before dispatch. | LOW | **OPEN / HOLD** |

---

## E. Sprint & Environment Status

| Track / Milestone | Current Status | Notes |
| :--- | :---: | :--- |
| **Sprint 1A (UI Foundation & Client State)** | **ACCEPTED** | Accepted per `MAHA_AGRI_EDBP_SPRINT_1A_FINAL_AUDIT_REPORT.md` (55/55 EDBP unit tests + 547/547 Careers tests). |
| **EDBP UI/UX Careers Design-Parity Redesign** | **PRESERVED / PENDING FINAL VISUAL SIGN-OFF** | Layout polish, true 0-of-8 validation progress logic, `UserIcon` collision fix, and compliance edits preserved; final visual sign-off paused due to Careers priority switch. |
| **Sprint 1B (Live Auth Bridge, Schema, RLS)** | **HOLD** | Strictly paused until explicit re-authorization after Careers Portal launch. |
| **Staging Database Migration (EDBP)** | **HOLD** | Zero EDBP SQL executed on Staging (`vlpschmvotaunsxcunnn`). |
| **Production Deployment (EDBP)** | **HOLD** | Production (`dmtetjahbxedugszztla`) strictly quarantined and untouched. |

---

## F. Strict Protection Rules During Careers Priority Development

1. **Protected EDBP-Only Paths (Do NOT Modify During Careers Work):**
   - `src/edbp/**`
   - `supabase/functions/edbp-razorpay-webhook/**`
   - `supabase/migrations/20261129000000_exclusive_district_business_partner_module.sql`
   - `supabase/migrations/rollback_20261129000000_exclusive_district_business_partner_module.sql`
   - `docs/EDBP_DEVELOPMENT_FREEZE_2026-12-01.md`
2. **Protected Shared Files (Special Care Required):**
   - `src/App.tsx`
   - `src/components/layout/Header.tsx`
   - `src/lib/supabase/client.ts`
   - Do not modify these files unless explicitly justified for Careers work. Any justified edit must remain strictly scoped and preserve all EDBP routes, `"Become a District Partner"` navigation links, and `partnerSupabase` authentication isolation (`maha_edbp_auth_token`).
3. **Mandatory Milestone Verification Check:**
   - After each meaningful Careers implementation milestone, verify:
     - `git diff -- src/edbp` (must return empty)
     - Check EDBP migration and `supabase/functions/edbp-razorpay-webhook/` paths remain unmodified
     - Confirm `feat/exclusive-district-business-partner` uncommitted EDBP work and `checkpoint/edbp-freeze-2026-12-01` remain intact.
4. **Careers Operational Mandates:**
   - Active priority is strictly **Careers Portal** only.
   - Authentication remains **WhatsApp Business API OTP only** (no SMS provider or SMS fallback).
   - No Staging or Production mutations without explicit human authorization.
