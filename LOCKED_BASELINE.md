# MAHA-AGRI Government Digital Operations Platform
# COMPLETE PROJECT CHANGESET BASELINE & FROZEN SPECIFICATIONS

**Status:** APPROVED, LOCKED & FROZEN  
**Baseline Date:** 23 November 2026  
**System Classification:** Production Government Digital Operations Platform  
**Target Development Environment:** MAHA-AGRI STAGING Supabase (`vlpschmvotaunsxcunnn`)  
**Quarantined Production Target:** ABF DIGITAL PRODUCTION Supabase (`dmtetjahbxedugszztla`) — 100% UNTOUCHED  

---

## 1. Baseline Checkpoint Identification & Development Period

* **Preceding Git Development Checkpoint:** Commit `efcbbb4` (11 November 2026, 23:22:38 +0530)  
  *Message:* `fix(ci): use direct git clone and authenticated push with SYNC_TOKEN in selective sync`
* **Preceding Documentation Checkpoint:** `06 November 2026` (`LOCKED_BASELINE.md` — 384 tests across 44 suites)
* **Complete Development Period Covered:** **11 November 2026 to 23 November 2026** (consolidating and locking all accumulated progress since project inception up to the present date).
* **Current Automated Test Suite:** **486 / 486 PASS** across 48 test suites (0 failures, 100% pass rate).

---

## 2. Complete Inventory of Locked Modules & Business Requirements

### A. Enterprise RMS Interview Management System (7 Core Workspaces)
1. **Operations Overview (`HRInterviewerDashboard.tsx`):**
   * Real-time metrics: Today's Interviews, Completed, Pending, In Progress, No-Shows.
   * Universal operational filters (Date range, Department, Job Position, Interviewer, Mode).
   * Live timeline and attendance quick-action buttons.
2. **Slots & Scheduling (`HRInterviewSlots.tsx`, `HRSlotsCalendarViews.tsx`, `HRSlotDetailDrawer.tsx`):**
   * Calendar views: Month, Week, Day, and List representations.
   * Multi-slot batch generation with duration persistence (20m, 30m, 45m).
   * Detailed slot inspection drawer with real-time candidate booking roster and capacity status (`open`, `full`, `cancelled`).
3. **Interviewer Cockpit (`HRInterviewWorkspace.tsx`):**
   * Panelist evaluation interface with real-time scorecards and structured rubrics.
   * Direct Google Meet / physical location launch actions.
   * Session state controls: Start Interview, Record Attendance, Submit Final Evaluation.
4. **Interviewer Pool Manager (`HRInterviewerPoolManager.tsx`):**
   * Panelist roster, active/inactive availability toggling, panel assignment, and specialization tagging.
5. **Weekly Schedules & Leaves (`HRWeeklySchedulesManager.tsx`):**
   * Recurring weekly slot generation templates and panelist leave blockout calendar.
6. **Reschedule Requests Manager (`HRRescheduleManager.tsx`):**
   * Admin triage queue for candidate reschedule requests requiring committee approval (3rd+ attempts or < 24 hours).
   * Detailed candidate comparison modal (Current Confirmed Slot vs Requested Replacement Slot).
   * One-click Approve (atomic slot swap) and Reject (remarks persisted, original booking preserved) workflows.
7. **No-Shows & Appeals Manager (`HRNoShowsAppealsManager.tsx`):**
   * Centralized log of absent candidates past the 10-minute grace period.
   * 15-calendar-day appeal tracking and committee decision interface.

---

### B. Candidate Interview Schedule, Rescheduling & No-Show Portal Workflow
1. **Candidate Dashboard Schedule Card (`InterviewSchedule.tsx`):**
   * Displays confirmed Position Name, Application Number with Copy, Candidate Name, Date, Time, and Duration in IST (+05:30).
   * Real-time Countdown timer (`X hours remaining`) anchored to IST.
   * Authorized Google Meet link integration with official dashboard reminder.
2. **Compact Responsive Reschedule Modal:**
   * Modal dimensions capped at `max-h-[90vh]` with internal scrolling to prevent viewport overflow.
   * Horizontal Date Chip Carousel formatted as `Mon, 23 Nov` (DD MMM with short weekday). Past dates strictly disabled.
   * Real-time replacement slot cards displaying start time, end time, mode, location, and remaining capacity badge.
   * Selected replacement slot review section featuring compact side-by-side comparison of current vs new slot before submission.
3. **Canonical 10-Minute Grace Period from Scheduled End Time:**
   * Grace period is calculated strictly from scheduled **END TIME** (`slot_start + duration_minutes + 10 minutes`), NOT start time.
   * Example (10:00 AM slot with 30-minute duration):
     * 10:00 AM – 10:30 AM: Interview in progress (Active).
     * 10:30 AM – 10:40 AM: 10-minute post-end grace period active (Candidate retains access).
     * 10:41 AM onwards: Grace period elapsed. Slot marked expired; candidate becomes eligible for HR attendance marking.
4. **Reschedule Policy Rules & Genuine Self-Service Auto-Swap:**
   * **1st Reschedule (≥ 24h):** Allowed automatically via server RPC. Atomic slot swap, old slot decremented, new slot incremented, booking count becomes 1. Green success banner displayed.
   * **2nd Reschedule (≥ 24h):** Allowed automatically via server RPC. Atomic slot swap, booking count becomes 2. Green success banner displayed.
   * **3rd & Subsequent Reschedules:** Self-service blocked. Candidate must enter mandatory justification reason. Request submitted to HR/Admin Committee queue. Original confirmed booking remains active and unchanged. Amber pending banner displayed.
   * **Requests Submitted < 24 Hours Before Interview:** Self-service blocked regardless of previous count. Mandatory reason required. Request routed for Urgent Admin Review. Original booking remains active.
5. **No-Show Policy & 15-Calendar-Day Appeal Window:**
   * Candidate marked absent without prior notice enters No-Show state.
   * 15-calendar-day countdown timer displayed on Candidate Dashboard.
   * Candidate can submit formal reattempt appeal with mandatory explanation.
   * Once approved by Admin, candidate receives exactly 1 self-service reattempt booking. Any second reschedule attempt routes to Committee review.
   * If 15 calendar days elapse without an approved appeal, application automatically closes permanently.

---

### C. Canonical Single Source of Truth Business Logic
1. **Lifecycle Derivation (`interviewLifecycle.ts`):**
   * Single source of truth for all interview statuses across Candidate Portal, HR Dashboard, and Interviewer Cockpit.
   * Strict separation of Attendance Status (`present`, `absent`, `booked`) from Session Status (`completed`).
   * Rule: `attendance_status === 'present'` with `session.status === null` is derived as **"Present (Awaiting Interview)"**, NEVER marked completed.
   * Rule: An interview is **"Completed"** ONLY when `session.status === 'completed'` OR `application.status === 'interview_completed'`.
2. **Interviewer Scope Isolation:**
   * **Admin Scope (Unchecked):** Displays all organization-wide candidate bookings for the selected date.
   * **Panelist Scope (Checked):** Filters strictly to bookings assigned to the logged-in interviewer.

---

### D. Server-Side Database Architecture, RPCs & Security Hardening
1. **Interview Duration Column & Persistence:**
   * `ALTER TABLE public.rms_interview_slots ADD COLUMN IF NOT EXISTS duration_minutes INTEGER NOT NULL DEFAULT 20;`
   * Precedence: Slot explicit `duration_minutes` > Slot `duration` > Job Posting `interview_duration_minutes` > Application Job Posting `interview_duration_minutes` > Legacy default 20 minutes.
2. **Atomic Reschedule RPC (`public.rms_request_reschedule`):**
   * Defined with `SECURITY DEFINER` and fixed `search_path = public, pg_temp`.
   * Row-level locking via `FOR UPDATE` on booking and target slot to guarantee transactional concurrency protection.
   * Asia/Kolkata (+05:30) timestamp evaluation for exact 24-hour boundary calculations.
   * Atomic auto-swap for `reschedule_count < 2` and `hours_remaining >= 24.0`.
   * Immediate fail-closed transaction rollback on invalid slot targets, expired slots, position mismatches, or full capacity.
3. **RPC Security Hardening & Least-Privilege Grants:**
   * `REVOKE EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM PUBLIC;`
   * `REVOKE EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) FROM anon;`
   * `GRANT EXECUTE ON FUNCTION public.rms_request_reschedule(uuid, uuid, text) TO authenticated, postgres, service_role;`
4. **Admin Review RPC (`public.rms_review_reschedule_request`):**
   * Atomically executes approved swaps or registers rejection remarks with original booking preserved.
5. **Application Resolution RPC (`public.rms_resolve_candidate_application`):**
   * Resolves active candidate applications, handling slot allocation and reattempt lifecycle.
6. **Authoritative Migration Tracking (`public._maha_migration_history`):**
   * All 5 migration batches reconciled:
     * Batch 1: `0001_enterprise_foundation_core` through `0009_rms_notifications`
     * Batch 2: `20260713000001` through `rms_salary_configuration_fields`
     * Batch 3: `batch_3_least_privilege_grants`, `interview_management_selection_onboarding`
     * Batch 4: `rms_critical_corrections`, `staff_management_interviewer_authorization`
     * Batch 5: `20261123210000_rms_interview_slot_duration_and_self_service_reschedule`

---

### E. Candidate Master Profile, Verification & Application Foundation (Preserved Baseline)
1. **Educational Qualifications:**
   * Automatic highest credential derivation (`Post Graduate > Graduate > Diploma > ITI > HSC > SSC`).
   * Ties resolved by latest passing year. Full visibility of all qualifications in HR views and PDF summaries.
2. **Aadhaar Masking & Security:**
   * Frontend masked as `NNNN-NNNN-NNNN` (`maxLength={14}`).
   * State and database store only clean 12 digits.
   * Client-side secrets eliminated; Verhoeff checksum algorithm enforced.
3. **Experience Details & India Local IST Handling:**
   * Four-column aligned layout with "Currently Working" ongoing duration auto-computation.
   * Date pickers use `max={getLocalTodayIso()}` anchored to Asia/Kolkata midnight.
4. **Unified Candidate Master Profile & Dual Address:**
   * Master `rms_candidate_profiles` stores Current Residential and Permanent Residential addresses with real-time toggle sync.
5. **Job-Specific Location Configuration:**
   * 5 geographic scopes (State-wide, Division-wide, District-wide, Taluka-wide, Single/Multiple Cities).
   * Dependent Taluka selection resets on District changes.
6. **Strict PIN Code Validation:**
   * 6-digit English numerals strictly enforced (`/^[1-9][0-9]{5}$/`).
   * Marathi digits (`०-९`) and non-numeric pasted text rejected with bilingual error messages.

---

## 3. Complete Inventory of Frozen Source Files

The following files represent the verified, production-ready codebase and are strictly locked against unauthorized modification:

| Module / Scope | File Path |
|---|---|
| **Interview Lifecycle (Single Source of Truth)** | [`project/src/careers/lib/interviewLifecycle.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/lib/interviewLifecycle.ts) |
| **Interview Sessions API** | [`project/src/careers/lib/interviewSessionsApi.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/lib/interviewSessionsApi.ts) |
| **Candidate Reschedule & Schedule UI** | [`project/src/careers/dashboard/InterviewSchedule.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/dashboard/InterviewSchedule.tsx) |
| **Careers & RMS Core Backend API** | [`project/src/careers/lib/api.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/lib/api.ts) |
| **Candidate Auth Context & State** | [`project/src/careers/lib/CandidateAuthContext.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/lib/CandidateAuthContext.tsx) |
| **Careers TypeScript Type Definitions** | [`project/src/careers/lib/types.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/lib/types.ts) |
| **HR Operations Overview Workspace** | [`project/src/careers/admin/HRInterviewerDashboard.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/HRInterviewerDashboard.tsx) |
| **HR Interview Slots & Scheduling Workspace** | [`project/src/careers/admin/HRInterviewSlots.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/HRInterviewSlots.tsx) |
| **HR Calendar Views Component** | [`project/src/careers/admin/components/HRSlotsCalendarViews.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/components/HRSlotsCalendarViews.tsx) |
| **HR Slot Detail Drawer Component** | [`project/src/careers/admin/components/HRSlotDetailDrawer.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/components/HRSlotDetailDrawer.tsx) |
| **HR Interviewer Cockpit Workspace** | [`project/src/careers/admin/HRInterviewWorkspace.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/HRInterviewWorkspace.tsx) |
| **HR Interviewer Pool Manager Workspace** | [`project/src/careers/admin/components/HRInterviewerPoolManager.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/components/HRInterviewerPoolManager.tsx) |
| **HR Weekly Schedules & Leaves Workspace** | [`project/src/careers/admin/components/HRWeeklySchedulesManager.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/components/HRWeeklySchedulesManager.tsx) |
| **HR Reschedule Requests Manager Workspace** | [`project/src/careers/admin/components/HRRescheduleManager.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/components/HRRescheduleManager.tsx) |
| **HR No-Shows & Appeals Manager Workspace** | [`project/src/careers/admin/components/HRNoShowsAppealsManager.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/admin/components/HRNoShowsAppealsManager.tsx) |
| **Slot Booking Confirmation Page** | [`project/src/careers/portal/InterviewBookingConfirmationPage.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/InterviewBookingConfirmationPage.tsx) |
| **Candidate Interview Calendar Step** | [`project/src/careers/portal/steps/InterviewCalendar.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/InterviewCalendar.tsx) |
| **Candidate Application Wizard** | [`project/src/careers/portal/CandidateApplyWizard.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/CandidateApplyWizard.tsx) |
| **Step 1: Create Profile (Identity & Contact)** | [`project/src/careers/portal/steps/Step1CreateProfile.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/Step1CreateProfile.tsx) |
| **Step 2: Basic Information (Master Profile)** | [`project/src/careers/portal/steps/Step2MasterProfile.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/Step2MasterProfile.tsx) |
| **Step 3: Position Details & Preferences** | [`project/src/careers/portal/steps/Step2JobSpecific.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/Step2JobSpecific.tsx) |
| **Step 4: Dynamic Job Questionnaire** | [`project/src/careers/portal/steps/Step4Questionnaire.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/Step4Questionnaire.tsx) |
| **Candidate Review & Submit Step** | [`project/src/careers/portal/steps/Step3ReviewSubmit.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/Step3ReviewSubmit.tsx) |
| **Candidate Confirmation & PDF Step** | [`project/src/careers/portal/steps/Step4Confirmation.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/steps/Step4Confirmation.tsx) |
| **Aadhaar, Date & Duration Utilities** | [`project/src/careers/portal/utils/verhoeff.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/portal/utils/verhoeff.ts) |
| **Careers Routing Configuration** | [`project/src/careers/routes.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/routes.tsx) |
| **Database Migration: Duration & Self-Service** | [`project/supabase/migrations/20261123210000_rms_interview_slot_duration_and_self_service_reschedule.sql`](file:///e:/project-bolt-sb1-qsboyjjv/project/supabase/migrations/20261123210000_rms_interview_slot_duration_and_self_service_reschedule.sql) |
| **Database Migration: Slot Booking Auth Grant** | [`project/supabase/migrations/20261121213000_grant_rms_book_interview_slot_authenticated.sql`](file:///e:/project-bolt-sb1-qsboyjjv/project/supabase/migrations/20261121213000_grant_rms_book_interview_slot_authenticated.sql) |
| **Database Migration: Candidate App Resolution** | [`project/supabase/migrations/20261121224500_add_rms_resolve_candidate_application.sql`](file:///e:/project-bolt-sb1-qsboyjjv/project/supabase/migrations/20261121224500_add_rms_resolve_candidate_application.sql) |
| **Staff Provisioning Edge Function** | [`project/supabase/functions/admin-provision-staff/index.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/supabase/functions/admin-provision-staff/index.ts) |
| **Playwright E2E Specification** | [`project/e2e/interview-management.spec.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/e2e/interview-management.spec.ts) |
| **Playwright Configuration** | [`project/playwright.config.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/playwright.config.ts) |
| **Unified Verification Suite Runner** | [`project/scripts/verify_all.mjs`](file:///e:/project-bolt-sb1-qsboyjjv/project/scripts/verify_all.mjs) |
| **Transactional UAT Test Suite** | [`project/scripts/run_transactional_uat_suite.mjs`](file:///e:/project-bolt-sb1-qsboyjjv/project/scripts/run_transactional_uat_suite.mjs) |

---

## 4. Automated Test Suite Baseline (486 Passing Tests)

The complete automated test suite consists of **48 suites and 486 tests** passing at 100%:

1. `candidateInterviewSchedule.test.mjs` (16 tests: Card fields, Join link, Reschedule modal, No-Show appeal, 10m grace period, Date chip format, Selected slot review, Banner states, Duration persistence, RPC definitions, and RPC security hardening).
2. `interviewBookingConfirmationPage.test.mjs` (8 tests: Confirmation page layout, slot details, badge states, navigation).
3. `interviewDataIntegrityValidation.test.mjs` (12 tests: Strict database column constraints, non-null checks, foreign keys).
4. `interviewLifecycle.test.mjs` (18 tests: Canonical status transitions, Attendance vs Session status separation).
5. `interviewLifecycleStatusConsistency.test.mjs` (14 tests: Cross-module status consistency and synchronization).
6. `interviewOperationsOverviewRefinement.test.mjs` (15 tests: Summary metric cards, action triggers, date filters).
7. `multiPostInterviewBooking.test.mjs` (10 tests: Multi-post application slot isolation, independent bookings).
8. `smartSuggestedSlotAndConfirmationPopup.test.mjs` (5 tests: Dynamic suggested slot computation, confirmation popup).
9. `repeatableStep2.test.mjs` (30 tests: Qualification hierarchy, stream options, percentage validation).
10. `candidateMasterProfileStep.test.mjs` (27 tests: Profile creation, DOB validation, duplicate prevention).
11. `profileEnhancements.test.mjs` (15 tests: Aadhaar hyphen format, age calculation, non-overlapping experience).
12. `pincodeStrictValidation.test.mjs` (14 tests: 6-digit English numerals, Marathi rejection, paste protection).
13. `candidateProfileUnification.test.mjs` (6 tests: Unified master profile, dual address sync, caste category).
14. `postImplementationVerification.test.mjs` (11 tests: Step 1 & 2 reuse in MyProfile).
15. `smartLocationRestructuring.test.mjs` (8 tests: 5 geographic scopes, allocation validation).
16. `jobSchedulingValidityRecovery.test.mjs` (10 tests: Job validity, status selectors, schedule dates).
17. `candidateExperienceOptimization.test.mjs` (9 tests: Application header, Save & Exit, candidate dropdown).
18. `jobDetailsModal.test.mjs` (5 tests: Modal triggers, summary sections, sticky footer).
19. *Additional 30 regression suites covering Aadhaar HMAC, Quotas, Accordions, Verification Wizards, Payment Guards, and Location Master Data (253 tests).*

* **Total Passing Tests:** **486 / 486 PASS** (Code 0, 0 failures, 100% pass rate).
* **TypeScript Compilation:** `npx tsc --noEmit` (**0 errors, Code 0**).
* **Production Bundle Build:** `npm run build` (**Clean Vite build, Code 0**).

---

## 5. Strict Change Protection & Operating Mandates

From this checkpoint forward, the following non-negotiable mandates apply to all human engineers and autonomous agents:

1. **Strict Change Protection:** All 486 automated tests, 7 RMS workspaces, candidate scheduling workflows, database migrations, RPC security definitions, and business rules documented in this baseline are **PERMANENTLY LOCKED**.
2. **Zero Unapproved Mutations:** Under no circumstances should database tables, columns, RPCs, candidate applications, slot bookings, or evaluations be inserted, updated, or deleted without explicit authorization.
3. **No Refactoring Working Modules:** Working, production-grade code must not be refactored, redesigned, or rewritten under the pretext of cleanup.
4. **Environment Quarantine:** Production Supabase (`dmtetjahbxedugszztla`) must remain **100% UNTOUCHED and READ-ONLY** at all times. All future development, QA, and verification tasks must execute exclusively against MAHA-AGRI Staging (`vlpschmvotaunsxcunnn`).
5. **Mandatory Pre-Edit Verification:** Before declaring any future task complete, the full verification suite must be executed:
   ```bash
   npm --prefix project run verify:all
   ```
