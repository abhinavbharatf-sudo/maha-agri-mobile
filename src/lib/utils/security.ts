const ALLOWED_DOCUMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const ALLOWED_DOCUMENT_EXTENSIONS = new Set([
  'pdf',
  'jpg',
  'jpeg',
  'png',
  'webp',
]);

export const MAX_DOCUMENT_UPLOAD_BYTES = 10 * 1024 * 1024;

export interface DocumentUploadValidationResult {
  valid: boolean;
  sanitizedName: string;
  safeExtension: string;
  error?: string;
}

/**
 * Validates external or relative navigation links so dangerous URI schemes
 * such as `javascript:` or `data:` are never placed in DOM `href` or redirects.
 */
export function safeExternalHttpUrl(
  rawUrl?: string | null,
  options: { allowRelative?: boolean } = {},
): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  if (options.allowRelative && trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Validates file type, size, and filename before uploading candidate documents.
 */
export function validateDocumentUpload(file: {
  name: string;
  type: string;
  size: number;
}): DocumentUploadValidationResult {
  const baseName = (file.name || '').split(/[\\/]/).pop() || '';
  const sanitizedName = baseName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const dotIdx = sanitizedName.lastIndexOf('.');
  const safeExtension = dotIdx > 0 ? sanitizedName.slice(dotIdx + 1).toLowerCase() : '';
  const normalizedMime = (file.type || '').trim().toLowerCase();

  if (!sanitizedName || !safeExtension || !ALLOWED_DOCUMENT_EXTENSIONS.has(safeExtension)) {
    return {
      valid: false,
      sanitizedName: sanitizedName || 'upload',
      safeExtension,
      error: 'Unsupported file extension. Only PDF, JPG, JPEG, PNG, and WEBP files are allowed.',
    };
  }

  if (!ALLOWED_DOCUMENT_MIME_TYPES.has(normalizedMime)) {
    return {
      valid: false,
      sanitizedName,
      safeExtension,
      error: 'Unsupported file MIME type. Only PDF, JPEG, PNG, and WEBP documents are accepted.',
    };
  }

  if (!Number.isFinite(file.size) || file.size <= 0) {
    return {
      valid: false,
      sanitizedName,
      safeExtension,
      error: 'Selected file is empty and cannot be uploaded.',
    };
  }

  if (file.size > MAX_DOCUMENT_UPLOAD_BYTES) {
    return {
      valid: false,
      sanitizedName,
      safeExtension,
      error: 'File exceeds the 10 MB maximum upload limit.',
    };
  }

  return {
    valid: true,
    sanitizedName,
    safeExtension,
  };
}

/**
 * Masks mobile numbers in diagnostic logs to prevent PII leakage.
 */
export function maskPhoneForLog(phone?: string | null): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 4) return '***';
  return `***${digits.slice(-4)}`;
}
