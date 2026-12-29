/**
 * Pure URL slug utilities and concurrency-safe retry orchestration for RMS job postings.
 * Ensures postings with identical titles across different departments, trashed-row collisions,
 * duplicate operations, and concurrent Admin saves always resolve to clean unique sequential slugs.
 */

export function slugifySlugSegment(value: string): string {
  return (value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function buildAutoSlugBase(title: string, department?: string | null): string {
  const rawTitle = (title || '').trim();
  const titleSlug = slugifySlugSegment(rawTitle);
  const deptSlug = department ? slugifySlugSegment(department) : '';

  if (!titleSlug && !deptSlug) {
    return rawTitle ? 'job-posting' : '';
  }
  if (!titleSlug) {
    return deptSlug;
  }
  if (!deptSlug) {
    return titleSlug;
  }
  if (titleSlug === deptSlug || titleSlug.endsWith(`-${deptSlug}`)) {
    return titleSlug;
  }
  return `${titleSlug}-${deptSlug}`;
}

export function buildDuplicateSlugBase(
  sourceSlug?: string | null,
  sourceTitle?: string | null,
): string {
  const clean =
    slugifySlugSegment(sourceSlug || '') ||
    buildAutoSlugBase(sourceTitle || '') ||
    'job-posting';
  // Collapse prior '-copy', '-copy-<n>', or legacy '-copy-<timestamp>' suffixes so repeated duplicates stay sequential
  const stripped = clean.replace(/-copy(?:-(?:\d+|[a-z0-9]{5,}))?$/, '');
  return `${stripped || clean}-copy`;
}

export interface ResolveUniqueJobSlugInput {
  title: string;
  department?: string | null;
  requestedSlug?: string | null;
  existingSlugs?: Iterable<string>;
}

export function resolveUniqueJobSlug({
  title,
  department,
  requestedSlug,
  existingSlugs = [],
}: ResolveUniqueJobSlugInput): string {
  const taken = new Set<string>();
  for (const slug of existingSlugs) {
    const normalized = (slug || '').trim().toLowerCase();
    if (normalized) taken.add(normalized);
  }

  const normalizedRequested = requestedSlug ? slugifySlugSegment(requestedSlug) : '';
  const base = normalizedRequested || buildAutoSlugBase(title, department);
  if (!base) return '';

  if (!taken.has(base)) {
    return base;
  }

  const deptSlug = department ? slugifySlugSegment(department) : '';
  if (normalizedRequested && deptSlug && base !== deptSlug && !base.endsWith(`-${deptSlug}`)) {
    const withDept = `${base}-${deptSlug}`;
    if (!taken.has(withDept)) {
      return withDept;
    }
    let deptCounter = 2;
    while (taken.has(`${withDept}-${deptCounter}`)) {
      deptCounter += 1;
    }
    return `${withDept}-${deptCounter}`;
  }

  let counter = 2;
  while (taken.has(`${base}-${counter}`)) {
    counter += 1;
  }
  return `${base}-${counter}`;
}

export function isSlugUniqueViolation(
  err: { code?: string; message?: string; details?: string } | null | undefined,
): boolean {
  if (!err) return false;
  const combinedText = `${err.message || ''} ${err.details || ''}`;
  return err.code === '23505' && combinedText.includes('rms_job_postings_slug_key');
}

export function computeRetryDelayMs(
  attemptIndex: number,
  baseDelayMs = 20,
  maxDelayMs = 320,
  jitterMs = 40,
  randomFn: () => number = Math.random,
): number {
  const expDelay = Math.min(maxDelayMs, baseDelayMs * Math.pow(2, Math.max(0, attemptIndex)));
  const clampedRand = Math.max(0, Math.min(1, randomFn()));
  const jitter = Math.floor(clampedRand * Math.max(0, jitterMs));
  return expDelay + jitter;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export interface SlugWriteRetryParams<TData, TError extends { code?: string; message?: string; details?: string }> {
  title: string;
  department?: string | null;
  requestedSlug?: string | null;
  excludeId?: string;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
  randomFn?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
  fetchTakenSlugs: (canonicalBase: string, department?: string | null, excludeId?: string) => Promise<string[]>;
  executeWrite: (resolvedSlug: string) => Promise<{ data: TData | null; error: TError | null }>;
}

/**
 * Executes a job insert/upsert with pre-write DB slug resolution and bounded
 * exponential backoff + randomized jitter on `rms_job_postings_slug_key` collisions.
 * Always resolves from the immutable `canonicalBase` to prevent chained suffixes (e.g. `slug-2-3`).
 */
export async function executeWithUniqueSlugRetry<
  TData,
  TError extends { code?: string; message?: string; details?: string },
>({
  title,
  department,
  requestedSlug,
  excludeId,
  maxRetries = 10,
  baseDelayMs = 20,
  maxDelayMs = 320,
  jitterMs = 40,
  randomFn = Math.random,
  sleepFn = defaultSleep,
  fetchTakenSlugs,
  executeWrite,
}: SlugWriteRetryParams<TData, TError>): Promise<{
  data: TData | null;
  error: (TError & { message: string }) | TError | null;
  resolvedSlug: string;
  attempts: number;
  delaysMs: number[];
}> {
  const normalizedRequested = requestedSlug ? slugifySlugSegment(requestedSlug) : '';
  const canonicalBase = normalizedRequested || buildAutoSlugBase(title, department);
  const attemptedSlugs = new Set<string>();
  const delaysMs: number[] = [];

  const pickNextSlug = async (): Promise<string> => {
    if (!canonicalBase) return '';
    const dbTaken = await fetchTakenSlugs(canonicalBase, department, excludeId);
    const mergedTaken = new Set<string>(attemptedSlugs);
    for (const s of dbTaken) {
      const clean = (s || '').trim().toLowerCase();
      if (clean) mergedTaken.add(clean);
    }
    return resolveUniqueJobSlug({
      title,
      department,
      requestedSlug: normalizedRequested || undefined,
      existingSlugs: mergedTaken,
    });
  };

  let currentSlug = await pickNextSlug();
  let lastResult: { data: TData | null; error: TError | null } = { data: null, error: null };
  let totalAttempts = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    totalAttempts = attempt + 1;
    if (currentSlug) attemptedSlugs.add(currentSlug);

    lastResult = await executeWrite(currentSlug);
    if (!isSlugUniqueViolation(lastResult.error)) {
      return {
        data: lastResult.data,
        error: lastResult.error,
        resolvedSlug: currentSlug,
        attempts: totalAttempts,
        delaysMs,
      };
    }

    if (attempt === maxRetries) {
      break;
    }

    const delayMs = computeRetryDelayMs(attempt, baseDelayMs, maxDelayMs, jitterMs, randomFn);
    delaysMs.push(delayMs);
    if (delayMs > 0) {
      await sleepFn(delayMs);
    }

    currentSlug = await pickNextSlug();
  }

  return {
    data: null,
    error: {
      ...(lastResult.error as TError),
      code: lastResult.error?.code || '23505',
      details: lastResult.error?.details || lastResult.error?.message,
      message: `Unable to reserve a unique URL slug for "${canonicalBase || 'job-posting'}" after ${totalAttempts} attempts due to concurrent saves. Please enter a distinct URL Slug manually and try again.`,
    },
    resolvedSlug: currentSlug,
    attempts: totalAttempts,
    delaysMs,
  };
}
