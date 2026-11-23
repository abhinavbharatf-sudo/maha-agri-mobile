# MAHA-AGRI – Environment Management & Isolation Architecture

**Document Version:** 1.1.0  
**Classification:** Operational Standard  

---

## 1. Environment Topology & Separation Standard

MAHA-AGRI mandates strict physical and logical isolation between three tiers:
1. **Development (Local / Dev):** Isolated developer machines, dummy OTP simulation (`isDummyOtpMode()`), local/mock databases, zero access to production PII.
2. **Staging / QA:** Mirror of production infrastructure, dedicated staging Supabase/PostgreSQL instance, synthetic anonymized candidate profiles, dedicated test payment credentials (e.g. Razorpay/Cashfree Sandbox).
3. **Production:** High-availability PostgreSQL 16 cluster, live Supabase project (`ABF DIGITAL`), production Razorpay gateway, CDAC/WhatsApp live endpoints, strict access logging.

```
┌─────────────────────────────────┐   ┌─────────────────────────────────┐   ┌─────────────────────────────────┐
│       DEVELOPMENT (DEV)         │   │        STAGING / QA             │   │       PRODUCTION (PROD)         │
│  • Local Docker / Node.js       │   │  • Dedicated Staging Project    │   │  • Live Cloud Supabase (ABF)    │
│  • Dummy OTP enabled            │   │  • Sandbox Razorpay / Cashfree  │   │  • Live Razorpay Merchant       │
│  • Local PostgreSQL:4321        │   │  • Synthetic Candidate Data     │   │  • Official Candidate Records   │
│  • Zero Production Access       │   │  • Automated Regression Testing │   │  • Strict Least Privilege RLS   │
└─────────────────────────────────┘   └─────────────────────────────────┘   └─────────────────────────────────┘
```

---

## 2. Production Protection & Staging Setup Checklist

> [!IMPORTANT]
> **Owner-Controlled Provisioning:**
> To guarantee security, cost controls, and organization governance, the Staging Supabase project will **NOT** be created automatically via CLI. The project owner provisions it directly through the Supabase Web Dashboard under the organization.

### Step-by-Step Owner Provisioning Checklist:
- [ ] **Step 1: Dashboard Project Creation:** Log into Supabase Dashboard -> Select Organization `klksavovqwoizbvgbbcw` -> Click **New Project**.
- [ ] **Step 2: Project Metadata:**
  *   **Project Name:** `MAHA-AGRI-STAGING`
  *   **Database Password:** Secure generated password (store in password vault; never commit to Git).
  *   **Region:** `ap-south-1` (Mumbai) or `ap-northeast-1` (Tokyo, matching production).
  *   **Pricing Plan:** **Free Tier** ($0/month).
- [ ] **Step 3: Retrieve Staging Keys (To be added to `project/.env.staging`):**
  *   `VITE_SUPABASE_URL`: `https://[staging-ref].supabase.co`
  *   `VITE_SUPABASE_ANON_KEY`: `eyJhbGciOi...`
  *   Database Pooler Connection String: `postgresql://postgres.[staging-ref]:[PASSWORD]@...`

### Current Environment Isolation Status:
1. **Application Resolver (`src/lib/config/env.ts`):** Explicitly resolves `isProduction`, `isStaging`, and `isDevelopment` via `VITE_APP_ENV`.
2. **Git Safeguard (`project/.gitignore`):** Whitelisted `.env.staging.example` template; strictly ignores `.env.staging` and all secret files.
3. **Automated Production Shield (`scripts/test_postgres_concurrency.mjs`):** Script inspects target URL and immediately aborts with exit code 1 if the Production reference `dmtetjahbxedugszztla` is detected. Verified and tested.

---

## 3. Migration Deployment Sequence (Staging First Policy)

Under no circumstances should any database migration be applied to the Production database before passing verification on Staging.

```
┌────────────────────────────────────────────────────────────────────────┐
│                   MIGRATION PROMOTION PROTOCOL                         │
├────────────────────────────────────────────────────────────────────────┤
│ 1. Git Repository Migration Created & Reviewed in Pull Request         │
│    └── e.g. 20261106200000_rms_atomic_interview_slot_booking.sql      │
│                                │                                       │
│                                ▼                                       │
│ 2. Apply Migration to STAGING Supabase Database                        │
│    └── Run via Staging SQL Editor or CI/CD Staging pipeline            │
│                                │                                       │
│                                ▼                                       │
│ 3. Execute Automated Multi-Connection Concurrency Smoke Test           │
│    └── node project/scripts/test_postgres_concurrency.mjs              │
│    └── Verify: 1 Success, 1 SLOT_FULL on last remaining seat           │
│                                │                                       │
│                                ▼                                       │
│ 4. Formal Staging Sign-off                                             │
│    └── Confirm zero regressions, verify RLS permissions               │
│                                │                                       │
│                                ▼                                       │
│ 5. Apply Migration to PRODUCTION (ABF DIGITAL)                         │
│    └── Scheduled maintenance window with pre-deployment snapshot       │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Synthetic Candidate Data Policy (Strict PII Protection)

1.  **Zero Real PII in Staging:** Under no circumstances shall real applicant Aadhaar numbers, real candidate names, mobile numbers, or uploaded identity documents be copied or cloned from Production into Staging.
2.  **Synthetic Seeding:** Staging must use synthetic candidate profiles generated programmatically:
    *   Full Names: `Test Candidate Alpha`, `Test Candidate Beta`
    *   Mobiles: `9800000001`, `9800000002` (reserved test series)
    *   Aadhaar Numbers: Verhoeff-valid dummy test numbers (e.g. `999999990019`)
3.  **Payment Isolation:** Staging environment must only accept Razorpay Test Mode keys (`rzp_test_...`) or Cashfree Sandbox.
