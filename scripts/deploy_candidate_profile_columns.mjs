import pg from 'pg';
import { loadDatabaseUrl, validateDatabaseUrl, STAGING_PROJECT_REF, PRODUCTION_PROJECT_REF } from './deploy_batch1.mjs';

const dbUrl = loadDatabaseUrl();
const validation = validateDatabaseUrl(dbUrl);
if (!validation.valid) {
  console.error('[FAIL-CLOSED] Invalid database connection string:', validation.error);
  process.exit(1);
}
if (dbUrl.includes(PRODUCTION_PROJECT_REF)) {
  console.error('[CRITICAL FAIL-CLOSED] Production project reference detected! Aborting immediately.');
  process.exit(1);
}
if (!dbUrl.includes(STAGING_PROJECT_REF)) {
  console.error('[CRITICAL FAIL-CLOSED] Not staging reference! Aborting.');
  process.exit(1);
}

console.log('✓ Target strictly verified as MAHA-AGRI STAGING (vlpschmvotaunsxcunnn)');

const client = new pg.Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

async function deploy() {
  await client.connect();
  console.log('Connected to Staging PostgreSQL database.');

  await client.query('BEGIN;');

  try {
    // 1. Add missing candidate profile columns idempotently
    console.log('Applying column additions to rms_candidate_profiles...');
    await client.query(`
      ALTER TABLE public.rms_candidate_profiles
        ADD COLUMN IF NOT EXISTS caste_category text,
        ADD COLUMN IF NOT EXISTS alternate_mobile text,
        ADD COLUMN IF NOT EXISTS aadhaar_hash text,
        ADD COLUMN IF NOT EXISTS permanent_same_as_current boolean DEFAULT false,
        ADD COLUMN IF NOT EXISTS permanent_address_line1 text,
        ADD COLUMN IF NOT EXISTS permanent_district text,
        ADD COLUMN IF NOT EXISTS permanent_taluka text,
        ADD COLUMN IF NOT EXISTS permanent_pincode text;
    `);

    // 2. Add performance & uniqueness indexes
    console.log('Creating indexes on rms_candidate_profiles...');
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_rms_candidate_caste_category
        ON public.rms_candidate_profiles(caste_category);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_rms_candidate_aadhaar_hash
        ON public.rms_candidate_profiles(aadhaar_hash)
        WHERE aadhaar_hash IS NOT NULL;

      CREATE INDEX IF NOT EXISTS idx_rms_candidate_permanent_district
        ON public.rms_candidate_profiles(permanent_district);
    `);

    // 3. Create or replace rms_check_aadhaar_duplicate RPC
    console.log('Creating rms_check_aadhaar_duplicate RPC...');
    await client.query(`
      CREATE OR REPLACE FUNCTION public.rms_check_aadhaar_duplicate(
        p_aadhaar_hash text,
        p_user_id text DEFAULT NULL,
        p_mobile text DEFAULT NULL
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public, pg_temp
      AS $$
      DECLARE
        v_clean_query text;
        v_existing_id uuid;
        v_existing_mobile text;
      BEGIN
        v_clean_query := trim(COALESCE(p_aadhaar_hash, ''));
        IF v_clean_query = '' THEN
          RETURN jsonb_build_object('is_duplicate', false);
        END IF;

        SELECT id, mobile INTO v_existing_id, v_existing_mobile
        FROM public.rms_candidate_profiles
        WHERE aadhaar_hash = v_clean_query
          AND (p_user_id IS NULL OR user_id::text != p_user_id)
          AND (p_mobile IS NULL OR replace(mobile, '+91', '') != replace(p_mobile, '+91', ''))
        LIMIT 1;

        IF FOUND THEN
          RETURN jsonb_build_object(
            'is_duplicate', true,
            'message', 'This Aadhaar number is already registered with another applicant profile. Please contact recruitment support if you believe this is an error.'
          );
        END IF;

        RETURN jsonb_build_object('is_duplicate', false);
      END;
      $$;

      REVOKE ALL ON FUNCTION public.rms_check_aadhaar_duplicate(text, text, text) FROM PUBLIC;
      GRANT EXECUTE ON FUNCTION public.rms_check_aadhaar_duplicate(text, text, text) TO authenticated, anon;
    `);

    // 4. Reload PostgREST schema cache
    console.log('Notifying PostgREST to reload schema cache...');
    await client.query("NOTIFY pgrst, 'reload schema';");

    await client.query('COMMIT;');
    console.log('✓ Migration committed successfully!');
  } catch (err) {
    await client.query('ROLLBACK;');
    console.error('Migration failed, rolled back:', err);
    process.exit(1);
  } finally {
    await client.end();
  }
}

deploy().catch(err => {
  console.error('Fatal execution error:', err);
  process.exit(1);
});
