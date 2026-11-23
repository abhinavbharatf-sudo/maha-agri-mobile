# MAHA-AGRI – Vendor Independence & Portability Architecture

**Document Version:** 1.0.0  
**Classification:** Core Architectural Directive  
**Status:** Permanent Policy  

---

## 1. Executive Summary & Core Principle

The MAHA-AGRI Government Digital Operations Platform is designed as an owner-controlled, vendor-neutral digital infrastructure. While cloud platforms (AWS, DigitalOcean, Hetzner), managed backends (Supabase), payment gateways (Razorpay), and messaging networks (WhatsApp Cloud API) serve as operational infrastructure, the platform's core business logic, domain models, and data persistence remain completely portable.

At no point shall any proprietary cloud feature create an architectural dependency that prevents migrating the platform to another cloud provider or self-hosted bare-metal infrastructure.

---

## 2. Architectural Boundaries & Decoupling Strategy

MAHA-AGRI enforces strict boundary isolation across all technology layers:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        PRESENTATION TIER                               │
│     React 18 + Vite (Web)      │       Flutter 3.x (Mobile)            │
└─────────────────────────┬───────────────────────────────┬──────────────┘
                          │                               │
                          ▼                               ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        SERVICE ABSTRACTION                             │
│   • Auth Interface (IAuthService)      • Storage Interface (IStorage)  │
│   • Payment Adapter (IPaymentGateway)  • Notification Interface (INotif│
└─────────────────────────┬───────────────────────────────┬──────────────┘
                          │                               │
                          ▼                               ▼
┌───────────────────────────────────┐   ┌────────────────────────────────┐
│      NESTJS ENTERPRISE ENGINE     │   │      CAREERS / RMS ENGINE      │
│  • 15 Modular Enterprise Domains  │   │  • Candidate Portal & Wizard   │
│  • Prisma ORM / Native SQL        │   │  • Universal Audit Envelope    │
│  • JWT / Passport Authentication  │   │  • Dedicated Schemas           │
└─────────────────┬─────────────────┘   └────────────────┬───────────────┘
                  │                                      │
                  ▼                                      ▼
┌────────────────────────────────────────────────────────────────────────┐
│                     DATABASE / PERSISTENCE TIER                        │
│             Standard PostgreSQL 16 + PostGIS Extension                 │
│         (Deployable on Supabase, AWS RDS, GCP CloudSQL, or Bare-Metal) │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Component Lock & Non-Negotiable Standards

To preserve stability, existing proven implementations are locked against arbitrary rewrites:

1. **Relational Engine:** PostgreSQL 16 + PostGIS. No proprietary NoSQL or cloud-only databases.
2. **Backend Engine:** NestJS with TypeScript, Prisma ORM, Passport/JWT.
3. **Frontend Admin:** React 18 with TypeScript, Vite, Tailwind CSS.
4. **Mobile Client:** Flutter 3.x / Dart 3.x with BLoC reactive state management.
5. **Careers / RMS:** Supabase client isolation with strict service-layer boundaries.
6. **Authentication Policy:** WhatsApp OTP is mandatory for candidates. No SMS fallback.
7. **Payment Adapter:** Razorpay Payment Adapter. Vendor-neutral order/verify contract.

---

## 4. Vendor Decoupling Policies

### A. Database Decoupling
*   All tables, columns, indexes, triggers, and functions must be defined using standard PostgreSQL ANSI SQL.
*   Version-controlled migrations in Git serve as the single source of truth—never cloud console GUI clicks.
*   Functions use standard PL/pgSQL with `SECURITY DEFINER` and fixed `search_path = public, pg_temp`.

### B. BaaS (Supabase) Decoupling
*   Supabase client initialization is isolated strictly to [`project/src/lib/supabase/client.ts`](file:///e:/project-bolt-sb1-qsboyjjv/project/src/lib/supabase/client.ts).
*   Candidate auth uses dedicated storage key (`maha_candidate_auth_token`), preventing session pollution.
*   RPC functions return standard JSONB payloads matching common REST/RPC API contracts.

### C. Storage Decoupling
*   Application tables store relative file paths, MIME types, checksums, and document identifiers—never full vendor CDN URLs.
*   Storage operations route through a provider-neutral storage service contract.

### D. Payment Gateway Decoupling
*   Payment records (`rms_payments`, `rms_payment_receipts`) capture generic transaction references (`order_id`, `payment_id`, `signature`, `amount`, `currency`, `status`).
*   The system can swap from Razorpay to Cashfree, CCAvenue, or a Treasury Gateway by writing an adapter without changing database schemas.

---

## 5. Migration-Ready Capability

The platform maintains the capability to execute a cold or warm migration to another host:
*   **Database:** Portable via standard `pg_dump` and `pg_restore`.
*   **Storage:** Portable via S3-compatible sync tools (`rclone`, AWS CLI, MinIO client).
*   **Application Services:** Containerized via standard Docker and Docker Compose stacks.
