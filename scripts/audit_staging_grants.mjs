import pg from 'pg';
import fs from 'fs';
import path from 'path';

const { Client } = pg;
const STAGING_PROJECT_REF = 'vlpschmvotaunsxcunnn';
const PRODUCTION_PROJECT_REF = 'dmtetjahbxedugszztla';

function loadDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  if (process.env.STAGING_DATABASE_URL) return process.env.STAGING_DATABASE_URL;

  const candidatePaths = [
    path.resolve(process.cwd(), 'project/.env.staging'),
    path.resolve(process.cwd(), '.env.staging'),
  ];
  for (const p of candidatePaths) {
    if (fs.existsSync(p)) {
      try {
        const content = fs.readFileSync(p, 'utf8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (trimmed.startsWith('DATABASE_URL=') || trimmed.startsWith('STAGING_DATABASE_URL=')) {
            return trimmed.split('=')[1].trim().replace(/^["']|["']$/g, '');
          }
        }
      } catch {}
    }
  }
  return null;
}

const dbUrl = loadDatabaseUrl();
if (!dbUrl || dbUrl.includes(PRODUCTION_PROJECT_REF) || !dbUrl.includes(STAGING_PROJECT_REF)) {
  console.error('SAFETY BLOCK: Must target Staging only.');
  process.exit(1);
}

async function auditStaging() {
  const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
  await client.connect();

  console.log('================================================================================');
  console.log('STAGING DATABASE GRANT & RLS AUDIT');
  console.log(`Target: vlpschmvotaunsxcunnn (Staging)`);
  console.log('================================================================================\n');

  // 1. All public tables
  const { rows: tableRows } = await client.query(`
    SELECT table_name 
    FROM information_schema.tables 
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
    ORDER BY table_name;
  `);
  const publicTables = tableRows.map(r => r.table_name);
  console.log(`Found ${publicTables.length} public tables in Staging:`);
  console.log(publicTables.join(', '));

  // 2. Existing table grants for anon, authenticated, service_role
  const { rows: grantRows } = await client.query(`
    SELECT table_name, grantee, privilege_type
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'service_role')
    ORDER BY table_name, grantee, privilege_type;
  `);

  const tableGrants = {};
  for (const t of publicTables) {
    tableGrants[t] = { anon: [], authenticated: [], service_role: [] };
  }
  for (const g of grantRows) {
    if (!tableGrants[g.table_name]) tableGrants[g.table_name] = { anon: [], authenticated: [], service_role: [] };
    if (tableGrants[g.table_name][g.grantee]) {
      tableGrants[g.table_name][g.grantee].push(g.privilege_type);
    }
  }

  // 3. Existing RLS policies
  const { rows: policyRows } = await client.query(`
    SELECT tablename, policyname, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'public'
    ORDER BY tablename, policyname;
  `);

  const tablePolicies = {};
  for (const p of policyRows) {
    if (!tablePolicies[p.tablename]) tablePolicies[p.tablename] = [];
    tablePolicies[p.tablename].push(p);
  }

  // 4. Storage policies
  const { rows: storagePolicyRows } = await client.query(`
    SELECT tablename, policyname, roles, cmd, qual, with_check
    FROM pg_policies
    WHERE schemaname = 'storage'
    ORDER BY tablename, policyname;
  `);

  // 5. Routine (RPC) grants
  const { rows: routineGrants } = await client.query(`
    SELECT routine_name, grantee, privilege_type
    FROM information_schema.routine_privileges
    WHERE specific_schema = 'public' AND grantee IN ('anon', 'authenticated', 'service_role')
    ORDER BY routine_name, grantee;
  `);

  // 6. Sequence grants
  const { rows: seqRows } = await client.query(`
    SELECT sequence_name 
    FROM information_schema.sequences 
    WHERE sequence_schema = 'public'
    ORDER BY sequence_name;
  `);
  console.log('\n================================================================================');
  console.log('PUBLIC SEQUENCES');
  console.log('================================================================================');
  console.log(seqRows.map(s => s.sequence_name).join(', '));

  const rpcGrants = {};
  for (const r of routineGrants) {
    if (!rpcGrants[r.routine_name]) rpcGrants[r.routine_name] = [];
    rpcGrants[r.routine_name].push(`${r.grantee}:${r.privilege_type}`);
  }

  console.log('\n================================================================================');
  console.log('TABLE-LEVEL PRIVILEGE MATRIX ON STAGING');
  console.log('================================================================================');
  for (const t of publicTables) {
    const g = tableGrants[t];
    const pols = tablePolicies[t] || [];
    console.log(`\nTable: [${t}] (RLS Policies count: ${pols.length})`);
    console.log(`  anon          : [${g.anon.join(', ') || 'NONE'}]`);
    console.log(`  authenticated : [${g.authenticated.join(', ') || 'NONE'}]`);
    console.log(`  service_role  : [${g.service_role.join(', ') || 'NONE'}]`);
    if (pols.length > 0) {
      console.log(`  RLS Policies:`);
      for (const p of pols) {
        console.log(`    - "${p.policyname}" (${p.cmd}) roles: ${p.roles}`);
      }
    }
  }

  console.log('\n================================================================================');
  console.log('STORAGE RLS POLICIES');
  console.log('================================================================================');
  for (const sp of storagePolicyRows) {
    console.log(`Table: [${sp.tablename}] Policy: "${sp.policyname}" (${sp.cmd}) roles: ${sp.roles}`);
    console.log(`  qual: ${sp.qual}`);
    console.log(`  with_check: ${sp.with_check}`);
  }

  console.log('\n================================================================================');
  console.log('RPC GRANTS (ROUTINES IN PUBLIC)');
  console.log('================================================================================');
  for (const [rName, gList] of Object.entries(rpcGrants)) {
    console.log(`RPC [${rName}]: ${gList.join(', ')}`);
  }

  await client.end();
}

auditStaging().catch(console.error);
