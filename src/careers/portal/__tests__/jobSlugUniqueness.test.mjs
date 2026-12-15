import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  slugifySlugSegment,
  buildAutoSlugBase,
  buildDuplicateSlugBase,
  resolveUniqueJobSlug,
  isSlugUniqueViolation,
  computeRetryDelayMs,
  executeWithUniqueSlugRetry,
} from '../../lib/jobSlug.ts';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '../../../..');

/**
 * Isolated in-memory harness mimicking PostgreSQL `rms_job_postings`
 * `UNIQUE (slug)` (`rms_job_postings_slug_key`) across active + trashed rows.
 */
function createInMemoryJobStore(initialRows = []) {
  const rows = initialRows.map((r) => ({ ...r }));

  const matchOrFilter = (slug, canonicalBase, department) => {
    const deptSlug = department ? slugifySlugSegment(department) : '';
    if (slug === canonicalBase || slug.startsWith(`${canonicalBase}-`)) return true;
    if (deptSlug && canonicalBase !== deptSlug && !canonicalBase.endsWith(`-${deptSlug}`)) {
      const withDept = `${canonicalBase}-${deptSlug}`;
      if (slug === withDept || slug.startsWith(`${withDept}-`)) return true;
    }
    return false;
  };

  const fetchTakenSlugs = async (canonicalBase, department, excludeId) =>
    rows
      .filter((r) => r.id !== excludeId && matchOrFilter(r.slug, canonicalBase, department))
      .map((r) => r.slug);

  const executeWrite = (job, excludeId) => async (resolvedSlug) => {
    const conflict = rows.find((r) => r.slug === resolvedSlug && r.id !== excludeId);
    if (conflict) {
      return {
        data: null,
        error: {
          code: '23505',
          message: 'duplicate key value violates unique constraint "rms_job_postings_slug_key"',
        },
      };
    }
    const existingIdx = excludeId ? rows.findIndex((r) => r.id === excludeId) : -1;
    if (existingIdx >= 0) {
      rows[existingIdx] = { ...rows[existingIdx], ...job, slug: resolvedSlug };
      return { data: rows[existingIdx], error: null };
    }
    const inserted = { id: `job-${rows.length + 1}`, is_trashed: false, ...job, slug: resolvedSlug };
    rows.push(inserted);
    return { data: inserted, error: null };
  };

  return { rows, fetchTakenSlugs, executeWrite };
}

function createBarrier(count) {
  let arrived = 0;
  let release;
  const gate = new Promise((res) => {
    release = res;
  });
  return async () => {
    arrived += 1;
    if (arrived === count) release();
    await gate;
  };
}

test('RMS Job Posting Unique Slug & Concurrency Hardening Suite', async (t) => {
  await t.test('1. Same job title across different departments produces distinct slugs', () => {
    const slugA = resolveUniqueJobSlug({
      title: 'District Coordinator',
      department: 'MAHA-AGRI Operations',
      existingSlugs: [],
    });
    const slugB = resolveUniqueJobSlug({
      title: 'District Coordinator',
      department: 'Soil Testing',
      existingSlugs: [slugA],
    });
    const slugC = resolveUniqueJobSlug({
      title: 'District Coordinator',
      department: 'Horticulture',
      existingSlugs: [slugA, slugB],
    });

    assert.equal(slugA, 'district-coordinator-maha-agri-operations');
    assert.equal(slugB, 'district-coordinator-soil-testing');
    assert.equal(slugC, 'district-coordinator-horticulture');
  });

  await t.test('2. Bounded exponential backoff + randomized jitter computation', () => {
    assert.equal(computeRetryDelayMs(0, 20, 320, 40, () => 0), 20);
    assert.equal(computeRetryDelayMs(1, 20, 320, 40, () => 0.5), 60);
    assert.equal(computeRetryDelayMs(2, 20, 320, 40, () => 0.99), 119);
    // Bounded at maxDelayMs + jitter
    assert.equal(computeRetryDelayMs(8, 20, 320, 40, () => 0), 320);
    assert.equal(computeRetryDelayMs(8, 20, 320, 40, () => 0.5), 340);
  });

  await t.test('3. Existing trashed job slug collision skips trashed slug cleanly', async () => {
    const store = createInMemoryJobStore([
      {
        id: 'trashed-1',
        title: 'District Coordinator',
        department: 'Soil Testing',
        slug: 'district-coordinator-soil-testing',
        is_trashed: true,
      },
    ]);

    const res = await executeWithUniqueSlugRetry({
      title: 'District Coordinator',
      department: 'Soil Testing',
      fetchTakenSlugs: store.fetchTakenSlugs,
      executeWrite: store.executeWrite({
        title: 'District Coordinator',
        department: 'Soil Testing',
      }),
    });

    assert.equal(res.error, null);
    assert.equal(res.resolvedSlug, 'district-coordinator-soil-testing-2');
    assert.equal(res.attempts, 1);
  });

  await t.test('4. Existing saved job editing preserves original URL slug', async () => {
    const store = createInMemoryJobStore([
      {
        id: 'saved-1',
        title: 'District Coordinator',
        department: 'Operations',
        slug: 'district-coordinator',
        is_trashed: false,
      },
    ]);

    const res = await executeWithUniqueSlugRetry({
      title: 'District Coordinator (Revised)',
      department: 'Water Conservation',
      requestedSlug: 'district-coordinator',
      excludeId: 'saved-1',
      fetchTakenSlugs: store.fetchTakenSlugs,
      executeWrite: store.executeWrite(
        { title: 'District Coordinator (Revised)', department: 'Water Conservation' },
        'saved-1',
      ),
    });

    assert.equal(res.error, null);
    assert.equal(res.resolvedSlug, 'district-coordinator');
    assert.equal(store.rows[0].slug, 'district-coordinator');
  });

  const runConcurrentSaves = async (count, title, department) => {
    const store = createInMemoryJobStore();
    const barrier = createBarrier(count);
    let randSeq = 0;

    const results = await Promise.all(
      Array.from({ length: count }, (_, idx) =>
        executeWithUniqueSlugRetry({
          title,
          department,
          baseDelayMs: 2,
          maxDelayMs: 16,
          jitterMs: 5,
          randomFn: () => ((idx + ++randSeq) % 10) / 10,
          sleepFn: (ms) => new Promise((r) => setTimeout(r, ms)),
          fetchTakenSlugs: async (base, dept, excludeId) => {
            const initial = await store.fetchTakenSlugs(base, dept, excludeId);
            if (initial.length === 0) {
              await barrier();
            }
            return initial;
          },
          executeWrite: store.executeWrite({ title, department }),
        }),
      ),
    );

    const slugs = results.map((r) => r.data?.slug);
    assert.ok(results.every((r) => r.error === null), `All ${count} saves must succeed`);
    assert.equal(new Set(slugs).size, count, `All ${count} slugs must be unique`);
    for (const s of slugs) {
      assert.ok(!/-\d+-\d+$/.test(s), `Malformed chained suffix detected: ${s}`);
    }
    return slugs.sort();
  };

  await t.test('5. Concurrent Admin submissions: 2 simultaneous saves', async () => {
    const slugs = await runConcurrentSaves(2, 'Project Lead', 'Agronomy');
    assert.deepEqual(slugs, ['project-lead-agronomy', 'project-lead-agronomy-2']);
  });

  await t.test('6. Concurrent Admin submissions: 4 simultaneous saves', async () => {
    const slugs = await runConcurrentSaves(4, 'Field Officer', 'Horticulture');
    assert.deepEqual(slugs, [
      'field-officer-horticulture',
      'field-officer-horticulture-2',
      'field-officer-horticulture-3',
      'field-officer-horticulture-4',
    ]);
  });

  await t.test('7. Concurrent Admin submissions: 5 simultaneous saves', async () => {
    const slugs = await runConcurrentSaves(5, 'Lab Tech', 'Water');
    assert.deepEqual(slugs, [
      'lab-tech-water',
      'lab-tech-water-2',
      'lab-tech-water-3',
      'lab-tech-water-4',
      'lab-tech-water-5',
    ]);
  });

  await t.test('8. Concurrent Admin submissions: 10 simultaneous saves produce clean sequential slugs without chaining', async () => {
    const slugs = await runConcurrentSaves(10, 'District Coordinator', 'MAHA-AGRI');
    const expected = [
      'district-coordinator-maha-agri',
      'district-coordinator-maha-agri-10',
      'district-coordinator-maha-agri-2',
      'district-coordinator-maha-agri-3',
      'district-coordinator-maha-agri-4',
      'district-coordinator-maha-agri-5',
      'district-coordinator-maha-agri-6',
      'district-coordinator-maha-agri-7',
      'district-coordinator-maha-agri-8',
      'district-coordinator-maha-agri-9',
    ];
    assert.deepEqual(slugs, expected);
  });

  await t.test('9. Multiple successive 23505 collisions re-query DB, apply backoff+jitter, and produce clean candidates', async () => {
    const store = createInMemoryJobStore([
      { id: '1', slug: 'analyst-agri', is_trashed: false },
    ]);
    const recordedDelays = [];
    const triedSlugs = [];
    let forceHiddenCollisions = 3;

    const res = await executeWithUniqueSlugRetry({
      title: 'Analyst',
      department: 'Agri',
      baseDelayMs: 10,
      maxDelayMs: 80,
      jitterMs: 10,
      randomFn: () => 0.5,
      sleepFn: async (ms) => {
        recordedDelays.push(ms);
      },
      fetchTakenSlugs: store.fetchTakenSlugs,
      executeWrite: async (slug) => {
        triedSlugs.push(slug);
        if (forceHiddenCollisions > 0) {
          forceHiddenCollisions -= 1;
          store.rows.push({ id: `hidden-${forceHiddenCollisions}`, slug });
          return {
            data: null,
            error: {
              code: '23505',
              message: 'duplicate key value violates unique constraint "rms_job_postings_slug_key"',
            },
          };
        }
        return store.executeWrite({ title: 'Analyst', department: 'Agri' })(slug);
      },
    });

    assert.equal(res.error, null);
    assert.deepEqual(triedSlugs, [
      'analyst-agri-2',
      'analyst-agri-3',
      'analyst-agri-4',
      'analyst-agri-5',
    ]);
    assert.deepEqual(recordedDelays, [15, 25, 45]);
    assert.equal(res.resolvedSlug, 'analyst-agri-5');
  });

  await t.test('10. Duplicate Job operation uses shared retry protection and avoids -copy chains', async () => {
    const store = createInMemoryJobStore([
      { id: 'src-1', title: 'Soil Expert', slug: 'soil-expert', is_trashed: false },
      { id: 'src-2', title: 'Soil Expert (Copy)', slug: 'soil-expert-copy', is_trashed: false },
    ]);

    const copyBase = buildDuplicateSlugBase('soil-expert-copy', 'Soil Expert (Copy)');
    assert.equal(copyBase, 'soil-expert-copy');

    const barrier = createBarrier(3);
    const dupResults = await Promise.all(
      Array.from({ length: 3 }, (_, idx) =>
        executeWithUniqueSlugRetry({
          title: 'Soil Expert (Copy)',
          requestedSlug: copyBase,
          baseDelayMs: 2,
          maxDelayMs: 16,
          jitterMs: 4,
          randomFn: () => idx / 3,
          sleepFn: (ms) => new Promise((r) => setTimeout(r, ms)),
          fetchTakenSlugs: async (base, dept, excludeId) => {
            const initial = await store.fetchTakenSlugs(base, dept, excludeId);
            if (initial.length <= 1) await barrier();
            return initial;
          },
          executeWrite: store.executeWrite({ title: 'Soil Expert (Copy)' }),
        }),
      ),
    );

    const dupSlugs = dupResults.map((r) => r.data?.slug).sort();
    assert.deepEqual(dupSlugs, ['soil-expert-copy-2', 'soil-expert-copy-3', 'soil-expert-copy-4']);
  });

  await t.test('11. Retry exhaustion returns an actionable error message without silent failure', async () => {
    const res = await executeWithUniqueSlugRetry({
      title: 'Coordinator',
      department: 'Finance',
      maxRetries: 4,
      baseDelayMs: 5,
      maxDelayMs: 20,
      jitterMs: 2,
      randomFn: () => 0,
      sleepFn: async () => {},
      fetchTakenSlugs: async () => [],
      executeWrite: async () => ({
        data: null,
        error: {
          code: '23505',
          message: 'duplicate key value violates unique constraint "rms_job_postings_slug_key"',
        },
      }),
    });

    assert.equal(res.data, null);
    assert.equal(res.attempts, 5);
    assert.equal(res.delaysMs.length, 4);
    assert.ok(isSlugUniqueViolation(res.error));
    assert.match(res.error.message, /Unable to reserve a unique URL slug.*after 5 attempts/i);
  });

  await t.test('12. Production wiring: api.ts routes both upsertJob and duplicateJob through executeWithUniqueSlugRetry', () => {
    const apiSrc = readFileSync(resolve(projectRoot, 'src/careers/lib/api.ts'), 'utf8');
    const editorSrc = readFileSync(resolve(projectRoot, 'src/careers/admin/HRJobPostingEditor.tsx'), 'utf8');
    assert.ok(apiSrc.includes('executeWithUniqueSlugRetry'), 'api.ts must use shared executeWithUniqueSlugRetry');
    assert.ok(apiSrc.includes('buildDuplicateSlugBase'), 'duplicateJob must use buildDuplicateSlugBase');
    assert.ok(apiSrc.includes('fetchTakenJobSlugsFromDb'), 'api.ts must re-query DB slugs before retries');
    assert.ok(editorSrc.includes('(!prev.id && !isSlugManuallyEdited) || isSlugEmpty'), 'Editor must preserve existing saved slugs');
  });
});
