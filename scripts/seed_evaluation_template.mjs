import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const PROD_REF = 'dmtetjahbxedugszztla';

// 1. Read and verify staging configuration
const envPath = path.resolve(__dirname, '../.env.staging');
if (!fs.existsSync(envPath)) {
  console.error(`FATAL: .env.staging not found at ${envPath}`);
  process.exit(1);
}

const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().split('=')[1].trim();
  }
}

if (!dbUrl) {
  console.error('FATAL: DATABASE_URL not found in .env.staging');
  process.exit(1);
}

// Strict Safety Guard: verify staging project ref
if (!dbUrl.includes(STAGING_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL does not match staging ref: ${STAGING_REF}`);
  process.exit(1);
}

if (dbUrl.includes(PROD_REF)) {
  console.error(`FATAL SAFETY GUARD: Target database URL contains production ref: ${PROD_REF}! ABORTING.`);
  process.exit(1);
}

console.log(`[SEED] Strict target verified: STAGING (${STAGING_REF})`);

const { Client } = pg;
const client = new Client({
  connectionString: dbUrl,
  ssl: { rejectUnauthorized: false }
});

async function seedEvaluationTemplate() {
  await client.connect();
  console.log('[SEED] Connected to PostgreSQL staging database.');

  try {
    await client.query('BEGIN;');

    // Check if any template already exists
    const checkRes = await client.query(`
      SELECT id, name FROM public.rms_evaluation_templates
      WHERE name = 'General Staff Interview Evaluation Rubric' OR is_active = true
      LIMIT 1;
    `);

    let templateId;

    if (checkRes.rows.length > 0) {
      templateId = checkRes.rows[0].id;
      console.log(`[SEED] Active template already exists: "${checkRes.rows[0].name}" (${templateId}). Skipping template creation.`);
    } else {
      const templateInsert = await client.query(`
        INSERT INTO public.rms_evaluation_templates (
          name,
          round_number,
          is_active,
          scoring_method,
          total_marks
        ) VALUES (
          'General Staff Interview Evaluation Rubric',
          1,
          true,
          'weighted_rubric',
          100
        )
        RETURNING id;
      `);
      templateId = templateInsert.rows[0].id;
      console.log(`[SEED] Created default evaluation template: ${templateId}`);

      const criteria = [
        { name: 'Communication Skills & Articulation', max_marks: 20, weight: 1.0, sort_order: 1 },
        { name: 'Subject Matter & Technical Knowledge', max_marks: 25, weight: 1.0, sort_order: 2 },
        { name: 'Relevant Agricultural / Professional Experience', max_marks: 15, weight: 1.0, sort_order: 3 },
        { name: 'Practical & Analytical Problem Solving', max_marks: 25, weight: 1.0, sort_order: 4 },
        { name: 'Personality, Ethics & Professional Attitude', max_marks: 15, weight: 1.0, sort_order: 5 }
      ];

      for (const c of criteria) {
        await client.query(`
          INSERT INTO public.rms_evaluation_criteria (
            template_id,
            name,
            max_marks,
            weight,
            sort_order
          ) VALUES ($1, $2, $3, $4, $5);
        `, [templateId, c.name, c.max_marks, c.weight, c.sort_order]);
      }
      console.log(`[SEED] Seeded ${criteria.length} criteria for template ${templateId}`);
    }

    // Check if default interview round exists
    const roundCheck = await client.query(`
      SELECT id FROM public.rms_interview_rounds
      WHERE round_number = 1 AND is_active = true
      LIMIT 1;
    `);

    if (roundCheck.rows.length === 0) {
      const roundInsert = await client.query(`
        INSERT INTO public.rms_interview_rounds (
          round_number,
          round_name,
          evaluation_template_id,
          pass_minimum_marks,
          is_active
        ) VALUES (
          1,
          'Round 1: Technical & Competency Interview',
          $1,
          50,
          true
        )
        RETURNING id;
      `, [templateId]);
      console.log(`[SEED] Created default interview round: ${roundInsert.rows[0].id}`);
    } else {
      console.log(`[SEED] Default interview round already exists (${roundCheck.rows[0].id}).`);
    }

    await client.query('COMMIT;');
    console.log('[SEED] Evaluation template seeding completed successfully!');
  } catch (err) {
    await client.query('ROLLBACK;');
    console.error('[SEED] Failed to seed evaluation template:', err);
    throw err;
  } finally {
    await client.end();
  }
}

seedEvaluationTemplate().catch(err => {
  console.error('[SEED] Execution error:', err);
  process.exit(1);
});
