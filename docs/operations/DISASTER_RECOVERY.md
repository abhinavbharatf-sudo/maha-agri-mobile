# MAHA-AGRI – Disaster Recovery (DR) Plan & Business Continuity

**Document Version:** 1.0.0  
**Classification:** Emergency Operating Procedure  

---

## 1. Disaster Scenarios & Response Procedures

| Scenario Code | Trigger Event | Primary Threat | DR Action Plan |
| :--- | :--- | :--- | :--- |
| **DR-01** | Primary Cloud Outage (Supabase / AWS regional outage) | System unavailable to candidates & government officers | Trigger DNS failover to standby bare-metal/secondary cloud cluster. Restore from latest off-site backup. |
| **DR-02** | Database Corruption / Unintended Mass Deletion | Data loss or table invalidation | Execute Point-in-Time Recovery (PITR) to exact minute prior to incident. |
| **DR-03** | Storage Provider Failure | Inability to access candidate documents / certificates | Re-point storage service adapter to secondary S3 mirror. |
| **DR-04** | Master Key / Secret Compromise | Unauthorized access to backend or database | Execute Emergency Key Rotation: revoke JWT secret, rotate database passwords, re-issue Razorpay webhook secret. |

---

## 2. Emergency Failover Runbook (DNS & Compute)

1. **Verify Outage:** Confirm primary endpoint unreachability across 3 independent geographic monitoring nodes.
2. **Promote Standby Database:** If operating hot-standby replication, issue `SELECT pg_promote();`. If cold standby, restore latest backup dump.
3. **Deploy Containerized Stack:**
   ```bash
   cd /opt/maha-agri/project
   docker compose -f docker-compose.prod.yml up -d
   ```
4. **Update Cloudflare / Authoritative DNS:**
   Switch `A` record for `maha-agri.gov.in` and `careers.maha-agri.gov.in` to Standby Cluster Virtual IP.
5. **Verify Core Routes:**
   *   Candidate Application Wizard (`/careers/portal/apply/:jobId`)
   *   Candidate Dashboard (`/candidate/dashboard`)
   *   Payment webhook reception endpoint

---

## 3. Communication & Escalation Protocol

*   **Incident Commander:** Lead Technical Architect
*   **Database Administrator:** Lead Database Engineer
*   **Security Officer:** Security Assurance Lead
*   **Government Liaison:** Director of Information Technology (MAHA-AGRI)

**Internal Notice Template:**
> "URGENT: Incident DR-[Code] declared at [Timestamp IST]. Failover sequence initiated towards Secondary Cluster. Estimated RTO: [X] minutes. Status updates every 15 minutes."

---

## 4. Migration Failure & Database Rollback Runbook

If a deployed stored procedure or migration script introduces critical execution faults:
1. **Immediate Execution Rollback:**
   ```sql
   -- Drop the newly deployed stored procedure to prevent faulty execution
   DROP FUNCTION IF EXISTS public.rms_book_interview_slot(uuid, uuid);
   ```
2. **Revert Frontend Release (if paired with new UI contract):**
   ```bash
   git revert HEAD -m 1
   npm run build
   ```
3. **Point-in-Time Restore (if data corruption occurs):**
   Restore from the verified pre-migration snapshot taken immediately prior to migration execution.
