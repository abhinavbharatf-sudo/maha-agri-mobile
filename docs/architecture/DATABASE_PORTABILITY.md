# MAHA-AGRI – Database Portability Architecture & Standards

**Document Version:** 1.0.0  
**Target Engine:** PostgreSQL 16 (Standard ANSI Compliant) + PostGIS Extension  
**Classification:** Engineering Specification  

---

## 1. Relational Standard & Compatibility Mandate

PostgreSQL 16 is the single authoritative relational database standard for MAHA-AGRI. Whether deployed on managed cloud (Supabase, AWS RDS, GCP Cloud SQL) or on bare-metal virtual machines (Ubuntu 22.04 / 24.04 LTS), the database must run unchanged using standard PostgreSQL tools.

### Required PostgreSQL Extensions
1. **`uuid-ossp` / `pgcrypto`:** For RFC 4122 UUID generation (`gen_random_uuid()`) and SHA-256 cryptographic hashing.
2. **`postgis`:** For statewide spatial data, land parcel polygons, taluka boundaries, and drone path mapping.

---

## 2. Universal Schema Architecture & Multi-Schema Isolation

The database architecture is split into 20 dedicated operational schemas to prevent monolith table congestion:

| Schema Name | Purpose | Primary Entities |
| :--- | :--- | :--- |
| `platform` | Core configuration, audit logs, feature flags | System settings, envelope audit triggers |
| `identity` | State-wide identity, profiles, roles, RBAC | Users, roles, permissions, candidate profiles |
| `farmer` | Farmer registration, 7/12 land records | Farmers, land holdings, crop declarations |
| `soil` | Soil health card, testing laboratories | Soil samples, test parameters, nutrient status |
| `laboratory`| Lab certification, testing infrastructure | Testing equipment, lab technicians |
| `entrepreneur`| EDP training, agritech entrepreneurship | Registrations, business proposals, mentors |
| `drone` | Drone as a Service (DaaS) operations | Drones, pilots, flight logs, spray schedules |
| `edp` | Entrepreneurship Development Programs | Batches, curriculum, certificates, attendance |
| `finance` | Subsidies, disbursements, reconciliations | Subsidy applications, sanction orders, disbursements |
| `workflow` | State-wide dynamic approval engine | Workflow templates, stages, approvals, transitions |
| `notification`| Multi-channel communication records | WhatsApp, SMS, email logs, delivery reports |
| `document` | Digital locker, RSA-signed certificates | Document metadata, RSA signatures, QR verification |
| `audit` | Universal immutable audit log envelope | System events, change captures, tamper detection |
| `analytics` | Aggregated reporting, statewide KPIs | Aggregations, district/taluka summaries |
| `gis` | Spatial layers, district/taluka boundaries | Geometries, shapefiles, boundary polygons |
| `workforce` | Staff allocation, district officers | Employees, designations, district assignments |
| `ops` | Operational monitoring, SLAs | Performance benchmarks, SLA violations |
| `scale` | High-load partitioning & cache metadata | Partition tracking, high-throughput buffers |
| `security` | Cryptographic vaults, HMAC verification | Key metadata, rate-limit sliding windows |
| `public` / `rms` | Careers & Recruitment Management System | Job postings, applications, interview slots |

---

## 3. Supabase-Specific Features vs. Self-Hosted Equivalence

| Supabase Feature | Current Implementation in Project | Self-Hosted PostgreSQL Equivalent |
| :--- | :--- | :--- |
| **Row Level Security (RLS)** | `ENABLE ROW LEVEL SECURITY; CREATE POLICY ...` | Native PostgreSQL RLS (Fully supported on standard Postgres 16) |
| **`auth.uid()` function** | Used in RLS policies & `rms_book_interview_slot` | On self-hosted: set session variable `SET LOCAL app.user_id = '...'` or create stub `auth.uid() = current_setting('app.user_id', true)::uuid` |
| **`auth.users` table** | Foreign key references for user identities | Dedicated `identity.users` table or self-hosted GoTrue / Keycloak schema |
| **Functions / RPCs** | `rms_submit_application`, `rms_book_interview_slot` | Standard PL/pgSQL functions. Callable directly via SQL, Prisma `$queryRaw`, or PostgREST |
| **Storage Engine** | Supabase Storage S3 backend | MinIO / AWS S3 / Local volume + PostgreSQL metadata table |
| **Triggers** | `trg_rms_sync_slot_booked_count_on_delete` | Standard PostgreSQL triggers. 100% portable |

---

## 4. Export & Restoration Runbook

### Full Database Export Command
```bash
# Export complete schema and data with clean structure
pg_dump \
  -h aws-0-ap-northeast-1.pooler.supabase.com \
  -p 5432 \
  -U postgres.dmtetjahbxedugszztla \
  -d postgres \
  --format=custom \
  --no-owner \
  --no-privileges \
  --exclude-schema='auth,storage,graphql,realtime' \
  -f "maha_agri_backup_$(date +%Y%m%d_%H%M%S).dump"
```

### Full Database Restoration Command (Target Fresh PostgreSQL 16)
```bash
# 1. Prepare target fresh database
createdb -h target-host -U target-user -p 5432 maha_agri_db

# 2. Pre-install required extensions
psql -h target-host -U target-user -d maha_agri_db -c "CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\";"
psql -h target-host -U target-user -d maha_agri_db -c "CREATE EXTENSION IF NOT EXISTS pgcrypto;"
psql -h target-host -U target-user -d maha_agri_db -c "CREATE EXTENSION IF NOT EXISTS postgis;"

# 3. Restore all schemas, tables, indexes, triggers, and data
pg_restore \
  -h target-host \
  -p 5432 \
  -U target-user \
  -d maha_agri_db \
  --no-owner \
  --no-privileges \
  "maha_agri_backup_20261106.dump"
```

---

## 5. Migration Compatibility & Portability Audit: `rms_book_interview_slot`

The atomic booking stored procedure `20261106200000_rms_atomic_interview_slot_booking.sql` was evaluated against portability standards:
1. **Concurrency Serialization:** Uses ANSI standard `SELECT ... FOR UPDATE` row-level locking directly supported on any PostgreSQL 16 engine.
2. **Deterministic Search Path:** Explicitly declares `SET search_path = public, pg_temp;` to mitigate search-path injection.
3. **Execution Grants:** Revoked from `public` and `anon`; granted exclusively to `authenticated`.
4. **Identity Enforcement:** Reads `auth.uid()`; in a self-hosted migration, maps cleanly to the `current_setting('app.user_id', true)::uuid` stub without modifying business logic.
5. **Zero External Dependencies:** Contains zero proprietary Supabase extensions or cloud-specific libraries. Portable to RDS, GCP Cloud SQL, Azure Database for PostgreSQL, or bare-metal Linux.
