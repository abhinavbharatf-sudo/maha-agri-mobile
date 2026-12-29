/**
 * File storage service.
 *
 * Wraps Supabase Storage uploads + the file_metadata table. call uploadFile()
 * to push a file to a bucket and record its metadata in one step. Future
 * modules call this instead of touching Storage or file_metadata directly.
 */

import { supabase, supabaseUntyped } from '../supabase/client';
import type { FileMetadata } from '../types/database';
import { validateDocumentUpload } from '../utils/security';

export interface UploadOptions {
  bucket: string;
  path: string;
  file: File;
  entityType?: string;
  entityId?: string;
  expiresInSeconds?: number;
}

export interface UploadResult {
  metadata: FileMetadata | null;
  signedUrl: string | null;
  error: string | null;
}

export async function uploadFile(opts: UploadOptions): Promise<UploadResult> {
  const { bucket, path, file, entityType, entityId, expiresInSeconds = 3600 } = opts;

  if (!path || path.includes('..') || path.startsWith('/') || path.includes('\\')) {
    return { metadata: null, signedUrl: null, error: 'Invalid upload storage path.' };
  }

  const validation = validateDocumentUpload(file);
  if (!validation.valid) {
    return { metadata: null, signedUrl: null, error: validation.error || 'Invalid file upload.' };
  }

  const { error: upErr } = await supabase.storage
    .from(bucket)
    .upload(path, file, { upsert: true, contentType: file.type });

  if (upErr) return { metadata: null, signedUrl: null, error: upErr.message };

  const ttl = Math.min(3600, Math.max(60, Math.floor(expiresInSeconds)));
  const { data: urlData, error: signErr } = await supabase.storage.from(bucket).createSignedUrl(path, ttl);
  if (signErr) return { metadata: null, signedUrl: null, error: signErr.message };
  const signedUrl = urlData?.signedUrl ?? null;

  const { data: meta, error: metaErr } = await supabaseUntyped
    .from('file_metadata')
    .insert({
      storage_bucket: bucket,
      storage_path: path,
      file_name: validation.sanitizedName,
      mime_type: file.type,
      size_bytes: file.size,
      entity_type: entityType ?? null,
      entity_id: entityId ?? null,
    })
    .select()
    .single();

  if (metaErr) return { metadata: null, signedUrl, error: metaErr.message };

  return { metadata: meta as FileMetadata, signedUrl, error: null };
}

export async function deleteFile(metadataId: string, bucket: string, path: string): Promise<{ error: string | null }> {
  const { error: storageErr } = await supabase.storage.from(bucket).remove([path]);
  if (storageErr) return { error: storageErr.message };

  const { error: dbErr } = await supabaseUntyped.from('file_metadata').delete().eq('id', metadataId);
  return { error: dbErr?.message ?? null };
}

export async function getSignedFileUrl(
  bucket: string,
  path: string,
  expiresInSeconds = 3600,
): Promise<string | null> {
  if (!path || path.includes('..') || path.startsWith('/') || path.includes('\\')) {
    return null;
  }
  const ttl = Math.min(3600, Math.max(60, Math.floor(expiresInSeconds)));
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, ttl);
  if (error) return null;
  return data?.signedUrl ?? null;
}
