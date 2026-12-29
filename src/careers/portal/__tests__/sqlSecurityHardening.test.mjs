import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');
const forwardSqlPath = path.join(
  ROOT,
  'supabase',
  'migrations',
  '20261216190000_rms_live_security_rls_and_letter_otp_hardening.sql',
);
const rollbackSqlPath = path.join(
  ROOT,
  'supabase',
  'rollbacks',
  '20261216190000_rms_live_security_rls_and_letter_otp_hardening.rollback.sql',
);
const whatsappEdgePath = path.join(ROOT, 'supabase', 'functions', 'whatsapp', 'index.ts');
const appointmentLettersPath = path.join(ROOT, 'src', 'careers', 'dashboard', 'AppointmentLetters.tsx');

const forwardSql = fs.readFileSync(forwardSqlPath, 'utf8');
const rollbackSql = fs.readFileSync(rollbackSqlPath, 'utf8');
const whatsappEdge = fs.readFileSync(whatsappEdgePath, 'utf8');
const appointmentLetters = fs.readFileSync(appointmentLettersPath, 'utf8');

test('1. Forward SQL removes all current_user authorization bypasses in SECURITY DEFINER functions', () => {
  // Strip SQL line comments before scanning executable SQL
  const nonCommentSql = forwardSql
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');

  assert.doesNotMatch(
    nonCommentSql,
    /\bcurrent_user\b/i,
    'Executable SQL in forward migration must never inspect current_user inside SECURITY DEFINER functions',
  );
  assert.match(nonCommentSql, /CREATE OR REPLACE FUNCTION public\.is_verified_service_role\(\)/);
  assert.match(nonCommentSql, /CREATE OR REPLACE FUNCTION public\.is_verified_service_context\(\)/);
  assert.match(nonCommentSql, /request\.jwt\.claims/);
  assert.match(nonCommentSql, /public\.rms_update_staff_profile\(/);
  assert.match(nonCommentSql, /public\.rms_toggle_staff_status\(/);
  assert.match(nonCommentSql, /public\.rms_toggle_interviewer_status\(/);
  assert.match(nonCommentSql, /public\.rms_mark_no_show\(/);
  assert.match(nonCommentSql, /public\.rms_review_no_show_request\(/);
});

test('2. Six-digit appointment OTP uses server-side 256-bit HMAC pepper + per-challenge salt', () => {
  assert.match(forwardSql, /CREATE TABLE IF NOT EXISTS public\.rms_internal_security_secrets/);
  assert.match(forwardSql, /REVOKE ALL ON TABLE public\.rms_internal_security_secrets FROM PUBLIC, anon, authenticated;/);
  assert.match(forwardSql, /letter_signing_otp_hmac_key/);
  assert.match(forwardSql, /extensions\.gen_random_bytes\(32\)/);
  assert.match(forwardSql, /otp_salt\s+text\s+NOT NULL/);
  assert.match(forwardSql, /extensions\.hmac\(/);
  assert.doesNotMatch(
    forwardSql,
    /sha256\(\(p_letter_id::text\s*\|\|\s*':'\s*\|\|\s*(p_caller_user_id|auth\.uid\(\))::text\s*\|\|\s*':'\s*\|\|\s*(v_otp_code|v_clean_otp)\)::bytea\)/,
    'Plain unsalted/unkeyed SHA-256 of 6-digit OTP must not be used',
  );
});

test('3. p_caller_user_id is derived from verified auth session on Edge and blocked from client RPC callers', () => {
  // Frontend does not supply user_id / p_caller_user_id when invoking issueLetterSigningOtp
  const sendOtpMatch = appointmentLetters.match(/action:\s*'issueLetterSigningOtp'[\s\S]{0,180}/);
  assert.ok(sendOtpMatch, 'AppointmentLetters.tsx must invoke issueLetterSigningOtp');
  assert.doesNotMatch(sendOtpMatch[0], /user_id|p_caller_user_id/);

  // Edge Function authenticates Bearer token via supabase.auth.getUser(token) using service_role key
  const startIdx = whatsappEdge.indexOf('if (payload.action === "issueLetterSigningOtp")');
  const endIdx = whatsappEdge.indexOf('// Never return plaintext OTP', startIdx);
  assert.ok(startIdx !== -1 && endIdx > startIdx, 'Edge Function must handle issueLetterSigningOtp');
  const edgeBlock = whatsappEdge.slice(startIdx, endIdx);
  assert.match(edgeBlock, /supabase\.auth\.getUser\(token\)/);
  assert.match(edgeBlock, /p_caller_user_id:\s*user\.id/);
  assert.doesNotMatch(edgeBlock, /payload\.caller_user_id|payload\.user_id|payload\.p_caller_user_id/);

  // Database RPC rejects anon & authenticated via GRANT and checks is_verified_service_role() + auth.users + cp.user_id
  assert.match(
    forwardSql,
    /REVOKE ALL ON FUNCTION public\.rms_issue_letter_signing_otp\(uuid, uuid, text\) FROM PUBLIC, anon, authenticated;\s*GRANT EXECUTE ON FUNCTION public\.rms_issue_letter_signing_otp\(uuid, uuid, text\) TO service_role;/,
  );
  assert.match(forwardSql, /IF NOT public\.is_verified_service_role\(\) THEN/);
  assert.match(forwardSql, /FROM auth\.users u\s+WHERE u\.id = p_caller_user_id/);
});

test('4. Rollback SQL preserves 5-arg HMAC OTP signing RPC and never restores 4-arg OTP bypass', () => {
  const nonCommentRollback = rollbackSql
    .split(/\r?\n/)
    .filter((l) => !l.trim().startsWith('--'))
    .join('\n');

  assert.doesNotMatch(nonCommentRollback, /DROP TABLE IF EXISTS public\.rms_letter_signing_otp_challenges/i);
  assert.doesNotMatch(nonCommentRollback, /DROP TABLE IF EXISTS public\.rms_internal_security_secrets/i);
  assert.doesNotMatch(nonCommentRollback, /DROP FUNCTION IF EXISTS public\.rms_issue_letter_signing_otp/i);
  assert.doesNotMatch(nonCommentRollback, /DROP FUNCTION IF EXISTS public\.rms_sign_provisional_appointment_letter/i);
  assert.doesNotMatch(nonCommentRollback, /CREATE(\s+OR\s+REPLACE)?\s+FUNCTION\s+public\.rms_sign_provisional_appointment_letter/i);
  assert.doesNotMatch(nonCommentRollback, /\bTO\s+anon\b/i);
  assert.doesNotMatch(nonCommentRollback, /\bcurrent_user\b/i);
  assert.match(rollbackSql, /SECURITY VIOLATION: 4-argument OTP-bypass signing RPC exists/);
  assert.match(rollbackSql, /SECURITY VIOLATION: 5-argument HMAC-verified signing RPC missing/);
});

test('5. Affected tables revoke anon while preserving Candidate, Interviewer, HR and Admin access paths', () => {
  assert.match(forwardSql, /CREATE POLICY rms_interview_sessions_scoped_select[\s\S]+is_active = true[\s\S]+cp\.user_id = auth\.uid\(\)/);
  assert.match(forwardSql, /CREATE POLICY rms_receipts_scoped_select[\s\S]+cp\.user_id = auth\.uid\(\)/);
  assert.match(forwardSql, /CREATE POLICY wa_logs_scoped_select[\s\S]+cp\.user_id = auth\.uid\(\)/);
  assert.match(forwardSql, /CREATE POLICY rms_training_batches_select[\s\S]+ta\.training_batch_id/);
  assert.match(forwardSql, /DROP POLICY IF EXISTS rms_apt_letters_update_own ON public\.rms_appointment_letters;/);
  assert.match(forwardSql, /REVOKE ALL ON TABLE[\s\S]+FROM anon;/);
});
