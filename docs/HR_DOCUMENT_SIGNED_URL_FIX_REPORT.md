# MAHA-AGRI — HR Document Signed URL Fix Report (Phase 3)

## 1. Scope & Vulnerability Fixed

- **Primary Authorized Target:** `src/careers/admin/HRDocumentVerification.tsx` (`L221`)
- **Additional Affected Admin Views Identified & Fixed (User-Approved):**
  - `src/careers/admin/HRCandidateProfile.tsx` (`L750-755`)
  - `src/careers/admin/HRInterviewWorkspace.tsx` (`L191-196`, `L591-601`)
- **Supporting Signed URL Helper & Client Isolation:** `src/careers/lib/api.ts` (`extractCandidateDocObjectPath`, `getCandidateDocumentSignedUrl`) & `src/careers/dashboard/Documents.tsx`

### Prior Defects
1. `HRDocumentVerification.tsx:221` and `HRCandidateProfile.tsx:751` rendered raw `<a href={doc.storage_path}>`, failing completely on bucket-relative private object keys (`userId/applicationId/file.ext`) and relying previously on expiring 1-hour URLs persisted at upload time.
2. `HRInterviewWorkspace.tsx:193-195` queried `rms_candidate_documents.storage_path` and called `.from('rms-documents').getPublicUrl(...)` — wrong bucket name (uploads go to private `candidate-docs`) and unsafe `getPublicUrl`.
3. `getCandidateDocumentSignedUrl` in `api.ts` previously picked `candidateSupabase` whenever any stale candidate token existed in browser `localStorage`, which could isolate or misroute an HR/Admin reviewer session on dual-portal browsers.

---

## 2. Implemented Changes

1. **`src/careers/lib/api.ts` (`extractCandidateDocObjectPath` + `getCandidateDocumentSignedUrl`):**
   - Added `CandidateDocClientScope = 'auto' | 'candidate' | 'staff'`.
   - **`'staff'` scope** strictly uses staff `supabase` client and fails closed (`Staff authentication session required to view candidate documents.`) if no staff session exists — never falling back to `candidateSupabase`.
   - **`'candidate'` scope** strictly uses `candidateSupabase` and fails closed if no candidate session exists.
   - Normalized relative object keys and legacy URLs (`/candidate-docs/...`), stripped query strings, decoded safe path segments, and rejected traversal attempts (`..`, `.`), empty keys, and wrong buckets (`/rms-documents/`).
   - Bounded signed URL expiry (`ttl = Math.min(3600, Math.max(1, Math.floor(expiresInSeconds)))`, default `300s`).
2. **`src/careers/admin/HRDocumentVerification.tsx`:**
   - Replaced `<a href={doc.storage_path}>` with an explicit async button triggering `getCandidateDocumentSignedUrl(doc.storage_path, 300, 'staff')`.
   - Added loading spinner (`openingDocId`) and dismissible inline `docViewError` banner handling expired sessions, missing keys, Storage RLS rejections, or blocked pop-ups.
   - Preserved all existing `Verify`, `Correction`, and `Reject` workflows and auth checks untouched.
3. **`src/careers/admin/HRCandidateProfile.tsx`:**
   - Replaced `<a href={doc.storage_path}>` (`L751`) with `handleOpenDocument(doc)` calling `getCandidateDocumentSignedUrl(doc.storage_path, 300, 'staff')` plus dismissible `docViewError` banner in Documents tab.
4. **`src/careers/admin/HRInterviewWorkspace.tsx`:**
   - Removed eager `getPublicUrl` from wrong `rms-documents` bucket; stores `resumeStoragePath` and mints a fresh `300s` signed URL **on click** via `getCandidateDocumentSignedUrl(resumeStoragePath, 300, 'staff')`, preventing stale mid-interview URL expiry and reporting inline errors cleanly.
5. **`src/careers/dashboard/Documents.tsx`:**
   - Updated candidate `handleOpenDocument` to pass explicit `'candidate'` scope (`getCandidateDocumentSignedUrl(storagePath, 300, 'candidate')`) and surface a dismissible `docViewError` banner on error/popup block.

---

## 3. Storage RLS Verification (Staging Dump Catalog Evidence)

Verified live Staging `storage.objects` policies from `02_auth_and_storage/storage_metadata.json` and PostgreSQL `17.12` catalog inspection:
- `candidate_docs_insert` (`INSERT`, `{authenticated}`): `bucket_id = 'candidate-docs' AND (storage.foldername(name))[1] = auth.uid()::text`
- `candidate_docs_select` (`SELECT`, `{authenticated}`): `bucket_id = 'candidate-docs' AND (storage.foldername(name))[1] = auth.uid()::text`
- `candidate_docs_staff_select` (`SELECT`, `{authenticated}`): `bucket_id = 'candidate-docs' AND (is_admin() OR is_hr_or_admin() OR is_staff())` *(present on Staging out-of-band; proposed SQL migration patch documented in `docs/MIGRATION_TRACK_A_VALIDATION_REPORT.md` and independently audited in `PHASE4_STAGING_READINESS_AND_SECURITY_AUDIT.md`)*.

---

## 4. Verification Summary

- `src/careers/portal/__tests__/signedUrlAndHrAccess.test.mjs`: **4/4 PASS (`exit 0`)** verifying path extraction, `..` traversal rejection, `'staff'`/`'candidate'` scope isolation, bounded TTL clamping, error propagation, and zero remaining raw `href={doc.storage_path}` / `getPublicUrl` / `rms-documents` usages across `HRDocumentVerification.tsx`, `HRCandidateProfile.tsx`, `HRInterviewWorkspace.tsx`, and `Documents.tsx`.
- Live Supabase network download against Staging `vlpschmvotaunsxcunnn` was **NOT executed** (blocked by read-only/offline staging restriction in Phase 3 Section F).
