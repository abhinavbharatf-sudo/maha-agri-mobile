# MAHA-AGRI – Supabase Dependency Inventory & Decoupling Mapping

**Document Version:** 1.0.0  
**Classification:** Technical Dependency Audit  

---

## 1. Supabase Client & SDK Dependencies

The platform accesses Supabase via `@supabase/supabase-js` (version `^2.57.4`). All client initializations are centralized:

| Client Name | Source File | Purpose | Storage Key | Isolation Status |
| :--- | :--- | :--- | :--- | :--- |
| `supabase` | `project/src/lib/supabase/client.ts` | General platform queries (HR, Jobs) | Standard `sb-...` | Centralized |
| `candidateSupabase` | `project/src/lib/supabase/client.ts` | Candidate Portal auth & profile operations | `maha_candidate_auth_token` | Isolated |
| `supabaseUntyped` | `project/src/lib/supabase/client.ts` | Loose-typed service writes | Standard | Centralized |

---

## 2. Database RPC Inventory

The following stored functions are invoked via `supabase.rpc()`:

| Function Name | Location in Code | Purpose | Self-Hosted Equivalent |
| :--- | :--- | :--- | :--- |
| `rms_submit_application` | `project/src/careers/portal/api.ts` | Atomic applicant submission, quota audit, snapshot lock | Direct PostgreSQL function / NestJS repository method |
| `rms_book_interview_slot` | `project/src/careers/lib/api.ts` | Serialized interview booking with `FOR UPDATE` row lock | Direct PostgreSQL function / NestJS repository method |
| `rms_compute_aadhaar_hmac` | `project/src/careers/portal/utils/verhoeff.ts` | Anti-enumeration Aadhaar duplicate check via Vault | Server-side crypto module (`crypto.createHmac`) |

---

## 3. Database Tables Accessed via Supabase JS SDK

| Table Name | Schema | Primary Access Pattern | Self-Hosted Alternative |
| :--- | :--- | :--- | :--- |
| `rms_job_postings` | `public` | `select(*).eq('status', 'published')` | NestJS Prisma ORM / PostgREST |
| `rms_candidate_profiles` | `public` | `upsert(payload, { onConflict: 'user_id' })` | NestJS Prisma ORM / PostgREST |
| `rms_applications` | `public` | `select`, `insert`, `update` | NestJS Prisma ORM / PostgREST |
| `rms_interview_slots` | `public` | `select`, `update` | NestJS Prisma ORM / PostgREST |
| `rms_interview_bookings` | `public` | `select`, `insert` | NestJS Prisma ORM / PostgREST |
| `rms_payments` | `public` | `select`, `insert` | NestJS Prisma ORM / PostgREST |
| `rms_candidate_documents`| `public` | `select`, `insert` | NestJS Prisma ORM / PostgREST |

---

## 4. Auth & Storage Decoupling Strategy

1. **Authentication:**
   *   Calls to `supabase.auth.signInWithOtp()` and `verifyOtp()` are isolated within [`CandidateAuthContext.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/lib/CandidateAuthContext.tsx) and [`OTPLoginModal.tsx`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/careers/components/OTPLoginModal.tsx).
   *   Can be routed to an in-house NestJS Auth endpoint `/api/v1/auth/otp/send` and `/verify` without modifying candidate portal views.
2. **Storage:**
   *   Storage bucket access (`supabase.storage.from('documents')`) is isolated to document upload utilities and can be redirected to S3/MinIO via the `IStorageService` interface.
