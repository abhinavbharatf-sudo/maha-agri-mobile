# MAHA-AGRI – File & Document Storage Portability Architecture

**Document Version:** 1.0.0  
**Classification:** Engineering Specification  

---

## 1. Storage Portability Mandate

Document and file storage must not rely permanently on proprietary storage vendor APIs. The system currently stores candidate resumes, photograph uploads, signature scans, certificates, and soil test PDFs. All storage interactions must decouple file storage references from physical cloud URLs.

---

## 2. File Reference Schema & Storage Contract

Database tables (`rms_candidate_documents`, `document.documents`) must store relative object keys, MIME types, checksums, and metadata—never vendor CDN hostnames:

```
[ Application Table ]
  • id: UUID
  • file_key: "candidates/2026/04/aadhaar_doc_8f7b2a.pdf"  <── RELATIVE PATH ONLY
  • original_filename: "Aadhaar_Card.pdf"
  • mime_type: "application/pdf"
  • file_size_bytes: 421098
  • sha256_checksum: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
  • is_private: true
  • uploaded_at: timestamptz
```

### Prohibited Pattern
```typescript
// ❌ WRONG: Hardcoding vendor CDN URLs in database records
const fileUrl = "https://dmtetjahbxedugszztla.supabase.co/storage/v1/object/public/documents/abc.pdf";
```

### Approved Pattern
```typescript
// ✅ CORRECT: Storing relative key and generating signed/proxy URL at runtime
const fileKey = "documents/candidates/2026/abc.pdf";
const resolvedUrl = storageService.getSignedUrl(fileKey, { expiresInSeconds: 900 });
```

---

## 3. Storage Service Abstraction (`IStorageService`)

All future storage additions and existing adapters must implement a standard provider-neutral contract:

```typescript
export interface StorageUploadOptions {
  bucket: string;
  key: string;
  contentType: string;
  isPrivate?: boolean;
  metadata?: Record<string, string>;
}

export interface IStorageService {
  upload(fileBuffer: Buffer | Blob, options: StorageUploadOptions): Promise<{ key: string; checksum: string }>;
  download(key: string, bucket: string): Promise<Buffer>;
  getSignedUrl(key: string, bucket: string, expiresInSeconds: number): Promise<string>;
  delete(key: string, bucket: string): Promise<boolean>;
  exists(key: string, bucket: string): Promise<boolean>;
}
```

---

## 4. Migration Runbook: Supabase Storage to S3-Compatible Storage

To migrate all stored assets from Supabase Storage to a self-hosted MinIO cluster, AWS S3, or Hetzner Object Storage:

### Step 1: Install & Configure Rclone
```ini
# ~/.config/rclone/rclone.conf
[supabase_source]
type = s3
provider = Other
env_auth = false
access_key_id = <SUPABASE_S3_ACCESS_KEY>
secret_access_key = <SUPABASE_S3_SECRET_KEY>
endpoint = https://dmtetjahbxedugszztla.supabase.co/storage/v1/s3
acl = private

[target_storage]
type = s3
provider = Minio
endpoint = https://storage.maha-agri.gov.in
access_key_id = <TARGET_ACCESS_KEY>
secret_access_key = <TARGET_SECRET_KEY>
acl = private
```

### Step 2: Synchronize All Buckets
```bash
# Sync candidate documents bucket with checksum validation
rclone sync supabase_source:documents target_storage:documents --checksum --transfers 8 -P

# Sync photos and certificates
rclone sync supabase_source:photos target_storage:photos --checksum --transfers 8 -P
```

### Step 3: Switch Application Environment Configuration
Update application environment variables to point to the new S3 endpoint (`STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY`). No database changes required because all stored paths are relative.
