# MAHA-AGRI – Authentication Portability & Migration Strategy

**Document Version:** 1.1.0  
**Classification:** Security & Architecture Specification  

---

## 1. Authentication Architecture Overview

MAHA-AGRI operates two distinct authentication channels:
1. **Government Staff / HR / Admin Portal:** NestJS Passport with JWT token authentication, bcrypt password hashing, and role-based access control (RBAC).
2. **Candidate Portal (Careers/RMS):** WhatsApp OTP authentication with isolated auth storage key (`maha_candidate_auth_token`), backed by Supabase GoTrue / `auth.users` linked to `rms_candidate_profiles`.

---

## 2. User Identity Mapping & Integrity Chain

Candidate identity integrity is preserved through an explicit relational chain:

```
[ Candidate Mobile Phone: 10-digit Indian Number ]
                      │
                      ▼
[ auth.users (Supabase / Identity Service) ]
    • id (UUID) ── Auth Subject
    • phone (+91XXXXXXXXXX)
    • phone_confirmed_at (Proof of WhatsApp OTP verification)
                      │
                      ▼
[ rms_candidate_profiles (Core Business Identity) ]
    • id (UUID)
    • user_id (UUID -> references auth.users.id)
    • candidate_id (Human-readable: e.g. ABF-CAND-XXXXXX)
    • mobile (10-digit normalized)
    • full_name, dob, gender, district, taluka, aadhaar_hash
                      │
                      ▼
[ rms_applications (Application Record) ]
    • id (UUID)
    • candidate_id (UUID -> references rms_candidate_profiles.id)
    • application_number (Official Reference: e.g. ABF-APP-XXXXXX)
    • job_posting_id, status, application_data
```

### Portability Guarantee
`rms_candidate_profiles.id` and `rms_applications.id` are stable, application-owned UUIDs. Even if `auth.users.id` changes during an authentication engine swap, candidate records, submitted applications, payment receipts, and interview bookings remain 100% intact by re-pointing `rms_candidate_profiles.user_id` to the new identity provider UUID.

---

## 3. Security Analysis of Self-Hosted `auth.uid()` Compatibility

> [!CAUTION]
> **CRITICAL SECURITY FLAW IN NAIVE SESSION STUBS:**
> A naive stub implementation such as:
> ```sql
> -- ❌ DANGEROUS & VULNERABLE STUB:
> CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid AS $$
>   SELECT NULLIF(current_setting('app.user_id', true), '')::uuid;
> $$ LANGUAGE sql STABLE;
> ```
> If any client or unprivileged role can issue SQL or execute `SET LOCAL app.user_id = 'victim-uuid'`, the caller can arbitrarily spoof any candidate or officer identity, completely circumventing Row Level Security (RLS) and data privacy!

### Secure Identity Propagation Architecture (Trusted Backend)

In a self-hosted PostgreSQL environment, identity **must never be trusted from client input or unauthenticated session variables**. It must be propagated exclusively by the trusted backend service layer (NestJS):

```
┌────────────────────────┐      Bearer JWT       ┌────────────────────────┐
│ Candidate Portal (Web) ├──────────────────────►│ NestJS Backend Service │
└────────────────────────┘                       │ • Verifies JWT Secret  │
                                                 │ • Extracts Verified ID │
                                                 └───────────┬────────────┘
                                                             │
                                   Dedicated Connection Pool │ Parameterized Prepared Statement
                                   (App Role, NOT Superuser) │ (Zero Client SQL Injection)
                                                             ▼
                                                 ┌────────────────────────┐
                                                 │   PostgreSQL Engine    │
                                                 │ • Enforces Ownership   │
                                                 │ • Runs RPC Atomically  │
                                                 └────────────────────────┘
```

#### Approved Identity Propagation Methods:
1. **Direct Parameterization (Recommended & Most Robust):**
   The trusted NestJS service cryptographically extracts `user_id` from the verified JWT payload and injects it directly as an immutable parameter into the database stored procedure or query:
   ```typescript
   // NestJS Service Layer
   const verifiedUserId = req.user.id; // Extracted from cryptographically verified JWT
   await prisma.$executeRaw`SELECT public.rms_book_interview_slot(${appId}, ${slotId}, ${verifiedUserId})`;
   ```
2. **PostgreSQL Connection Variable Locked to Trusted Application Role:**
   If Row Level Security (RLS) is evaluated inside PostgreSQL without NestJS intervention, the database user connection must execute `SET LOCAL request.jwt.claim.sub = '...'` inside a transaction, and the database role must have `ALTER ROLE ... NOINHERIT` with strict permission revocation preventing untrusted SQL execution.

---

## 4. Migration Paths Away From Supabase Auth

If migrating away from Supabase GoTrue, two pre-evaluated replacement paths exist:

### Option A: Self-Hosted GoTrue / Supabase Auth (Zero Frontend Changes)
*   **Engine:** Deploy open-source `supabase/gotrue` Docker container against the self-hosted PostgreSQL database.
*   **Frontend Impact:** Zero code changes. The client SDK simply points to the self-hosted auth URL.
*   **Data Migration:** Export `auth.users` table directly. All existing user UUIDs, phone numbers, and confirmed timestamps remain identical.

### Option B: Unified NestJS Authentication Engine (Full In-House Sovereignty)
*   **Engine:** Expand the existing NestJS `IdentityModule` to issue JWT tokens for candidates upon successful WhatsApp OTP verification.
*   **Flow:**
    1. Candidate requests OTP -> NestJS generates 6-digit cryptographic OTP, logs hash in Redis/Postgres with 5-minute TTL, dispatches via WhatsApp Business API.
    2. Candidate submits OTP -> NestJS verifies hash, generates/resolves candidate profile in `rms_candidate_profiles`, signs RSA/HS256 JWT containing `{ sub: user_id, mobile, role: 'candidate' }`.
*   **Data Migration:**
    ```sql
    -- 1. Create native candidate auth credentials table
    CREATE TABLE IF NOT EXISTS identity.candidate_credentials (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      candidate_id uuid NOT NULL UNIQUE REFERENCES public.rms_candidate_profiles(id),
      mobile text NOT NULL UNIQUE,
      created_at timestamptz DEFAULT now()
    );

    -- 2. Populate credentials from existing profiles
    INSERT INTO identity.candidate_credentials (id, candidate_id, mobile)
    SELECT user_id, id, mobile FROM public.rms_candidate_profiles
    ON CONFLICT (mobile) DO NOTHING;
    ```

---

## 5. WhatsApp OTP Continuity & Passwordless Architecture

*   **Mandatory Policy:** Candidate authentication is passwordless via WhatsApp Cloud / On-Premise API.
*   **Password Hash Migration Non-Issue:** Because candidates do **not** possess passwords, password hash algorithm incompatibility (e.g. bcrypt vs argon2 vs scrypt) is a **non-issue for candidates**.
*   **Staff Passwords:** Administrative staff use standard **bcrypt** password hashes (`bcrypt.hash(password, 10)`), which are 100% portable across any modern backend.

---

## 6. Candidate Account Recovery Protocol

If a candidate changes their phone number or loses mobile device access:
1.  **Identity Verification:** Candidate submits an account recovery request presenting their 10-digit mobile number, full name, and date of birth.
2.  **Cryptographic Proof:** System verifies Aadhaar Verhoeff algorithm and cross-checks the server-side HMAC token in `security.aadhaar_hmac_registry`.
3.  **Physical / e-KYC Verification:** Authorized District Coordination Officer signs off on the mobile number update in the admin portal.
4.  **Relational Integrity Maintained:** Updating `mobile` in `rms_candidate_profiles` automatically preserves all past draft applications, submitted applications, payment receipts, and interview bookings without data loss.
