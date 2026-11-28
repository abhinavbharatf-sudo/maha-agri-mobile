# MAHA-AGRI — Master Approved Development Baseline Lock
## Comprehensive Government Digital Operations Platform Baseline
**Lock Date:** 28 November 2026  
**Repository Branch:** `baseline/maha-agri-approved-2026-11-28`  
**Git Tag:** `MAHA-AGRI-APPROVED-BASELINE-2026-11-28`  
**Previous Baseline Tag:** `BASELINE-RMS-LOCKED-20261123` (Commit `81ca899`)  
**Target Environment:** Staging Supabase (`vlpschmvotaunsxcunnn`) Verified | Production Supabase (`dmtetjahbxedugszztla`) Quarantined & Untouched  

---

## 1. Executive Summary & Purpose

This document serves as the permanent, authoritative development baseline record for the entire **MAHA-AGRI Government Digital Operations Platform** up to **28 November 2026**.

This baseline supersedes all previous intermediate checkpoints and establishes an immutable reference point. It encompasses:
1. **Core Enterprise Architecture & Infrastructure:** Universal audit logging, PostGIS spatial data schemas, NestJS modular backend, and Flutter mobile API contracts.
2. **Third-Party Integrations:** Razorpay Webhook Idempotency with replay protection, Meta WhatsApp Cloud API template notifications, and Verhoeff/Aadhaar zero-knowledge HMAC tokenization.
3. **Core Digital Operations:** District and Taluka quota governance, geographic validation, and staff RBAC matrix.
4. **Recruitment Management System (RMS):** 7 core administrative workspaces, interviewer assignment scopes, final selection workflows, and booked-slot RLS security.
5. **Candidate Recruitment Portal & Dashboard:** Multi-application tracker, 9-stage sequential recruitment stepper, null-safe chronological sorting, mathematical KPI accuracy, and responsive enterprise UI.

---

## 2. Baseline Boundaries & Scope of Coverage

### A. Pre-Existing Master Development (Preserved & Intact)
* **Pre-Migration Baseline:** Commits up to `efcbbb4` (11 November 2026).
* **Enterprise RMS & Platform Lock:** Commit `81ca899` (`BASELINE-RMS-LOCKED-20261123`).
  - 7 administrative workspaces: Applications, Interview Schedule, Evaluations, Panel Assignment, Document Verification, Training, and Final Selection.
  - Candidate reschedule workflow (`rms_request_reschedule`, `rms_review_reschedule_request`, `rms_resolve_candidate_application`).
  - 10-minute post-end-time grace period and interview duration persistence (20m/30m/45m).
  - Schema migrations 1 to 5 tracked in `public._maha_migration_history`.

### B. Subsequent Approved Development (23 November 2026 to 28 November 2026)
* **Surgical Name Prefill & Location Preference (Commits `121d89c`, `82f418b`, `011849f`):**
  - Name prefilling from verified candidate profiles into application drafts.
  - HR location preference configuration (District-wise and Taluka-wise posting levels).
  - Strict backend duplicate prevention and geographic Taluka validation.
  - 10-point comprehensive verification suite (`surgicalCompleteTenPointVerification.test.mjs`).
* **Canonical Recruitment Lifecycle Engine (`src/careers/lib/recruitmentLifecycle.ts`):**
  - Strict 9-stage sequential recruitment engine:
    1. Application Submitted
    2. Application Payment
    3. Interview Process
    4. Selection Decision (formerly Selection Result)
    5. Document Verification
    6. Provisional Call Letter
    7. Onboarding Process
    8. Training & Induction
    9. Final Joining Letter
  - Lock/prerequisite gating logic: dependent stages are locked until preceding requirements are confirmed.
  - Multi-application isolation: each application maintains independent stage progression.
  - Terminal state handling: `rejected` and `on_hold` statuses halt progression cleanly.
* **Database Security & RLS Migrations:**
  - `20261126001000_secure_booked_slot_candidate_read_access.sql`: Enables authenticated candidates to read their own booked slots even when marked `full` or `booked`.
  - `20261126002000_rms_record_final_selection_waitlist.sql`: RBAC-preserving stored procedure for persisting all 4 HR decisions (`selected`, `rejected`, `wait_list`, `on_hold`) with audit trails and notification triggers.
  - Associated rollback scripts for zero-risk recovery.
* **Candidate Dashboard Enterprise UI/UX Refinement (`src/careers/dashboard/`):**
  - Premium modern UI aligned with enterprise standards.
  - Total Applications KPI: counts distinct Submitted and Draft applications (`X Submitted • Y Drafts`).
  - Active Applications KPI: strictly adheres to recruitment lifecycle (excludes drafts and terminal states).
  - Applications Requiring Action KPI: deduplicated distinct application count with action items.
  - Null-safe chronological sorting: Submitted applications sorted strictly by `submitted_at`; Drafts sorted strictly by `created_at`; invalid/missing dates sorted to bottom with `"Date Pending"` display.
  - Both navigation controls preserved: Header `"View All"` link and bottom expandable list (`"Show all X applications ↓"` / `"Show fewer ↑"`).
  - Fully responsive across desktop (1440×900), laptop (1024×768), tablet (768×1024), and mobile (390×844).

---

## 3. Cryptographic and Environmental Invariants

1. **Production Supabase Certificate:**
   - Path: `project/supabase/prod-ca-2021.crt`
   - Algorithm: SHA-256
   - Expected Hash: `700723581420DD1AC98FD7E9AC529F0EF210EADCAF87FC868A3AD7D114C2F3B7`
   - Status: **VERIFIED & UNCHANGED (Byte-for-byte identical)**
2. **Production Isolation:**
   - Production Database Reference: `dmtetjahbxedugszztla` (100% Quarantined, Read-Only, Untouched).
   - Staging Database Reference: `vlpschmvotaunsxcunnn` (Development and verification target only).
3. **Secret Hygiene:**
   - No `.env`, `.env.local`, `.env.staging`, or raw API keys/tokens are committed. All secrets remain strictly in secure vault/environment storage.

---

## 4. Verification and Quality Assurance Results

| Check / Suite | Target Command | Result | Details |
|---|---|---|---|
| **Unit & Regression Tests** | `node --test src/careers/portal/__tests__/*.test.mjs` | **PASS (547/547)** | 51 test suites, 0 failures, 0 skipped |
| **TypeScript Compilation** | `npx tsc --noEmit` | **PASS (Code 0)** | Zero type errors across entire codebase |
| **Production Build** | `npm run build` | **PASS (Code 0)** | Clean Vite production bundle in 34.05s |
| **Production Certificate** | `Get-FileHash supabase/prod-ca-2021.crt` | **PASS (Match)** | Hash: `700723581420...C2F3B7` |
| **Browser Responsive Tests** | Playwright / Chrome Headless | **PASS** | Validated across 1440×900, 1024×768, 768×1024, 390×844 |

---

## 5. Branch and Tag Governance

* **Baseline Branch:** `baseline/maha-agri-approved-2026-11-28`
* **Annotated Git Tag:** `MAHA-AGRI-APPROVED-BASELINE-2026-11-28`
* **Parent Commits:** `011849f`, `82f418b`, `121d89c`, `81ca899`
* **Immutability Mandate:**
  - This baseline branch and tag must NEVER be rebased, squashed, amended, or force-pushed.
  - Future development must branch off `baseline/maha-agri-approved-2026-11-28` or merge forward using standard fast-forward / non-destructive merge commits.
  - The Candidate Dashboard and Recruitment Lifecycle logic locked within this baseline are approved standards and must not be altered without explicit human written authorization.
