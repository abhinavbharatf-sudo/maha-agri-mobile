import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import * as fs from 'fs';

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const url = process.env.SUPABASE_STAGING_URL || 'https://vlpschmvotaunsxcunnn.supabase.co';
const key = process.env.SUPABASE_STAGING_SERVICE_KEY || process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_N21oPnDeuZJwdZGeWAtHag_rcMWdUkP';

if (!url.includes(STAGING_REF)) {
  console.error('ABORT: Not targeting staging!'); process.exit(1);
}

const supabase = createClient(url, key);

// Get all rms_interview* table columns
const tables = [
  'rms_interview_slots', 'rms_interview_bookings', 'rms_interviewers',
  'rms_interviewer_schedules', 'rms_interviewer_overrides', 'rms_interviewer_audit_log',
  'rms_interview_evaluations', 'rms_reschedule_requests', 'rms_recruitment_steps'
];

const results = {
  tables: {},
  checkTables: {},
  rpcs: {},
  columnsInfo: {},
  allExistingRmsTables: []
};

console.log('Testing Supabase Client connection...');
for (const t of tables) {
  try {
    const { data, error } = await supabase.from(t).select('*').limit(2);
    results.tables[t] = { exists: !error || !error.message.includes('does not exist'), sample: data, error: error?.message };
  } catch (e) {
    results.tables[t] = { exists: false, error: e.message };
  }
}

// Also check for sessions/interruptions/noshows tables
const checkTables = ['rms_interview_sessions', 'rms_technical_interruptions', 'rms_no_show_requests', 'rms_evaluation_templates', 'rms_evaluation_criteria', 'rms_interview_rounds'];
for (const t of checkTables) {
  try {
    const { data, error } = await supabase.from(t).select('*').limit(1);
    results.checkTables[t] = { exists: !error || !error.message.includes('does not exist'), sample: data, error: error?.message };
  } catch (e) {
    results.checkTables[t] = { exists: false, error: e.message };
  }
}

// Test RPC
try {
  const { data: rpcData, error: rpcErr } = await supabase.rpc('rms_allocate_balanced_interviewer', { p_date: '2026-11-15', p_time: '10:00' });
  results.rpcs['rms_allocate_balanced_interviewer'] = { data: rpcData, error: rpcErr?.message };
} catch (e) {
  results.rpcs['rms_allocate_balanced_interviewer'] = { error: e.message };
}

// Test other known RPCs
const testRpcList = [
  'rms_book_interview_slot',
  'rms_submit_reschedule_request',
  'rms_review_reschedule_request',
  'rms_record_no_show',
  'rms_approve_no_show_reattempt',
  'rms_submit_interview_evaluation',
  'rms_record_final_selection',
  'rms_get_available_interview_slots',
  'rms_start_interview_session',
  'rms_end_interview_session'
];

for (const rpcName of testRpcList) {
  try {
    const { data, error } = await supabase.rpc(rpcName, {});
    results.rpcs[rpcName] = { exists: !error || !error.message.includes('Could not find the function'), message: error?.message };
  } catch (e) {
    results.rpcs[rpcName] = { exists: false, error: e.message };
  }
}

// Try Postgres Direct Connection to get full column schema and all RPCs
const dbUrl = process.env.DATABASE_URL || 'postgresql://postgres.vlpschmvotaunsxcunnn:maha159agri@aws-0-ap-south-1.pooler.supabase.com:6543/postgres';
if (dbUrl && dbUrl.includes('vlpschmvotaunsxcunnn')) {
  console.log('Connecting to PostgreSQL direct connection for full information_schema introspection...');
  const pool = new pg.Pool({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  try {
    const client = await pool.connect();
    
    // Get all tables in public schema
    const tablesRes = await client.query(`
      SELECT table_name 
      FROM information_schema.tables 
      WHERE table_schema = 'public' AND table_name LIKE 'rms_%'
      ORDER BY table_name;
    `);
    results.allExistingRmsTables = tablesRes.rows.map(r => r.table_name);

    // Get columns for all interview tables
    const colRes = await client.query(`
      SELECT table_name, column_name, data_type, is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public' 
        AND (table_name LIKE 'rms_interview%' OR table_name LIKE 'rms_%reschedule%' OR table_name LIKE 'rms_%no_show%' OR table_name LIKE 'rms_%evaluation%' OR table_name = 'rms_recruitment_steps')
      ORDER BY table_name, ordinal_position;
    `);
    
    for (const row of colRes.rows) {
      if (!results.columnsInfo[row.table_name]) {
        results.columnsInfo[row.table_name] = [];
      }
      results.columnsInfo[row.table_name].push({
        column: row.column_name,
        type: row.data_type,
        nullable: row.is_nullable,
        default: row.column_default
      });
    }

    // Get all functions in public schema starting with rms_
    const funcRes = await client.query(`
      SELECT routine_name, routine_type
      FROM information_schema.routines
      WHERE routine_schema = 'public' AND routine_name LIKE 'rms_%'
      ORDER BY routine_name;
    `);
    results.allRmsFunctions = funcRes.rows.map(r => r.routine_name);

    client.release();
    await pool.end();
  } catch (pgErr) {
    console.warn('Direct PG connection note:', pgErr.message);
    results.pgError = pgErr.message;
  }
}

fs.writeFileSync('e:/project-bolt-sb1-qsboyjjv/project/scripts/schema_inspection_result.json', JSON.stringify(results, null, 2));
console.log('Schema inspection complete. See schema_inspection_result.json');
