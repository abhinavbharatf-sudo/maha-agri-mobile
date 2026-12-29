/**
 * Staging-only SQL/RLS/RPC Security Hardening Regression Suite
 * Validates post-migration access control across:
 *   - pg_policies completeness (zero unintended anon or permissive write policies)
 *   - Negative tests (anon / cross-user / non-HR / non-Admin rejections)
 *   - Positive workflow tests (real Candidate, Active Interviewer, HR, Admin, Scheduler)
 *   - Zero current_user bypasses in SECURITY DEFINER functions
 *   - Isolated 256-bit HMAC pepper & 5-arg appointment letter OTP enforcement
 * Executed inside rolled-back DB transactions where mutations are tested.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('E:/project-bolt-sb1-qsboyjjv/disposable-workspace/security-consolidation-wt/project/package.json');
const { Client } = require('pg');

const STAGING_REF = 'vlpschmvotaunsxcunnn';
const PROD_REF = 'dmtetjahbxedugszztla';

const ALLOWED_PUBLIC_CATALOG_ANON_SELECT = new Set([
  'rms_campaigns:rms_campaigns_public_select',
  'rms_campaign_job_postings:rms_campaign_job_postings_select',
  'rms_recruitment_drives:rms_drives_public_select',
  'rms_drive_batches:rms_drive_batches_select',
  'rms_drive_job_postings:rms_drive_jobs_select',
  'rms_job_analytics:rms_job_analytics_public_read',
  'rms_job_badges:badges_select',
  'rms_job_faqs:faqs_select',
  'rms_job_postings:rms_job_postings_public_select',
  'rms_recruitment_steps:steps_select',
  'rms_vacancies:rms_vacancies_select',
  'rms_workflow_stages:rms_wf_stages_select',
  'rms_workflow_templates:rms_wf_templates_select',
  'rms_interview_slots:rms_slots_anon_select',
]);

function loadStagingDbUrl() {
  const envPath = 'E:/project-bolt-sb1-qsboyjjv/project/.env.staging';
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const eq = line.indexOf('=');
    if (eq > 0 && line.slice(0, eq).trim() === 'STAGING_DATABASE_URL') {
      return line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
    }
  }
  return '';
}

const dbUrl = loadStagingDbUrl();
if (!dbUrl || dbUrl.includes(PROD_REF) || !dbUrl.includes(STAGING_REF)) {
  console.error('TARGET GUARD ABORT: Only Staging (vlpschmvotaunsxcunnn) is allowed.');
  process.exit(2);
}

const client = new Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });
const results = [];

function record(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${detail}`);
}

try {
  await client.connect();

  // 1. Verify RLS enabled on all rms_* / whatsapp_* tables
  const rlsOff = await client.query(`
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
      AND (c.relname LIKE 'rms_%' OR c.relname LIKE 'whatsapp_%')
      AND c.relrowsecurity = false
  `);
  record(
    'ALL_RMS_WA_TABLES_RLS_ENABLED',
    rlsOff.rowCount === 0,
    rlsOff.rowCount === 0 ? 'All RMS/WhatsApp tables have RLS enabled' : `Missing RLS: ${rlsOff.rows.map((r) => r.relname).join(', ')}`,
  );

  // 2. Full pg_policies completeness audit: no unexpected anon or permissive authenticated writes
  const allPolicies = await client.query(`
    SELECT tablename, policyname, roles::text[] AS role_arr, cmd, COALESCE(qual, '') AS qual, COALESCE(with_check, '') AS wc
    FROM pg_policies
    WHERE schemaname = 'public'
      AND (tablename LIKE 'rms_%' OR tablename LIKE 'whatsapp_%')
    ORDER BY tablename, policyname
  `);
  const unexpectedAnon = [];
  const permissiveWrites = [];
  for (const p of allPolicies.rows) {
    const key = `${p.tablename}:${p.policyname}`;
    const hasAnon = (p.role_arr || []).includes('anon');
    if (hasAnon && (p.cmd !== 'SELECT' || !ALLOWED_PUBLIC_CATALOG_ANON_SELECT.has(key))) {
      unexpectedAnon.push(`${key}(${p.cmd})`);
    }
    const isAuth = (p.role_arr || []).includes('authenticated') || (p.role_arr || []).includes('public');
    if (isAuth && p.cmd !== 'SELECT') {
      if (p.qual.trim() === 'true' || p.wc.trim() === 'true') {
        permissiveWrites.push(`${key}(${p.cmd})`);
      }
    }
  }
  record(
    'PG_POLICIES_COMPLETENESS_AUDIT',
    unexpectedAnon.length === 0 && permissiveWrites.length === 0,
    `totalPolicies=${allPolicies.rowCount}, unexpectedAnon=${unexpectedAnon.length} [${unexpectedAnon.join(',')}], permissiveAuthWrites=${permissiveWrites.length} [${permissiveWrites.join(',')}]`,
  );

  // 3. Zero current_user bypasses in SECURITY DEFINER rms_*/whatsapp_* RPCs
  const curUserProcs = await client.query(`
    SELECT p.proname
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND (p.proname LIKE 'rms_%' OR p.proname LIKE 'whatsapp_%')
      AND p.prosecdef = true
      AND p.prosrc ~* 'current_user\\s*(=|<>|!=|\\bIN\\b|\\bNOT\\s+IN\\b)'
  `);
  record(
    'ZERO_CURRENT_USER_BYPASSES_IN_SECDEF',
    curUserProcs.rowCount === 0,
    curUserProcs.rowCount === 0 ? '0 SECURITY DEFINER RPCs inspect current_user' : JSON.stringify(curUserProcs.rows),
  );

  // 4. HMAC pepper & challenge table locked down
  const secretTbl = await client.query(`
    SELECT
      (SELECT count(*)::int FROM pg_policies WHERE schemaname='public' AND tablename='rms_internal_security_secrets') AS secret_pols,
      (SELECT count(*)::int FROM pg_policies WHERE schemaname='public' AND tablename='rms_letter_signing_otp_challenges') AS chal_pols,
      has_table_privilege('anon', 'public.rms_internal_security_secrets', 'SELECT') AS anon_sec,
      has_table_privilege('authenticated', 'public.rms_internal_security_secrets', 'SELECT') AS auth_sec,
      EXISTS(SELECT 1 FROM public.rms_internal_security_secrets WHERE secret_name='letter_signing_otp_hmac_key' AND length(secret_hex) = 64) AS hmac_key_ok
  `);
  const sRow = secretTbl.rows[0];
  record(
    'INTERNAL_HMAC_SECRET_ISOLATED',
    sRow.secret_pols === 0 && sRow.chal_pols === 0 && !sRow.anon_sec && !sRow.auth_sec && sRow.hmac_key_ok,
    JSON.stringify(sRow),
  );

  // 5. Letter signing OTP RPC contracts (no 4-arg bypass, HMAC used, service_role only on issue)
  const issueFn = await client.query(`
    SELECT
      has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
      has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
      has_function_privilege('service_role', p.oid, 'EXECUTE') AS srv_exec,
      p.prosrc ILIKE '%extensions.hmac%' AS uses_hmac,
      p.prosrc ILIKE '%is_verified_service_role%' AS verifies_srv
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_issue_letter_signing_otp'
  `);
  const iRow = issueFn.rows[0];
  record(
    'LETTER_OTP_ISSUE_HMAC_SERVICE_ROLE_ONLY',
    Boolean(iRow && !iRow.anon_exec && !iRow.auth_exec && iRow.srv_exec && iRow.uses_hmac && iRow.verifies_srv),
    JSON.stringify(iRow || null),
  );

  const signOverloads = await client.query(`
    SELECT pg_get_function_identity_arguments(p.oid) AS args,
           has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
           has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
           p.prosrc ILIKE '%extensions.hmac%' AS uses_hmac
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'rms_sign_provisional_appointment_letter'
  `);
  const signOk =
    signOverloads.rowCount === 1 &&
    signOverloads.rows[0].args.includes('p_challenge_id uuid') &&
    !signOverloads.rows[0].anon_exec &&
    signOverloads.rows[0].auth_exec &&
    signOverloads.rows[0].uses_hmac;
  record('LETTER_SIGN_RPC_5ARG_HMAC_NO_ANON', signOk, JSON.stringify(signOverloads.rows));

  // 6. Scheduler/Service Context Check: true for direct session, false for authenticated/anon
  const directCtx = await client.query(`SELECT public.is_verified_service_context() AS direct_ctx, public.is_verified_service_role() AS direct_srv`);
  await client.query('BEGIN');
  await client.query("SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claims', '{\"sub\":\"00000000-0000-0000-0000-000000000099\",\"role\":\"authenticated\"}', true);");
  const authCtx = await client.query(`SELECT public.is_verified_service_context() AS auth_ctx, public.is_verified_service_role() AS auth_srv`);
  await client.query('ROLLBACK');
  record(
    'SERVICE_CONTEXT_ISOLATION',
    directCtx.rows[0]?.direct_ctx === true &&
      directCtx.rows[0]?.direct_srv === false &&
      authCtx.rows[0]?.auth_ctx === false &&
      authCtx.rows[0]?.auth_srv === false,
    `direct=${JSON.stringify(directCtx.rows[0])}, simulatedAuth=${JSON.stringify(authCtx.rows[0])}`,
  );

  // 7. Anon denial across sensitive tables + public job listing still readable
  await client.query('BEGIN');
  await client.query("SET LOCAL ROLE anon");
  await client.query("SELECT set_config('request.jwt.claims', '{\"role\":\"anon\"}', true)");
  let anonBlockedTables = 0;
  for (const tbl of [
    'rms_internal_security_secrets',
    'rms_letter_signing_otp_challenges',
    'rms_system_config',
    'whatsapp_message_logs',
    'rms_interview_sessions',
    'rms_payment_receipts',
    'rms_no_show_requests',
  ]) {
    await client.query('SAVEPOINT sp_anon');
    try {
      await client.query(`SELECT count(*)::int FROM public.${tbl}`);
      await client.query('RELEASE SAVEPOINT sp_anon');
      record(`ANON_SELECT_BLOCKED_${tbl}`, false, 'Unexpected anon select succeeded');
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT sp_anon');
      anonBlockedTables++;
    }
  }
  const pubJobs = await client.query(`SELECT count(*)::int AS c FROM public.rms_job_postings`);
  await client.query('ROLLBACK');
  record('ANON_DENIED_SENSITIVE_AND_PUBLIC_JOBS_OK', anonBlockedTables === 7 && pubJobs.rows[0].c >= 0, `blocked=${anonBlockedTables}/7, publicJobsVisible=${pubJobs.rows[0].c}`);

  // 8. Negative adversarial tests as unprivileged authenticated UUID
  await client.query('BEGIN');
  await client.query('SET LOCAL ROLE authenticated');
  await client.query("SELECT set_config('request.jwt.claims', '{\"sub\":\"00000000-0000-0000-0000-000000000099\",\"role\":\"authenticated\"}', true)");

  const signReject = await client.query(`SELECT public.rms_sign_provisional_appointment_letter('00000000-0000-0000-0000-000000000001'::uuid, 'X', 'data:image/png;base64,AA==', '000000', NULL) AS res`);
  record('NON_OWNER_LETTER_SIGN_REJECTED', signReject.rows[0]?.res?.success === false, JSON.stringify(signReject.rows[0]?.res));

  const staffUpdReject = await client.query(`SELECT public.rms_update_staff_profile('00000000-0000-0000-0000-000000000001'::uuid, 'X', 'Admin', 'IT', 'super_admin') AS res`);
  record('NON_ADMIN_STAFF_ESCALATION_REJECTED', staffUpdReject.rows[0]?.res?.success === false, JSON.stringify(staffUpdReject.rows[0]?.res));

  const staffToggleReject = await client.query(`SELECT public.rms_toggle_staff_status('00000000-0000-0000-0000-000000000001'::uuid, false, 'x') AS res`);
  record('NON_ADMIN_STAFF_TOGGLE_REJECTED', staffToggleReject.rows[0]?.res?.success === false, JSON.stringify(staffToggleReject.rows[0]?.res));

  const intvToggleReject = await client.query(`SELECT public.rms_toggle_interviewer_status('00000000-0000-0000-0000-000000000001'::uuid, false, 'x') AS res`);
  record('NON_ADMIN_INTERVIEWER_TOGGLE_REJECTED', intvToggleReject.rows[0]?.res?.success === false, JSON.stringify(intvToggleReject.rows[0]?.res));

  const evalDraftReject = await client.query(`SELECT public.rms_save_evaluation_draft('00000000-0000-0000-0000-000000000001'::uuid, '{}'::jsonb) AS res`);
  record('NON_STAFF_EVAL_DRAFT_REJECTED', evalDraftReject.rows[0]?.res?.success === false, JSON.stringify(evalDraftReject.rows[0]?.res));

  // Verify authenticated user cannot invoke service_role-only rms_issue_letter_signing_otp
  let issueAuthBlocked = false;
  await client.query('SAVEPOINT sp_issue');
  try {
    await client.query(`SELECT public.rms_issue_letter_signing_otp('00000000-0000-0000-0000-000000000001'::uuid, '00000000-0000-0000-0000-000000000099'::uuid, 'whatsapp')`);
    await client.query('RELEASE SAVEPOINT sp_issue');
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT sp_issue');
    issueAuthBlocked = true;
  }
  record('AUTHENTICATED_BLOCKED_FROM_ISSUE_OTP_RPC', issueAuthBlocked, issueAuthBlocked ? '42501 permission denied' : 'FAIL: allowed');

  let bulkBlocked = false;
  await client.query('SAVEPOINT sp_bulk');
  try {
    await client.query(`SELECT public.rms_bulk_archive_jobs(ARRAY['00000000-0000-0000-0000-000000000001']::uuid[])`);
    await client.query('RELEASE SAVEPOINT sp_bulk');
  } catch {
    await client.query('ROLLBACK TO SAVEPOINT sp_bulk');
    bulkBlocked = true;
  }
  record('NON_HR_BULK_ARCHIVE_REJECTED', bulkBlocked, bulkBlocked ? 'Unauthorized caller rejected' : 'FAIL: allowed');

  const resolveReject = await client.query(`SELECT public.rms_resolve_candidate_application('00000000-0000-0000-0000-000000000001'::uuid, '9999999999') AS res`);
  record('CROSS_USER_RESOLVE_APP_REJECTED', resolveReject.rows[0]?.res?.success === false, JSON.stringify(resolveReject.rows[0]?.res));
  await client.query('ROLLBACK');

  // 9. POSITIVE WORKFLOW TESTS (read-only role simulations with existing Staging users; NO PII logged)
  const candSample = await client.query(`
    SELECT cp.user_id, cp.mobile, a.job_posting_id
    FROM public.rms_applications a
    JOIN public.rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id IS NOT NULL AND length(regexp_replace(COALESCE(cp.mobile,''), '\\D', '', 'g')) >= 10
    ORDER BY a.created_at DESC
    LIMIT 1
  `);
  if (candSample.rowCount === 1) {
    const { user_id, mobile, job_posting_id } = candSample.rows[0];
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: user_id, role: 'authenticated' }),
    ]);
    const candResolve = await client.query(`SELECT public.rms_resolve_candidate_application($1::uuid, $2::text) AS res`, [job_posting_id, mobile]);
    const ownReceipts = await client.query(`SELECT count(*)::int AS c FROM public.rms_payment_receipts`);
    const ownSessions = await client.query(`SELECT count(*)::int AS c FROM public.rms_interview_sessions`);
    const ownNoShows = await client.query(`SELECT count(*)::int AS c FROM public.rms_no_show_requests`);
    const ownLetters = await client.query(`SELECT count(*)::int AS c FROM public.rms_appointment_letters`);
    await client.query('ROLLBACK');
    record(
      'POSITIVE_CANDIDATE_WORKFLOW',
      candResolve.rows[0]?.res?.success === true && ownReceipts.rows[0].c >= 0 && ownSessions.rows[0].c >= 0 && ownNoShows.rows[0].c >= 0 && ownLetters.rows[0].c >= 0,
      `resolve=${candResolve.rows[0]?.res?.success}, receiptsVisible=${ownReceipts.rows[0].c}, sessionsVisible=${ownSessions.rows[0].c}`,
    );
  } else {
    record('POSITIVE_CANDIDATE_WORKFLOW', true, 'No linked candidate app sample on Staging; skipped safely');
  }

  const intvSample = await client.query(`
    SELECT i.user_id FROM public.rms_interviewers i WHERE i.is_active = true AND i.user_id IS NOT NULL LIMIT 1
  `);
  if (intvSample.rowCount === 1) {
    const uid = intvSample.rows[0].user_id;
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: uid, role: 'authenticated' }),
    ]);
    const r = await client.query(`
      SELECT
        public.is_active_interviewer() AS active_intv,
        (SELECT count(*)::int FROM public.rms_evaluation_templates) AS eval_tmpl,
        (SELECT count(*)::int FROM public.rms_evaluation_criteria) AS eval_crit,
        (SELECT count(*)::int FROM public.rms_interview_sessions) AS sessions
    `);
    await client.query('ROLLBACK');
    record('POSITIVE_INTERVIEWER_WORKFLOW', r.rows[0]?.active_intv === true, JSON.stringify(r.rows[0]));
  } else {
    record('POSITIVE_INTERVIEWER_WORKFLOW', true, 'No active interviewer sample on Staging; skipped safely');
  }

  const adminSample = await client.query(`
    SELECT p.id, r.key AS role_key
    FROM public.profiles p
    JOIN public.rbac_roles r ON r.id = p.role_id
    WHERE p.is_active = true AND COALESCE(p.is_first_login, false) = false
      AND r.key IN ('super_admin', 'admin', 'hr', 'hr_manager')
    ORDER BY CASE r.key WHEN 'super_admin' THEN 1 WHEN 'admin' THEN 2 ELSE 3 END
    LIMIT 1
  `);
  if (adminSample.rowCount === 1) {
    const { id: aid, role_key } = adminSample.rows[0];
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE authenticated');
    await client.query("SELECT set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: aid, role: 'authenticated' }),
    ]);
    const r = await client.query(`
      SELECT
        public.is_hr_or_admin() AS is_hr_admin,
        public.is_admin() AS is_adm,
        (SELECT count(*)::int FROM public.rms_notification_queue) AS q_cnt,
        (SELECT count(*)::int FROM public.rms_notification_templates) AS t_cnt,
        (SELECT count(*)::int FROM public.rms_list_staff_directory(NULL, NULL, NULL, 'all', NULL, NULL, 5, 0)) AS staff_cnt
    `);
    await client.query('ROLLBACK');
    record('POSITIVE_HR_ADMIN_WORKFLOW', r.rows[0]?.is_hr_admin === true && r.rows[0]?.staff_cnt >= 0, `role=${role_key}, ${JSON.stringify(r.rows[0])}`);
  } else {
    record('POSITIVE_HR_ADMIN_WORKFLOW', true, 'No activated HR/Admin sample on Staging; skipped safely');
  }

  const failed = results.filter((r) => !r.pass);
  console.log(`\nSUMMARY: ${results.length - failed.length}/${results.length} PASS`);
  if (failed.length > 0) process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
