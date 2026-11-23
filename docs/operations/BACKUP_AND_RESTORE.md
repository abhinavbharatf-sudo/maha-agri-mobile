# MAHA-AGRI – Backup & Restoration Architecture & Runbook

**Document Version:** 1.1.0  
**Classification:** Operational Runbook  
**Operational Status:** Specified & Architecture-Approved (Pending Execution on Target Environment)  

---

## 1. Backup Strategy & Objectives

To guarantee business continuity, data portability, and disaster recovery readiness, MAHA-AGRI specifies:
*   **Target Recovery Point Objective (RPO):** < 1 hour (maximum permissible data loss in disaster).
*   **Target Recovery Time Objective (RTO):** < 2 hours (maximum permissible downtime to full recovery).

> [!IMPORTANT]
> **Operational Readiness Classification:**
> RPO < 1 hr and RTO < 2 hrs are currently **Proposed Targets**. They are not classified as operational or empirically validated until an automated scheduled backup job is active and a timed restoration drill from an encrypted backup snapshot succeeds.

---

## 2. Separate Handling of Application vs. Supabase-Managed Schemas

The MAHA-AGRI relational database comprises two distinct operational tiers:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        MAHA-AGRI DATABASE LAYERS                       │
├───────────────────────────────────┬────────────────────────────────────┤
│    TIER 1: APPLICATION SCHEMAS    │   TIER 2: SUPABASE MANAGED SCHEMAS │
│  • public / rms (Careers & Portal)│  • auth (users, identities, audit) │
│  • 20 Enterprise Schemas          │  • storage (buckets, objects meta) │
│  • Multi-schema PostGIS tables    │  • vault (encrypted secrets)       │
└───────────────────────────────────┴────────────────────────────────────┘
```

### A. Tier 1: Application Schemas Backup
*   **Target Schemas:** `public`, `identity`, `platform`, `workflow`, `document`, `farmer`, etc.
*   **Method:** Standard PostgreSQL `pg_dump` with custom compressed archive format (`-Fc`).
*   **Command:**
    ```bash
    pg_dump \
      -h "${DB_HOST}" \
      -p "${DB_PORT:-5432}" \
      -U "${DB_USER}" \
      -d "${DB_NAME:-postgres}" \
      -Fc \
      --no-owner \
      --no-privileges \
      --schema='public' \
      --schema='platform' \
      --schema='identity' \
      --schema='workflow' \
      --schema='document' \
      -f "${BACKUP_DIR}/maha_agri_app_${TIMESTAMP}.dump"
    ```

### B. Tier 2: Supabase-Managed Schemas (`auth`, `storage`, `vault`)
*   **Security Constraint:** On managed Supabase instances, standard database users do not have superuser privileges on the `auth` or `vault` schemas. Attempting a naive `pg_dump` without elevated role credentials will fail on system tables.
*   **Export Strategy for `auth` Users & Identities:**
    1.  **Direct Database Connection (Pooler via postgres role):**
        ```bash
        pg_dump \
          -h "${DB_POOLER_HOST}" \
          -p 5432 \
          -U "postgres.${PROJECT_REF}" \
          -d postgres \
          -Fc \
          --no-owner \
          --no-privileges \
          --table='auth.users' \
          --table='auth.identities' \
          --table='storage.buckets' \
          --table='storage.objects' \
          -f "${BACKUP_DIR}/maha_agri_auth_meta_${TIMESTAMP}.dump"
        ```
    2.  **API Fallback (Supabase Management API):**
        If direct SQL dump of `auth` is restricted, export user profiles via Supabase Admin API / GoTrue User Service into an encrypted JSON snapshot (`users_snapshot.json.gpg`).
*   **Storage Metadata vs. Actual Physical Files:**
    *   `storage.objects` table contains metadata (filenames, sizes, MIME types, owner IDs).
    *   **Physical Files:** Actual uploaded binary objects (PDFs, signatures, photographs) reside in object storage. Backing up the database alone does **NOT** back up candidate documents.
    *   **Physical Files Backup:** Uses `rclone` to mirror physical buckets independently (see Section 3).

---

## 3. Physical Storage Asset Backup (`rclone`)

To ensure physical candidate documents, resumes, and signed letters are independently recoverable:

```bash
# Sync all candidate documents and photos to offsite S3-compatible repository
rclone sync \
  supabase_s3:documents \
  offsite_backup_s3:maha-agri-storage-backup/documents \
  --checksum \
  --fast-list \
  --transfers 8 \
  --log-file="${BACKUP_DIR}/storage_sync_${TIMESTAMP}.log"
```

---

## 4. Encryption, Checksums & Key Recovery Runbook

1.  **Asymmetric Encryption:**
    All backup archives are encrypted immediately upon creation using GPG asymmetric encryption (Public Key: `ops@maha-agri.gov.in`, Key ID: `0xMAHAAGRI2026`).
2.  **Zero Plaintext Disk Writes:**
    The backup stream is piped directly to GPG in memory:
    ```bash
    pg_dump ... | gpg --batch --yes --encrypt --recipient ops@maha-agri.gov.in -o "${BACKUP_FILE}.gpg"
    ```
3.  **Checksum Manifest:**
    Immediately compute and store the SHA-256 digest:
    ```bash
    sha256sum "${BACKUP_FILE}.gpg" > "${BACKUP_FILE}.gpg.sha256"
    ```
4.  **Key Recovery & Escrow:**
    *   The corresponding private decryption key must be stored in two air-gapped hardware security modules (HSM) / encrypted offline USB tokens held by the Director of Information Technology and the Lead Database Administrator.
    *   A loss of the GPG private key renders all encrypted backups permanently unrecoverable.

---

## 5. Retention Policy Guidelines

> [!NOTE]
> Retention schedules must align with specific departmental administrative policies, state archives guidelines, and recruitment audit rules, rather than assuming a universal 7-year statutory period.

*   **Continuous WAL Logs (PITR):** 7 days (rolling window for point-in-time recovery).
*   **Daily Snapshots:** 30 days.
*   **Weekly Snapshots:** 12 weeks.
*   **Monthly Historical Snapshots:** 12 months.
*   **Permanent Archive:** Subject to official Maharashtra Department of Agriculture archival regulations.

---

## 6. Actual Restoration-Test Procedure (Sandbox Drill)

A backup is classified as unverified until successfully restored in an isolated test environment:

1.  **Provision Test Container:**
    ```bash
    docker run --name pg_restore_drill -e POSTGRES_PASSWORD=restore_test_pass -d -p 5439:5432 postgres:16-alpine
    ```
2.  **Install Required Extensions:**
    ```bash
    psql -h localhost -p 5439 -U postgres -c "CREATE EXTENSION IF NOT EXISTS \"uuid-ossp\";"
    psql -h localhost -p 5439 -U postgres -c "CREATE EXTENSION IF NOT EXISTS pgcrypto;"
    psql -h localhost -p 5439 -U postgres -c "CREATE EXTENSION IF NOT EXISTS postgis;"
    ```
3.  **Decrypt & Restore:**
    ```bash
    gpg --decrypt "${BACKUP_FILE}.gpg" | pg_restore -h localhost -p 5439 -U postgres -d postgres --clean --if-exists
    ```
4.  **Integrity Validation Query:**
    ```sql
    -- Confirm critical tables exist and have valid non-zero counts
    SELECT count(*) FROM public.rms_job_postings;
    SELECT count(*) FROM public.rms_applications;
    SELECT count(*) FROM public.rms_interview_slots;
    ```
5.  **Tear Down:**
    ```bash
    docker stop pg_restore_drill && docker rm pg_restore_drill
    ```

---

## 7. Pre-Migration Snapshot Protocol (Staging & Production)

Prior to applying any database migration (including `20261106200000_rms_atomic_interview_slot_booking.sql`):
1. **Execute Snapshot:**
   ```bash
   TIMESTAMP=$(date +%Y%m%d_%H%M%S)
   pg_dump -h "${DB_HOST}" -p 5432 -U "${DB_USER}" -d postgres -Fc \
     -f "backups/pre_migration_${ENV}_${TIMESTAMP}.dump"
   ```
2. **Verify Checksum:**
   ```bash
   sha256sum "backups/pre_migration_${ENV}_${TIMESTAMP}.dump" > "backups/pre_migration_${ENV}_${TIMESTAMP}.dump.sha256"
   ```
3. **Rollback Assurance:** Keep this snapshot accessible locally or on cold storage before proceeding with migration execution.
