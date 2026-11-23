# MAHA-AGRI Government Digital Operations Platform
## Autonomous Agent & Developer Operating Mandates (`AGENTS.md`)

This document serves as the absolute, non-negotiable instruction manual for any autonomous AI agent, subagent, or human developer operating within this repository.

---

### 1. Architectural Guardrails & Strict Boundaries
*   **Primary Source Root:** `e:\project-bolt-sb1-qsboyjjv\project`
*   **System Classification:** Production Government Digital Operations Platform.
*   **Engineering Standards:** SOLID, DRY, and KISS principles strictly enforced. Strict TypeScript typing required; never disable type checking or use `any` workarounds.
*   **No Vendor Lock-In Mandate:** All implementations must maintain standard, open-source stack independence (React, Vite, Tailwind CSS, PostgreSQL, NestJS, Flutter). Do not introduce proprietary, vendor-locked cloud wrappers.

---

### 2. Environment Isolation & Quarantine Rules
*   **Staging Supabase Reference:** `vlpschmvotaunsxcunnn` (Development & QA target only).
*   **Production Supabase Reference:** `dmtetjahbxedugszztla` (Strictly QUARANTINED).
*   **Production Policy:** Production must remain **100% UNTOUCHED and READ-ONLY** at all times. Never connect, write, migrate, or alter production schemas or records.
*   **Zero Unapproved Mutations:** Under no circumstances should database tables, records, candidate applications, slot bookings, or evaluations be inserted, updated, or deleted without explicit written authorization.

---

### 3. Canonical Business Rules: Interview Lifecycle Integrity
*   **Single Source of Truth:** All interview status derivation MUST pass through `project/src/careers/lib/interviewLifecycle.ts`.
*   **Attendance vs Session Separation:** Attendance status (`present`, `absent`) must NEVER be equated to session completion (`completed`).
    *   `attendance_status === 'present'` with `session.status === null` is **"Present (Awaiting Interview)"**, NOT completed.
    *   An interview is **"Completed"** ONLY when `session.status === 'completed'` OR `application.status === 'interview_completed'`.
*   **Interviewer Scope Integrity:**
    *   **Admin Scope (Unchecked):** Displays all organization-wide candidate bookings for the selected date.
    *   **Panelist Scope (Checked):** Filters strictly to bookings assigned to the logged-in interviewer.

---

### 4. Mandatory Pre-Edit & Reporting Protocol
Before modifying any files:
1.  **Read Target Files Completely:** Always inspect the entire file to preserve established context and structure.
2.  **State Implementation Plan:** Detail the exact changes and testing strategy before editing.
3.  **Mandatory Task Reporting:** Every completed task must report on:
    *   Files changed (including functions or line ranges)
    *   Database changes (schemas, tables, or records)
    *   API changes (endpoints and request/response payloads)
    *   Breaking changes (impact on integrations, web, or mobile)
    *   Remaining TODOs (next steps or technical debt)

---

### 5. Automated Verification & Quality Assurance Suite
Before declaring any task or feature complete, agents MUST run the unified verification suite:

```bash
npm --prefix project run verify:all
```

This single command automatically validates:
1.  **TypeScript Compilation:** `npx tsc --noEmit` (Code 0 required)
2.  **Unit & Lifecycle Regressions:** `node --test src/careers/portal/__tests__/*.test.mjs` (All 486 tests must pass)
3.  **Production Build:** `npm run build` (Clean production bundle build required)
4.  **Playwright Browser Tests:** `npx playwright test` (Testing all 7 workspaces across $1366 \times 768$ and $1150 \times 768$ viewports)
5.  **Evidence Packaging:** Generates ZIP package with PII-masked screenshots, HTML report, and summary at `project/artifacts/interview-management/MAHA_AGRI_RMS_AUTOMATED_EVIDENCE.zip`.

---

### 6. Personally Identifiable Information (PII) Protection
*   All screenshots and reports exported for review MUST mask candidate full names, mobile numbers, application numbers, candidate IDs, and email addresses.
*   Never log raw candidate credentials, passwords, or phone OTPs to terminal stdout or persistent files.

---

## 7. Permanent Project Rule — Human Approval Required for Original E: Project

### Protected primary working tree
The original project workspace is `E:\project-bolt-sb1-qsboyjjv\project`. It is the protected primary working tree. Codex and Antigravity must not directly modify it during autonomous implementation.

### Mandatory isolated workflow
1. All new implementation, coding, refactoring, testing, builds, experiments, and autonomous agent tasks must run in a separate disposable workspace outside the original project directory.
2. Complete and verify all changes in that isolated workspace first.
3. Prepare a review package containing the exact changed-file list, unified diffs, test results and exit codes, security and regression findings, database/API impact assessment, and rollback/recovery evidence.
4. Submit the review package to the human for explicit approval.
5. Only after explicit approval in the current conversation may Codex apply the approved changes to the original E: project. Approval for one task does not authorize future tasks.
6. Silence, implied consent, previous approvals, successful tests, and agent recommendations are not approval.
7. Without explicit approval, the original E: project must remain unchanged. Never automatically merge, copy, synchronize, cherry-pick, or apply isolated changes into it.

### Protected temporary backup
`F:\MAHA-AGRI-SAFE-BACKUP\MAHA-AGRI-workspace-20261117-204811` is protected. Never overwrite, delete, or modify it.

### Agent responsibilities
- Codex: primary controller, implementation, and integration.
- Antigravity: specialist implementation and independent review in an isolated workspace.
- MCP/Orchestrator: enforce workspace boundaries and approval gates.

### Enforcement
Before every task, verify the active workspace path. If it resolves to the original E: project and the task requires writing, refuse the operation until the required explicit human approval is obtained. Treat this section as a permanent project-level safety policy.