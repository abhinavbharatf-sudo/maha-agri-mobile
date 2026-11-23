# MAHA-AGRI – 14-Point Production Deployment Checklist & Verification Protocol

**Document Version:** 1.0.0  
**Classification:** Standard Operating Procedure (Pre-Deployment Gate)  

---

## 1. The 14-Point Pre-Deployment Checklist

Every production release must strictly satisfy all fourteen gates before traffic is routed:

- [ ] **Gate 1: Infrastructure Verification:** Production PostgreSQL 16 cluster, PostGIS extension, and compute instances healthy and monitored.
- [ ] **Gate 2: Database Migration Sequence:** All migration scripts (`supabase/migrations/*.sql` and `database/phase1/*.sql`) executed in chronological order with zero schema errors.
- [ ] **Gate 3: Database Pre-Backup:** Fresh `pg_dump` snapshot taken and verified immediately prior to applying new migrations.
- [ ] **Gate 4: Storage Bucket Integrity:** Document and photo buckets verified with private ACLs and valid CORS headers.
- [ ] **Gate 5: Environment & Secrets Audit:** Zero hardcoded keys, zero placeholders (`your-project.supabase.co` or `placeholder`), production `VITE_APP_ENV=production`.
- [ ] **Gate 6: Candidate Authentication Verification:** WhatsApp OTP dispatch and signature verification active. Dummy OTP strictly disabled (`VITE_ENABLE_DUMMY_OTP=false`).
- [ ] **Gate 7: Payment Gateway Readiness:** Razorpay production credentials configured, webhook secret verified, payment receipt generator verified.
- [ ] **Gate 8: Notification Delivery Gate:** WhatsApp Business API account verified, HSM templates approved by Meta for OTP and interview alerts.
- [ ] **Gate 9: SSL/TLS & Domain Security:** HSTS enabled, TLS 1.3 enforced, valid government domain certificate (`*.maha-agri.gov.in`).
- [ ] **Gate 10: Database Permissions & RLS:** `REVOKE ALL FROM anon` for sensitive RPCs (`rms_book_interview_slot`), RLS policies verified on all tables.
- [ ] **Gate 11: Monitoring & Error Tracking:** Real-time logging, uptime probes, and Sentry/Prometheus metric scrapers active.
- [ ] **Gate 12: Rollback Protocol Ready:** Rollback migration and container rollback commands verified and staged.
- [ ] **Gate 13: Production Smoke Tests:** End-to-end smoke test executed on candidate registration, job application, and slot picker.
- [ ] **Gate 14: Post-Deployment Audit:** Database connections, memory utilization, and error logs monitored for 60 minutes post-release.

---

## 2. Emergency Rollback Runbook

If a production release encounters critical defects:
1. **Container Rollback:**
   ```bash
   docker service update --image maha-agri-frontend:previous_stable maha_agri_web
   ```
2. **Database Schema Rollback:**
   Execute corresponding down-migration script or restore from pre-deployment snapshot (Gate 3).

---

## 3. Production Migration Approval Gate: `rms_book_interview_slot`

> [!CAUTION]
> **Production Hard Stop:**
> Migration `20261106200000_rms_atomic_interview_slot_booking.sql` is strictly quarantined from Production (`ABF DIGITAL` / `dmtetjahbxedugszztla`) until:
> 1. Separate Staging project `MAHA-AGRI-STAGING` is created and configured.
> 2. The migration is applied and validated in Staging.
> 3. The 10 real PostgreSQL concurrency scenarios pass with 0 errors.
> 4. The project owner provides explicit, documented approval to promote.

### Staged Production Deployment Command:
```sql
-- To be run in Production Supabase SQL Editor ONLY after explicit owner approval:
-- File: supabase/migrations/20261106200000_rms_atomic_interview_slot_booking.sql
```

### Pre-Deployment Verification:
- Target Ref: `dmtetjahbxedugszztla`
- Target Name: `ABF DIGITAL`
- Pre-migration backup verified.
- Rollback script staged: `DROP FUNCTION IF EXISTS public.rms_book_interview_slot(uuid, uuid);`
