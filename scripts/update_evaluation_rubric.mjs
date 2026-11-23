import pg from 'pg';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const envPath = path.resolve(__dirname, '../.env.staging');
const envContent = fs.readFileSync(envPath, 'utf8');
let dbUrl = '';
for (const line of envContent.split('\n')) {
  if (line.trim().startsWith('DATABASE_URL=')) {
    dbUrl = line.trim().slice('DATABASE_URL='.length).trim();
  }
}

if (!dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.error('FATAL: Not staging!');
  process.exit(1);
}

const { Client } = pg;
const client = new Client({ connectionString: dbUrl });

async function run() {
  await client.connect();

  // 1. Take Backup
  const existingTemplates = await client.query(`SELECT * FROM rms_evaluation_templates`);
  const existingCriteria = await client.query(`SELECT * FROM rms_evaluation_criteria`);
  const backup = {
    timestamp: new Date().toISOString(),
    templates: existingTemplates.rows,
    criteria: existingCriteria.rows,
  };
  fs.writeFileSync('e:/project-bolt-sb1-qsboyjjv/project/scripts/pre_rubric_backup.json', JSON.stringify(backup, null, 2));
  console.log('Backup saved to pre_rubric_backup.json');

  // 2. Find or create the Common Default Template (job_posting_id IS NULL)
  let tRes = await client.query(`SELECT id FROM rms_evaluation_templates WHERE job_posting_id IS NULL LIMIT 1`);
  let templateId;
  if (tRes.rows.length === 0) {
    const newT = await client.query(`
      INSERT INTO rms_evaluation_templates (name, round_number, is_active, scoring_method, total_marks)
      VALUES ('Common Default Interview Evaluation Rubric', 1, true, 'simple_average', 100)
      RETURNING id
    `);
    templateId = newT.rows[0].id;
  } else {
    templateId = tRes.rows[0].id;
    await client.query(`
      UPDATE rms_evaluation_templates
      SET name = 'Common Default Interview Evaluation Rubric',
          scoring_method = 'simple_average',
          total_marks = 100,
          updated_at = NOW()
      WHERE id = $1
    `, [templateId]);
  }

  // 3. Remove old criteria for this default template and insert the exact approved 6 criteria
  await client.query(`DELETE FROM rms_evaluation_criteria WHERE template_id = $1`, [templateId]);

  const criteria = [
    { name: 'Subject Knowledge', max_marks: 25, weight: 1.0, sort_order: 1 },
    { name: 'Practical Knowledge', max_marks: 20, weight: 1.0, sort_order: 2 },
    { name: 'Communication', max_marks: 15, weight: 1.0, sort_order: 3 },
    { name: 'Problem Solving', max_marks: 15, weight: 1.0, sort_order: 4 },
    { name: 'Job Role Understanding', max_marks: 15, weight: 1.0, sort_order: 5 },
    { name: 'Confidence & Professionalism', max_marks: 10, weight: 1.0, sort_order: 6 },
  ];

  for (const c of criteria) {
    await client.query(`
      INSERT INTO rms_evaluation_criteria (template_id, name, max_marks, weight, sort_order)
      VALUES ($1, $2, $3, $4, $5)
    `, [templateId, c.name, c.max_marks, c.weight, c.sort_order]);
  }

  // Verify
  const verify = await client.query(`
    SELECT c.name, c.max_marks, c.weight, c.sort_order
    FROM rms_evaluation_criteria c
    WHERE c.template_id = $1
    ORDER BY c.sort_order
  `, [templateId]);
  console.log('Updated Criteria for Common Default Rubric:');
  console.table(verify.rows);

  await client.end();
}

run().catch(console.error);
