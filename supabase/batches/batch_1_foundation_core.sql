-- ============================================================================
-- MAHA-AGRI STAGING: Batch 1 Execution Package (Migrations 01 to 09)
-- Target: MAHA-AGRI-STAGING (vlpschmvotaunsxcunnn)
-- Safety: Staging Only. Each migration wrapped in an independent transaction.
-- History Tracking: public._maha_migration_history
--
-- AUDIT & EXECUTION NOTICE:
-- This file is an auditable reference artifact representing the exact SQL package.
-- DO NOT execute this file directly in the Supabase Web SQL Editor:
--   The web SQL Editor executes multi-transaction buffers without transactional
--   halt-on-error (\set ON_ERROR_STOP on). If a middle migration encounters an issue,
--   subsequent transactions would still execute, leaving a partially applied state.
--
-- RECOMMENDED EXECUTION METHOD:
--   Use the verified Node.js deployment runner:
--   $ node project/scripts/deploy_batch1.mjs
--   The runner enforces strict single-transaction boundaries per migration,
--   verifies target database identity, stops immediately on any error with rollback,
--   and commits audit history records atomically.
-- ============================================================================

-- ── 0. Migration History Table Setup ─────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public._maha_migration_history (
  version text PRIMARY KEY,
  name text NOT NULL,
  batch_id int NOT NULL,
  applied_at timestamptz DEFAULT now()
);

-- ============================================================================
-- MIGRATION 1/9: 20260711083026_0001_enterprise_foundation_core.sql
-- ============================================================================
BEGIN;

/*
# Enterprise Foundation — Core Schema (retry of 0001)

Fixes a typo in the previous attempt (CREATE POLICY IF EXISTS -> DROP POLICY IF EXISTS
for update_own_file_metadata). All statements are idempotent so re-running is safe.
See migration 0001 for the full schema description.
*/

-- ===== RBAC: roles =====
CREATE TABLE IF NOT EXISTS rbac_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL,
  name text NOT NULL,
  description text,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbac_permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL,
  description text,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rbac_role_permissions (
  role_id uuid NOT NULL REFERENCES rbac_roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES rbac_permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  full_name text,
  avatar_url text,
  role_id uuid REFERENCES rbac_roles(id),
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  actor_id uuid REFERENCES auth.users(id),
  action text NOT NULL,
  entity_type text NOT NULL DEFAULT 'system',
  entity_id text,
  metadata jsonb DEFAULT '{}'::jsonb,
  ip_address text,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at);

CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text,
  type text NOT NULL DEFAULT 'info',
  link text,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_created ON notifications(created_at);

CREATE TABLE IF NOT EXISTS cms_content_types (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL,
  name text NOT NULL,
  schema_definition jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cms_contents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  content_type_id uuid NOT NULL REFERENCES cms_content_types(id) ON DELETE CASCADE,
  title text NOT NULL,
  slug text UNIQUE NOT NULL,
  body jsonb DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft',
  author_id uuid REFERENCES auth.users(id),
  published_at timestamptz,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cms_contents_slug ON cms_contents(slug);
CREATE INDEX IF NOT EXISTS idx_cms_contents_status ON cms_contents(status);
CREATE INDEX IF NOT EXISTS idx_cms_contents_type ON cms_contents(content_type_id);

CREATE TABLE IF NOT EXISTS feature_flags (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text UNIQUE NOT NULL,
  name text NOT NULL,
  description text,
  is_enabled boolean NOT NULL DEFAULT false,
  rollout_percentage int NOT NULL DEFAULT 0 CHECK (rollout_percentage BETWEEN 0 AND 100),
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS file_metadata (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES auth.users(id),
  storage_bucket text NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  size_bytes bigint NOT NULL DEFAULT 0,
  entity_type text,
  entity_id text,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_file_metadata_owner ON file_metadata(owner_id);
CREATE INDEX IF NOT EXISTS idx_file_metadata_entity ON file_metadata(entity_type, entity_id);

CREATE TABLE IF NOT EXISTS activity_timeline (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id),
  entity_type text NOT NULL,
  entity_id text,
  action text NOT NULL,
  summary text NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_activity_timeline_actor ON activity_timeline(actor_id);
CREATE INDEX IF NOT EXISTS idx_activity_timeline_entity ON activity_timeline(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_activity_timeline_created ON activity_timeline(created_at);

CREATE TABLE IF NOT EXISTS search_index (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  title text NOT NULL,
  body text,
  search_tsv tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(body, ''))
  ) STORED,
  created_at timestamptz DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_search_index_tsv ON search_index USING GIN (search_tsv);
CREATE INDEX IF NOT EXISTS idx_search_index_entity ON search_index(entity_type, entity_id);

-- ===== RLS =====
ALTER TABLE rbac_roles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_rbac_roles_authenticated" ON rbac_roles;
CREATE POLICY "read_rbac_roles_authenticated" ON rbac_roles FOR SELECT
  TO authenticated USING (true);

ALTER TABLE rbac_permissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_rbac_permissions_authenticated" ON rbac_permissions;
CREATE POLICY "read_rbac_permissions_authenticated" ON rbac_permissions FOR SELECT
  TO authenticated USING (true);

ALTER TABLE rbac_role_permissions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_rbac_role_permissions_authenticated" ON rbac_role_permissions;
CREATE POLICY "read_rbac_role_permissions_authenticated" ON rbac_role_permissions FOR SELECT
  TO authenticated USING (true);

ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "select_own_profile" ON profiles;
CREATE POLICY "select_own_profile" ON profiles FOR SELECT
  TO authenticated USING (auth.uid() = id);
DROP POLICY IF EXISTS "update_own_profile" ON profiles;
CREATE POLICY "update_own_profile" ON profiles FOR UPDATE
  TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_audit_log_authenticated" ON audit_log;
CREATE POLICY "read_audit_log_authenticated" ON audit_log FOR SELECT
  TO authenticated USING (true);

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "select_own_notifications" ON notifications;
CREATE POLICY "select_own_notifications" ON notifications FOR SELECT
  TO authenticated USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "insert_own_notifications" ON notifications;
CREATE POLICY "insert_own_notifications" ON notifications FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "update_own_notifications" ON notifications;
CREATE POLICY "update_own_notifications" ON notifications FOR UPDATE
  TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "delete_own_notifications" ON notifications;
CREATE POLICY "delete_own_notifications" ON notifications FOR DELETE
  TO authenticated USING (auth.uid() = user_id);

ALTER TABLE cms_content_types ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_cms_content_types" ON cms_content_types;
CREATE POLICY "read_cms_content_types" ON cms_content_types FOR SELECT
  TO anon, authenticated USING (true);

ALTER TABLE cms_contents ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_published_cms_contents" ON cms_contents;
CREATE POLICY "read_published_cms_contents" ON cms_contents FOR SELECT
  TO anon, authenticated USING (status = 'published');
DROP POLICY IF EXISTS "read_all_cms_contents_authenticated" ON cms_contents;
CREATE POLICY "read_all_cms_contents_authenticated" ON cms_contents FOR SELECT
  TO authenticated USING (true);
DROP POLICY IF EXISTS "insert_cms_contents_authenticated" ON cms_contents;
CREATE POLICY "insert_cms_contents_authenticated" ON cms_contents FOR INSERT
  TO authenticated WITH CHECK (true);
DROP POLICY IF EXISTS "update_cms_contents_authenticated" ON cms_contents;
CREATE POLICY "update_cms_contents_authenticated" ON cms_contents FOR UPDATE
  TO authenticated USING (true) WITH CHECK (true);
DROP POLICY IF EXISTS "delete_cms_contents_authenticated" ON cms_contents;
CREATE POLICY "delete_cms_contents_authenticated" ON cms_contents FOR DELETE
  TO authenticated USING (true);

ALTER TABLE feature_flags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_feature_flags" ON feature_flags;
CREATE POLICY "read_feature_flags" ON feature_flags FOR SELECT
  TO anon, authenticated USING (true);

ALTER TABLE file_metadata ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "select_own_file_metadata" ON file_metadata;
CREATE POLICY "select_own_file_metadata" ON file_metadata FOR SELECT
  TO authenticated USING (auth.uid() = owner_id);
DROP POLICY IF EXISTS "insert_own_file_metadata" ON file_metadata;
CREATE POLICY "insert_own_file_metadata" ON file_metadata FOR INSERT
  TO authenticated WITH CHECK (auth.uid() = owner_id);
DROP POLICY IF EXISTS "update_own_file_metadata" ON file_metadata;
CREATE POLICY "update_own_file_metadata" ON file_metadata FOR UPDATE
  TO authenticated USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);
DROP POLICY IF EXISTS "delete_own_file_metadata" ON file_metadata;
CREATE POLICY "delete_own_file_metadata" ON file_metadata FOR DELETE
  TO authenticated USING (auth.uid() = owner_id);

ALTER TABLE activity_timeline ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_activity_timeline_authenticated" ON activity_timeline;
CREATE POLICY "read_activity_timeline_authenticated" ON activity_timeline FOR SELECT
  TO authenticated USING (true);

ALTER TABLE search_index ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "read_search_index" ON search_index;
CREATE POLICY "read_search_index" ON search_index FOR SELECT
  TO anon, authenticated USING (true);

-- ===== Seed: roles =====
INSERT INTO rbac_roles (key, name, description, is_system) VALUES
  ('super_admin', 'Super Administrator', 'Full platform access including settings', true),
  ('admin', 'Administrator', 'Manage users, content, and most modules', true),
  ('editor', 'Editor', 'Create and publish CMS content', true),
  ('staff', 'Staff', 'Internal operations and read access', true),
  ('volunteer', 'Volunteer', 'Field operations and self-service', true),
  ('member', 'Member', 'Registered community member', true)
ON CONFLICT (key) DO NOTHING;

-- ===== Seed: permissions =====
INSERT INTO rbac_permissions (key, description) VALUES
  ('users:read', 'View user profiles and listings'),
  ('users:write', 'Create and update users'),
  ('users:delete', 'Delete or deactivate users'),
  ('cms:read', 'View CMS content'),
  ('cms:write', 'Create and edit CMS content'),
  ('cms:publish', 'Publish or archive CMS content'),
  ('files:read', 'View file metadata'),
  ('files:write', 'Upload and manage files'),
  ('audit:read', 'View audit log'),
  ('notifications:read', 'View own notifications'),
  ('notifications:write', 'Create notifications'),
  ('settings:read', 'View platform settings'),
  ('settings:write', 'Manage platform settings and feature flags')
ON CONFLICT (key) DO NOTHING;

-- ===== Seed: role -> permission mappings =====
INSERT INTO rbac_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM rbac_roles r CROSS JOIN rbac_permissions p
WHERE r.key = 'super_admin'
ON CONFLICT DO NOTHING;

INSERT INTO rbac_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM rbac_roles r CROSS JOIN rbac_permissions p
WHERE r.key = 'admin' AND p.key NOT IN ('settings:write', 'users:delete')
ON CONFLICT DO NOTHING;

INSERT INTO rbac_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM rbac_roles r CROSS JOIN rbac_permissions p
WHERE r.key = 'editor' AND p.key IN ('cms:read', 'cms:write', 'cms:publish', 'files:read', 'files:write', 'notifications:read')
ON CONFLICT DO NOTHING;

INSERT INTO rbac_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM rbac_roles r CROSS JOIN rbac_permissions p
WHERE r.key = 'staff' AND p.key IN ('cms:read', 'files:read', 'notifications:read')
ON CONFLICT DO NOTHING;

INSERT INTO rbac_role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM rbac_roles r CROSS JOIN rbac_permissions p
WHERE r.key IN ('volunteer', 'member') AND p.key IN ('notifications:read')
ON CONFLICT DO NOTHING;

-- ===== Seed: default feature flags =====
INSERT INTO feature_flags (key, name, description, is_enabled, rollout_percentage) VALUES
  ('enable_admin_portal', 'Admin Portal', 'Enable the admin dashboard interface', false, 0),
  ('enable_volunteer_portal', 'Volunteer Portal', 'Enable volunteer self-service portal', false, 0),
  ('enable_cms', 'CMS Module', 'Enable content management module', false, 0),
  ('enable_file_uploads', 'File Uploads', 'Enable file upload to storage', false, 0),
  ('enable_activity_feed', 'Activity Feed', 'Enable the global activity timeline', false, 0)
ON CONFLICT (key) DO NOTHING;

-- ===== Seed: default CMS content types =====
INSERT INTO cms_content_types (key, name, schema_definition) VALUES
  ('page', 'Page', '{"fields": [{"name": "hero", "type": "text"}, {"name": "sections", "type": "array"}]}'::jsonb),
  ('article', 'Article', '{"fields": [{"name": "excerpt", "type": "text"}, {"name": "body", "type": "richtext"}, {"name": "cover_image", "type": "image"}]}'::jsonb),
  ('announcement', 'Announcement', '{"fields": [{"name": "body", "type": "text"}, {"name": "priority", "type": "select"}]}'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711083026', '0001_enterprise_foundation_core', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 2/9: 20260711083041_0002_profile_auto_creation_trigger.sql
-- ============================================================================
BEGIN;

/*
# Profile auto-creation trigger

## Purpose
When a new user registers via Supabase Auth, automatically create a matching row
in the `profiles` table with the default 'member' role. This keeps profile data
in sync with auth.users without requiring the frontend to insert it manually.

## Changes
1. Creates `handle_new_user()` function that inserts a profile row with the
   new user's id, email, default role 'member', and is_active=true.
2. Creates a trigger `on_auth_user_created` that fires AFTER INSERT on
   auth.users and calls handle_new_user().
3. Function is idempotent (INSERT ... ON CONFLICT DO NOTHING) so re-running
   the migration or a retry won't duplicate profiles.

## Security
- The function runs with SECURITY DEFINER so it can insert into profiles
  even though the anon role can't (RLS blocks unauthenticated inserts).
- search_path is set to empty string ('') to prevent search_path injection attacks,
  with all table references fully qualified (public.rbac_roles, public.profiles).
- Zero dependencies on SMS, phone numbers, or external notification gateways.
*/

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  default_role_id uuid;
BEGIN
  SELECT id INTO default_role_id FROM public.rbac_roles WHERE key = 'member' LIMIT 1;
  INSERT INTO public.profiles (id, email, full_name, role_id, is_active)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.email),
    default_role_id,
    true
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- updated_at auto-bump for profiles
CREATE OR REPLACE FUNCTION public.bump_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS profiles_updated_at ON public.profiles;
CREATE TRIGGER profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

DROP TRIGGER IF EXISTS cms_contents_updated_at ON public.cms_contents;
CREATE TRIGGER cms_contents_updated_at
  BEFORE UPDATE ON public.cms_contents
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

DROP TRIGGER IF EXISTS feature_flags_updated_at ON public.feature_flags;
CREATE TRIGGER feature_flags_updated_at
  BEFORE UPDATE ON public.feature_flags
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711083041', '0002_profile_auto_creation_trigger', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 3/9: 20260711083237_0003_search_rpc.sql
-- ============================================================================
BEGIN;

/*
# Search RPC function

## Purpose
Exposes a Postgres function `search_entities(q, result_limit)` that the frontend
search service calls via supabase.rpc(). It runs a full-text query against the
search_index table's GIN-indexed search_tsv column and returns ranked results.

## Changes
1. Creates `search_entities(q text, result_limit int)` returning a table of
   id, entity_type, entity_id, title, body, rank.
2. Uses plainto_tsquery for user-friendly search input (handles spaces, no
   need for boolean operators).
3. ts_rank orders results by relevance.

## Security
- Function is SECURITY DEFINER so the anon role can call it even though it
  queries search_index (which has a read policy for anon + authenticated).
- search_path pinned to 'public'.
- Idempotent: CREATE OR REPLACE.
*/

CREATE OR REPLACE FUNCTION public.search_entities(q text, result_limit int DEFAULT 20)
RETURNS TABLE (
  id uuid,
  entity_type text,
  entity_id text,
  title text,
  body text,
  rank real
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  RETURN QUERY
  SELECT
    s.id,
    s.entity_type,
    s.entity_id,
    s.title,
    s.body,
    ts_rank(s.search_tsv, plainto_tsquery('english', q)) AS rank
  FROM search_index s
  WHERE s.search_tsv @@ plainto_tsquery('english', q)
  ORDER BY rank DESC
  LIMIT COALESCE(result_limit, 20);
END;
$$;

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711083237', '0003_search_rpc', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 4/9: 20260711150602_0004_rms_core_profiles_campaigns_jobs_vacancies.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- RMS 0004: Core entities
-- candidate profiles, campaigns, job postings, vacancies
-- ============================================================

-- ===== Candidate Profiles =====
CREATE TABLE IF NOT EXISTS rms_candidate_profiles (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  candidate_id    text UNIQUE NOT NULL,   -- human-readable: ABF-CAND-000001
  mobile          text UNIQUE NOT NULL,
  full_name       text NOT NULL,
  date_of_birth   date,
  gender          text CHECK (gender IN ('male','female','other','prefer_not_to_say')),
  father_name     text,
  mother_name     text,
  -- Address
  address_line1   text,
  address_line2   text,
  city            text,
  taluka          text,
  district        text,
  state           text DEFAULT 'Maharashtra',
  pincode         text,
  -- Education (array of {degree, institution, board, year, percentage})
  education       jsonb DEFAULT '[]'::jsonb,
  -- Experience (array of {title, organization, from_date, to_date, description})
  experience      jsonb DEFAULT '[]'::jsonb,
  -- Skills (array of strings)
  skills          jsonb DEFAULT '[]'::jsonb,
  -- Communication
  email           text,
  whatsapp        text,
  -- Emergency contact
  emergency_name  text,
  emergency_mobile text,
  emergency_relation text,
  -- Metadata
  avatar_url      text,
  profile_complete boolean NOT NULL DEFAULT false,
  created_at      timestamptz DEFAULT now(),
  updated_at      timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_candidate_mobile  ON rms_candidate_profiles(mobile);
CREATE INDEX IF NOT EXISTS idx_rms_candidate_district ON rms_candidate_profiles(district);

-- Auto-increment candidate_id
CREATE SEQUENCE IF NOT EXISTS rms_candidate_id_seq START 1;

CREATE OR REPLACE FUNCTION public.rms_generate_candidate_id()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.candidate_id IS NULL OR NEW.candidate_id = '' THEN
    NEW.candidate_id := 'ABF-CAND-' || LPAD(nextval('rms_candidate_id_seq')::text, 6, '0');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rms_candidate_id_trigger ON rms_candidate_profiles;
CREATE TRIGGER rms_candidate_id_trigger
  BEFORE INSERT ON rms_candidate_profiles
  FOR EACH ROW EXECUTE FUNCTION public.rms_generate_candidate_id();

DROP TRIGGER IF EXISTS rms_candidate_updated_at ON rms_candidate_profiles;
CREATE TRIGGER rms_candidate_updated_at
  BEFORE UPDATE ON rms_candidate_profiles
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Campaigns =====
CREATE TABLE IF NOT EXISTS rms_campaigns (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name                text NOT NULL,
  description         text,
  type                text NOT NULL DEFAULT 'open'
                        CHECK (type IN ('open','targeted','walk_in','online')),
  status              text NOT NULL DEFAULT 'draft'
                        CHECK (status IN ('draft','active','paused','closed','archived')),
  campaign_owner_id   uuid REFERENCES auth.users(id),
  geographic_scope    text NOT NULL DEFAULT 'state'
                        CHECK (geographic_scope IN ('state','division','district')),
  start_date          date,
  application_deadline date,
  expected_close_date  date,
  banner_image_url    text,
  is_public           boolean NOT NULL DEFAULT false,
  cloned_from         uuid REFERENCES rms_campaigns(id),
  created_by          uuid REFERENCES auth.users(id),
  created_at          timestamptz DEFAULT now(),
  updated_at          timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_campaigns_status ON rms_campaigns(status);

DROP TRIGGER IF EXISTS rms_campaigns_updated_at ON rms_campaigns;
CREATE TRIGGER rms_campaigns_updated_at
  BEFORE UPDATE ON rms_campaigns
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Job Postings =====
CREATE TABLE IF NOT EXISTS rms_job_postings (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title                   text NOT NULL,
  slug                    text UNIQUE NOT NULL,
  department              text,
  location                text,
  employment_type         text DEFAULT 'full_time'
                            CHECK (employment_type IN ('full_time','part_time','contract','volunteer','internship')),
  experience_required     text,
  description             text,
  eligibility_criteria    jsonb DEFAULT '[]'::jsonb,
  required_documents      jsonb DEFAULT '[]'::jsonb,
  skills_required         jsonb DEFAULT '[]'::jsonb,
  application_fee_amount  numeric(10,2) NOT NULL DEFAULT 0,
  onboarding_fee_amount   numeric(10,2) NOT NULL DEFAULT 0,
  fee_currency            text NOT NULL DEFAULT 'INR',
  fee_label_application   text DEFAULT 'Application Fee',
  fee_label_onboarding    text DEFAULT 'Onboarding Fee',
  workflow_template_id    uuid,  -- FK added after workflow_templates table exists
  status                  text NOT NULL DEFAULT 'draft'
                            CHECK (status IN ('draft','published','closed','archived')),
  created_by              uuid REFERENCES auth.users(id),
  created_at              timestamptz DEFAULT now(),
  updated_at              timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_job_postings_status ON rms_job_postings(status);
CREATE INDEX IF NOT EXISTS idx_rms_job_postings_slug   ON rms_job_postings(slug);

DROP TRIGGER IF EXISTS rms_job_postings_updated_at ON rms_job_postings;
CREATE TRIGGER rms_job_postings_updated_at
  BEFORE UPDATE ON rms_job_postings
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Campaign <-> Job Postings (M:M) =====
CREATE TABLE IF NOT EXISTS rms_campaign_job_postings (
  campaign_id      uuid NOT NULL REFERENCES rms_campaigns(id) ON DELETE CASCADE,
  job_posting_id   uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  vacancy_budget   int NOT NULL DEFAULT 0,
  created_at       timestamptz DEFAULT now(),
  PRIMARY KEY (campaign_id, job_posting_id)
);

-- ===== Vacancies (district-wise) =====
CREATE TABLE IF NOT EXISTS rms_vacancies (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id         uuid NOT NULL REFERENCES rms_campaigns(id) ON DELETE CASCADE,
  job_posting_id      uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  drive_id            uuid,  -- FK added after drives table exists; null = campaign-level
  geographic_level    text NOT NULL DEFAULT 'district'
                        CHECK (geographic_level IN ('division','district','taluka')),
  geographic_name     text NOT NULL,
  geographic_code     text,
  authorized_seats    int NOT NULL DEFAULT 0,
  reserved_seats      int NOT NULL DEFAULT 0,
  filled_seats        int NOT NULL DEFAULT 0,
  pipeline_seats      int NOT NULL DEFAULT 0,
  is_locked           boolean NOT NULL DEFAULT false,
  created_at          timestamptz DEFAULT now(),
  updated_at          timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_vacancies_campaign ON rms_vacancies(campaign_id);
CREATE INDEX IF NOT EXISTS idx_rms_vacancies_job      ON rms_vacancies(job_posting_id);
CREATE INDEX IF NOT EXISTS idx_rms_vacancies_drive    ON rms_vacancies(drive_id);

DROP TRIGGER IF EXISTS rms_vacancies_updated_at ON rms_vacancies;
CREATE TRIGGER rms_vacancies_updated_at
  BEFORE UPDATE ON rms_vacancies
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Vacancy Audit =====
CREATE TABLE IF NOT EXISTS rms_vacancy_audit (
  id                  bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  vacancy_id          uuid NOT NULL REFERENCES rms_vacancies(id) ON DELETE CASCADE,
  changed_by          uuid REFERENCES auth.users(id),
  previous_authorized int,
  new_authorized      int,
  reason              text,
  changed_at          timestamptz DEFAULT now()
);

-- ===== RLS =====
ALTER TABLE rms_candidate_profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rms_candidate_select_own" ON rms_candidate_profiles
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "rms_candidate_insert_own" ON rms_candidate_profiles
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "rms_candidate_update_own" ON rms_candidate_profiles
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE POLICY "rms_candidate_delete_own" ON rms_candidate_profiles
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

ALTER TABLE rms_campaigns ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_campaigns_public_select" ON rms_campaigns
  FOR SELECT TO anon, authenticated USING (is_public = true OR status = 'active');
CREATE POLICY "rms_campaigns_auth_all" ON rms_campaigns
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_job_postings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_job_postings_public_select" ON rms_job_postings
  FOR SELECT TO anon, authenticated USING (status = 'published');
CREATE POLICY "rms_job_postings_auth_all" ON rms_job_postings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_campaign_job_postings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_campaign_job_postings_select" ON rms_campaign_job_postings
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_campaign_job_postings_auth_write" ON rms_campaign_job_postings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_vacancies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_vacancies_select" ON rms_vacancies
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_vacancies_auth_write" ON rms_vacancies
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_vacancy_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_vacancy_audit_select" ON rms_vacancy_audit
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_vacancy_audit_insert" ON rms_vacancy_audit
  FOR INSERT TO authenticated WITH CHECK (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711150602', '0004_rms_core_profiles_campaigns_jobs_vacancies', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 5/9: 20260711150637_0005_rms_workflow_engine.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- RMS 0005: Workflow Engine
-- templates + stages
-- ============================================================

CREATE TABLE IF NOT EXISTS rms_workflow_templates (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL,
  description     text,
  job_type_tag    text,
  is_system_default boolean NOT NULL DEFAULT false,
  created_by      uuid REFERENCES auth.users(id),
  created_at      timestamptz DEFAULT now(),
  updated_at      timestamptz DEFAULT now()
);

DROP TRIGGER IF EXISTS rms_workflow_templates_updated_at ON rms_workflow_templates;
CREATE TRIGGER rms_workflow_templates_updated_at
  BEFORE UPDATE ON rms_workflow_templates
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

CREATE TABLE IF NOT EXISTS rms_workflow_stages (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id             uuid NOT NULL REFERENCES rms_workflow_templates(id) ON DELETE CASCADE,
  stage_order             int NOT NULL,
  stage_type              text NOT NULL CHECK (stage_type IN (
    'eligibility_review','application_form','application_fee_payment',
    'document_upload','document_verification','written_test','physical_test',
    'skill_assessment','interview_round','panel_evaluation','background_check',
    'result_announcement','onboarding_fee_payment','training_allocation',
    'training_completion','appointment_letter'
  )),
  stage_name              text NOT NULL,
  is_required             boolean NOT NULL DEFAULT true,
  fee_required            boolean NOT NULL DEFAULT false,
  fee_label               text,
  required_document_types jsonb DEFAULT '[]'::jsonb,
  notification_template_key text,
  sla_hours               int DEFAULT 48,
  responsible_party       text NOT NULL DEFAULT 'candidate'
                            CHECK (responsible_party IN ('candidate','hr','system')),
  created_at              timestamptz DEFAULT now(),
  UNIQUE (template_id, stage_order)
);

CREATE INDEX IF NOT EXISTS idx_rms_workflow_stages_template ON rms_workflow_stages(template_id);

-- Add FK from job_postings to workflow_templates
ALTER TABLE rms_job_postings
  ADD CONSTRAINT fk_rms_job_posting_workflow
  FOREIGN KEY (workflow_template_id)
  REFERENCES rms_workflow_templates(id);

-- ===== Seed: system-default workflow templates =====
INSERT INTO rms_workflow_templates (name, description, job_type_tag, is_system_default) VALUES
  ('Standard Staff Role',   'For Field Coordinator, District Coordinator', 'standard',   true),
  ('Technical / Certified', 'For Drone Pilot, Technical roles',             'technical',  true),
  ('Volunteer / No-Fee',    'For Volunteers and community roles',            'volunteer',  true),
  ('Senior / Multi-Round',  'For IT, Finance, HR Executive roles',           'senior',     true)
ON CONFLICT DO NOTHING;

-- Standard Staff stages
WITH tmpl AS (SELECT id FROM rms_workflow_templates WHERE job_type_tag = 'standard' LIMIT 1)
INSERT INTO rms_workflow_stages (template_id, stage_order, stage_type, stage_name, responsible_party, fee_required, fee_label, is_required)
SELECT tmpl.id, s.ord, s.stype, s.sname, s.party, s.fee, s.flabel, true
FROM tmpl, (VALUES
  (1,  'eligibility_review',      'Eligibility Review',          'candidate', false, NULL),
  (2,  'application_form',        'Application Form',            'candidate', false, NULL),
  (3,  'application_fee_payment', 'Application Fee',             'candidate', true,  'Application Fee'),
  (4,  'interview_round',         'HR Interview',                'hr',        false, NULL),
  (5,  'panel_evaluation',        'Panel Evaluation',            'hr',        false, NULL),
  (6,  'result_announcement',     'Result Announcement',         'system',    false, NULL),
  (7,  'document_upload',         'Document Upload',             'candidate', false, NULL),
  (8,  'document_verification',   'Document Verification',       'hr',        false, NULL),
  (9,  'onboarding_fee_payment',  'Onboarding Fee',              'candidate', true,  'Onboarding Fee'),
  (10, 'training_allocation',     'Training Allocation',         'hr',        false, NULL),
  (11, 'training_completion',     'Training Completion',         'hr',        false, NULL),
  (12, 'appointment_letter',      'Appointment Letter',          'system',    false, NULL)
) AS s(ord, stype, sname, party, fee, flabel)
ON CONFLICT DO NOTHING;

-- Technical / Certified stages
WITH tmpl AS (SELECT id FROM rms_workflow_templates WHERE job_type_tag = 'technical' LIMIT 1)
INSERT INTO rms_workflow_stages (template_id, stage_order, stage_type, stage_name, responsible_party, fee_required, fee_label, is_required, required_document_types)
SELECT tmpl.id, s.ord, s.stype, s.sname, s.party, s.fee, s.flabel, true, s.docs::jsonb
FROM tmpl, (VALUES
  (1,  'eligibility_review',      'Eligibility Review',          'candidate', false, NULL, '[]'),
  (2,  'application_form',        'Application Form',            'candidate', false, NULL, '[]'),
  (3,  'application_fee_payment', 'Application Fee',             'candidate', true,  'Application Fee', '[]'),
  (4,  'document_upload',         'Document Upload',             'candidate', false, NULL, '["dgca_license","medical_certificate"]'),
  (5,  'document_verification',   'Document Verification',       'hr',        false, NULL, '[]'),
  (6,  'physical_test',           'Flight Test',                 'hr',        false, NULL, '[]'),
  (7,  'interview_round',         'Technical Interview',         'hr',        false, NULL, '[]'),
  (8,  'panel_evaluation',        'Panel Evaluation',            'hr',        false, NULL, '[]'),
  (9,  'result_announcement',     'Result Announcement',         'system',    false, NULL, '[]'),
  (10, 'onboarding_fee_payment',  'Onboarding Fee',              'candidate', true,  'Onboarding Fee', '[]'),
  (11, 'training_allocation',     'Training Allocation',         'hr',        false, NULL, '[]'),
  (12, 'training_completion',     'Training Completion',         'hr',        false, NULL, '[]'),
  (13, 'appointment_letter',      'Appointment Letter',          'system',    false, NULL, '[]')
) AS s(ord, stype, sname, party, fee, flabel, docs)
ON CONFLICT DO NOTHING;

-- Volunteer / No-Fee stages
WITH tmpl AS (SELECT id FROM rms_workflow_templates WHERE job_type_tag = 'volunteer' LIMIT 1)
INSERT INTO rms_workflow_stages (template_id, stage_order, stage_type, stage_name, responsible_party, fee_required, is_required)
SELECT tmpl.id, s.ord, s.stype, s.sname, s.party, false, true
FROM tmpl, (VALUES
  (1, 'application_form',      'Application Form',      'candidate'),
  (2, 'interview_round',       'Orientation Interview', 'hr'),
  (3, 'panel_evaluation',      'Panel Evaluation',      'hr'),
  (4, 'result_announcement',   'Result Announcement',   'system'),
  (5, 'document_upload',       'Document Upload',       'candidate'),
  (6, 'document_verification', 'Document Verification', 'hr'),
  (7, 'training_allocation',   'Training Allocation',   'hr'),
  (8, 'training_completion',   'Training Completion',   'hr'),
  (9, 'appointment_letter',    'Appointment Letter',    'system')
) AS s(ord, stype, sname, party)
ON CONFLICT DO NOTHING;

-- Senior / Multi-Round stages
WITH tmpl AS (SELECT id FROM rms_workflow_templates WHERE job_type_tag = 'senior' LIMIT 1)
INSERT INTO rms_workflow_stages (template_id, stage_order, stage_type, stage_name, responsible_party, fee_required, fee_label, is_required)
SELECT tmpl.id, s.ord, s.stype, s.sname, s.party, s.fee, s.flabel, true
FROM tmpl, (VALUES
  (1,  'eligibility_review',      'Eligibility Review',          'candidate', false, NULL),
  (2,  'application_form',        'Application Form',            'candidate', false, NULL),
  (3,  'application_fee_payment', 'Application Fee',             'candidate', true,  'Application Fee'),
  (4,  'written_test',            'Written / Aptitude Test',     'hr',        false, NULL),
  (5,  'interview_round',         'Round 1: Technical Interview','hr',        false, NULL),
  (6,  'interview_round',         'Round 2: HR Interview',       'hr',        false, NULL),
  (7,  'panel_evaluation',        'Panel Evaluation',            'hr',        false, NULL),
  (8,  'background_check',        'Background Verification',     'hr',        false, NULL),
  (9,  'result_announcement',     'Result Announcement',         'system',    false, NULL),
  (10, 'document_upload',         'Document Upload',             'candidate', false, NULL),
  (11, 'document_verification',   'Document Verification',       'hr',        false, NULL),
  (12, 'onboarding_fee_payment',  'Onboarding Fee',              'candidate', true,  'Onboarding Fee'),
  (13, 'training_allocation',     'Training Allocation',         'hr',        false, NULL),
  (14, 'training_completion',     'Training Completion',         'hr',        false, NULL),
  (15, 'appointment_letter',      'Appointment Letter',          'system',    false, NULL)
) AS s(ord, stype, sname, party, fee, flabel)
ON CONFLICT DO NOTHING;

-- ===== RLS =====
ALTER TABLE rms_workflow_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_wf_templates_select" ON rms_workflow_templates
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_wf_templates_write" ON rms_workflow_templates
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_workflow_stages ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_wf_stages_select" ON rms_workflow_stages
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_wf_stages_write" ON rms_workflow_stages
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711150637', '0005_rms_workflow_engine', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 6/9: 20260711150704_0006_rms_drives_batches_registrations.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- RMS 0006: Recruitment Drives + Batches + Registrations
-- ============================================================

CREATE TABLE IF NOT EXISTS rms_recruitment_drives (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id           uuid NOT NULL REFERENCES rms_campaigns(id) ON DELETE CASCADE,
  name                  text NOT NULL,
  description           text,
  drive_type            text NOT NULL DEFAULT 'walk_in'
                          CHECK (drive_type IN ('walk_in','campus','district_camp','online','induction')),
  status                text NOT NULL DEFAULT 'planned'
                          CHECK (status IN ('planned','confirmed','in_progress','completed','cancelled')),
  -- Event window
  date                  date,
  start_time            time,
  end_time              time,
  venue                 text,
  meeting_link          text,
  -- Application window
  application_open_date  date,
  application_close_date date,
  application_fee_amount numeric(10,2),  -- null = use job posting default
  allow_late_applications boolean NOT NULL DEFAULT false,
  -- Interview window
  interview_start_date  date,
  interview_end_date    date,
  interview_mode        text CHECK (interview_mode IN ('online','offline','hybrid')),
  interview_venue_or_link text,
  -- Training window
  training_start_date   date,
  training_end_date     date,
  training_mode         text CHECK (training_mode IN ('online','offline','hybrid')),
  training_venue_or_link text,
  -- Joining
  joining_date          date,
  joining_venue         text,
  joining_time          time,
  -- Logistics
  target_districts      jsonb DEFAULT '[]'::jsonb,
  expected_attendance   int DEFAULT 0,
  assigned_hr_ids       jsonb DEFAULT '[]'::jsonb,
  panel_member_ids      jsonb DEFAULT '[]'::jsonb,
  is_public             boolean NOT NULL DEFAULT false,
  created_by            uuid REFERENCES auth.users(id),
  created_at            timestamptz DEFAULT now(),
  updated_at            timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_drives_campaign ON rms_recruitment_drives(campaign_id);
CREATE INDEX IF NOT EXISTS idx_rms_drives_status   ON rms_recruitment_drives(status);
CREATE INDEX IF NOT EXISTS idx_rms_drives_date     ON rms_recruitment_drives(date);

DROP TRIGGER IF EXISTS rms_drives_updated_at ON rms_recruitment_drives;
CREATE TRIGGER rms_drives_updated_at
  BEFORE UPDATE ON rms_recruitment_drives
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Drive <-> Job Postings =====
CREATE TABLE IF NOT EXISTS rms_drive_job_postings (
  drive_id       uuid NOT NULL REFERENCES rms_recruitment_drives(id) ON DELETE CASCADE,
  job_posting_id uuid NOT NULL REFERENCES rms_job_postings(id) ON DELETE CASCADE,
  PRIMARY KEY (drive_id, job_posting_id)
);

-- ===== Drive Sub-Batches =====
CREATE TABLE IF NOT EXISTS rms_drive_batches (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  drive_id        uuid NOT NULL REFERENCES rms_recruitment_drives(id) ON DELETE CASCADE,
  batch_label     text NOT NULL,
  start_time      time,
  end_time        time,
  capacity        int NOT NULL DEFAULT 0,
  registered_count int NOT NULL DEFAULT 0,
  created_at      timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_drive_batches_drive ON rms_drive_batches(drive_id);

-- ===== Drive Registrations =====
CREATE TABLE IF NOT EXISTS rms_drive_registrations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  drive_id          uuid NOT NULL REFERENCES rms_recruitment_drives(id) ON DELETE CASCADE,
  candidate_id      uuid NOT NULL REFERENCES rms_candidate_profiles(id) ON DELETE CASCADE,
  application_id    uuid,  -- FK added after applications table
  batch_slot        text,
  drive_pass_url    text,
  attendance_status text NOT NULL DEFAULT 'registered'
                      CHECK (attendance_status IN ('registered','present','absent')),
  registered_at     timestamptz DEFAULT now(),
  marked_by         uuid REFERENCES auth.users(id),
  marked_at         timestamptz,
  UNIQUE (drive_id, candidate_id)
);

CREATE INDEX IF NOT EXISTS idx_rms_drive_reg_drive     ON rms_drive_registrations(drive_id);
CREATE INDEX IF NOT EXISTS idx_rms_drive_reg_candidate ON rms_drive_registrations(candidate_id);

-- Add vacancy drive FK (deferred until drives table exists)
ALTER TABLE rms_vacancies
  ADD CONSTRAINT fk_rms_vacancies_drive
  FOREIGN KEY (drive_id) REFERENCES rms_recruitment_drives(id) ON DELETE SET NULL;

-- ===== RLS =====
ALTER TABLE rms_recruitment_drives ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_drives_public_select" ON rms_recruitment_drives
  FOR SELECT TO anon, authenticated USING (is_public = true OR status IN ('planned','confirmed','in_progress','completed'));
CREATE POLICY "rms_drives_auth_write" ON rms_recruitment_drives
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_drive_job_postings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_drive_jobs_select" ON rms_drive_job_postings
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_drive_jobs_write" ON rms_drive_job_postings
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_drive_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_drive_batches_select" ON rms_drive_batches
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_drive_batches_write" ON rms_drive_batches
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_drive_registrations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_drive_reg_select_own" ON rms_drive_registrations
  FOR SELECT TO authenticated
  USING (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_drive_reg_insert_own" ON rms_drive_registrations
  FOR INSERT TO authenticated
  WITH CHECK (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_drive_reg_hr_select" ON rms_drive_registrations
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_drive_reg_hr_update" ON rms_drive_registrations
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711150704', '0006_rms_drives_batches_registrations', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 7/9: 20260711150729_0007_rms_applications_workflow_state.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- RMS 0007: Applications + Status Log + Workflow State
-- ============================================================

-- All 20 valid application statuses
CREATE TABLE IF NOT EXISTS rms_applications (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_number    text UNIQUE NOT NULL,  -- ABF-APP-000001
  candidate_id          uuid NOT NULL REFERENCES rms_candidate_profiles(id) ON DELETE CASCADE,
  job_posting_id        uuid NOT NULL REFERENCES rms_job_postings(id),
  campaign_id           uuid REFERENCES rms_campaigns(id),
  drive_id              uuid REFERENCES rms_recruitment_drives(id),
  status                text NOT NULL DEFAULT 'draft' CHECK (status IN (
    'draft','submitted','payment_pending','payment_successful',
    'interview_slot_pending','interview_scheduled','interview_completed',
    'under_review','selected','wait_list','rejected',
    'documents_pending','documents_uploaded','documents_verified',
    'onboarding_pending','training_pending','training_completed',
    'appointment_issued','completed','withdrawn'
  )),
  application_data      jsonb DEFAULT '{}'::jsonb,
  preferred_district    text,
  preferred_location    text,
  assigned_hr_id        uuid REFERENCES auth.users(id),
  submitted_at          timestamptz,
  last_status_change_at timestamptz DEFAULT now(),
  created_at            timestamptz DEFAULT now(),
  updated_at            timestamptz DEFAULT now(),
  UNIQUE (candidate_id, job_posting_id)
);

CREATE INDEX IF NOT EXISTS idx_rms_applications_candidate ON rms_applications(candidate_id);
CREATE INDEX IF NOT EXISTS idx_rms_applications_job      ON rms_applications(job_posting_id);
CREATE INDEX IF NOT EXISTS idx_rms_applications_campaign ON rms_applications(campaign_id);
CREATE INDEX IF NOT EXISTS idx_rms_applications_status   ON rms_applications(status);
CREATE INDEX IF NOT EXISTS idx_rms_applications_drive    ON rms_applications(drive_id);

-- Auto-generate application number
CREATE SEQUENCE IF NOT EXISTS rms_application_number_seq START 1;

CREATE OR REPLACE FUNCTION public.rms_generate_application_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.application_number IS NULL OR NEW.application_number = '' THEN
    NEW.application_number := 'ABF-APP-' || LPAD(nextval('rms_application_number_seq')::text, 6, '0');
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rms_application_number_trigger ON rms_applications;
CREATE TRIGGER rms_application_number_trigger
  BEFORE INSERT ON rms_applications
  FOR EACH ROW EXECUTE FUNCTION public.rms_generate_application_number();

DROP TRIGGER IF EXISTS rms_applications_updated_at ON rms_applications;
CREATE TRIGGER rms_applications_updated_at
  BEFORE UPDATE ON rms_applications
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Application Status Log (immutable) =====
CREATE TABLE IF NOT EXISTS rms_application_status_log (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id  uuid NOT NULL REFERENCES rms_applications(id) ON DELETE CASCADE,
  from_status     text,
  to_status       text NOT NULL,
  changed_by      uuid REFERENCES auth.users(id),
  notes           text,
  changed_at      timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_status_log_app ON rms_application_status_log(application_id);

-- ===== Application Workflow State =====
CREATE TABLE IF NOT EXISTS rms_application_workflow_state (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      uuid NOT NULL UNIQUE REFERENCES rms_applications(id) ON DELETE CASCADE,
  template_id         uuid REFERENCES rms_workflow_templates(id),
  current_stage_order int NOT NULL DEFAULT 1,
  current_stage_type  text,
  stage_started_at    timestamptz DEFAULT now(),
  stage_completed_at  timestamptz,
  stage_outcome       text CHECK (stage_outcome IN ('pass','fail','skip',NULL)),
  notes               text,
  updated_at          timestamptz DEFAULT now()
);

DROP TRIGGER IF EXISTS rms_wf_state_updated_at ON rms_application_workflow_state;
CREATE TRIGGER rms_wf_state_updated_at
  BEFORE UPDATE ON rms_application_workflow_state
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Application Stage Log (immutable) =====
CREATE TABLE IF NOT EXISTS rms_application_stage_log (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  application_id  uuid NOT NULL REFERENCES rms_applications(id) ON DELETE CASCADE,
  stage_order     int NOT NULL,
  stage_type      text NOT NULL,
  stage_name      text,
  started_at      timestamptz,
  completed_at    timestamptz,
  outcome         text CHECK (outcome IN ('pass','fail','skip')),
  actioned_by     uuid REFERENCES auth.users(id),
  notes           text
);

CREATE INDEX IF NOT EXISTS idx_rms_stage_log_app ON rms_application_stage_log(application_id);

-- Add FK from drive_registrations to applications
ALTER TABLE rms_drive_registrations
  ADD CONSTRAINT fk_drive_reg_application
  FOREIGN KEY (application_id) REFERENCES rms_applications(id) ON DELETE SET NULL;

-- ===== RLS =====
ALTER TABLE rms_applications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "rms_applications_select_own" ON rms_applications
  FOR SELECT TO authenticated
  USING (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_applications_insert_own" ON rms_applications
  FOR INSERT TO authenticated
  WITH CHECK (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_applications_update_own" ON rms_applications
  FOR UPDATE TO authenticated
  USING (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()))
  WITH CHECK (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_applications_hr_select" ON rms_applications
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_applications_hr_update" ON rms_applications
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_application_status_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_status_log_select" ON rms_application_status_log
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_status_log_insert" ON rms_application_status_log
  FOR INSERT TO authenticated WITH CHECK (true);

ALTER TABLE rms_application_workflow_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_wf_state_select" ON rms_application_workflow_state
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_wf_state_write" ON rms_application_workflow_state
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_application_stage_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_stage_log_select" ON rms_application_stage_log
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_stage_log_insert" ON rms_application_stage_log
  FOR INSERT TO authenticated WITH CHECK (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711150729', '0007_rms_applications_workflow_state', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 8/9: 20260711150809_0008_rms_operations_interviews_docs_payments_training.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- RMS 0008: Operations
-- Interview slots, evaluations, documents, payments,
-- training batches/allocations, appointment letters
-- ============================================================

-- ===== Interview Slots =====
CREATE TABLE IF NOT EXISTS rms_interview_slots (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  job_posting_id  uuid NOT NULL REFERENCES rms_job_postings(id),
  drive_id        uuid REFERENCES rms_recruitment_drives(id),
  campaign_id     uuid REFERENCES rms_campaigns(id),
  slot_date       date NOT NULL,
  slot_time       time NOT NULL,
  mode            text NOT NULL DEFAULT 'offline'
                    CHECK (mode IN ('online','offline','hybrid')),
  location_or_link text,
  panel_ids       jsonb DEFAULT '[]'::jsonb,
  capacity        int NOT NULL DEFAULT 1,
  booked_count    int NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'open'
                    CHECK (status IN ('open','full','cancelled','completed')),
  created_by      uuid REFERENCES auth.users(id),
  created_at      timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_slots_job    ON rms_interview_slots(job_posting_id);
CREATE INDEX IF NOT EXISTS idx_rms_slots_date   ON rms_interview_slots(slot_date);
CREATE INDEX IF NOT EXISTS idx_rms_slots_drive  ON rms_interview_slots(drive_id);

-- ===== Interview Bookings =====
CREATE TABLE IF NOT EXISTS rms_interview_bookings (
  id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id        uuid NOT NULL UNIQUE REFERENCES rms_applications(id) ON DELETE CASCADE,
  slot_id               uuid NOT NULL REFERENCES rms_interview_slots(id),
  booked_at             timestamptz DEFAULT now(),
  confirmation_sent_at  timestamptz,
  attendance_status     text DEFAULT 'booked'
                          CHECK (attendance_status IN ('booked','present','absent','rescheduled'))
);

CREATE INDEX IF NOT EXISTS idx_rms_bookings_app  ON rms_interview_bookings(application_id);
CREATE INDEX IF NOT EXISTS idx_rms_bookings_slot ON rms_interview_bookings(slot_id);

-- ===== Interview Evaluations =====
CREATE TABLE IF NOT EXISTS rms_interview_evaluations (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL REFERENCES rms_applications(id) ON DELETE CASCADE,
  evaluator_id    uuid REFERENCES auth.users(id),
  round_number    int NOT NULL DEFAULT 1,
  scores          jsonb DEFAULT '{}'::jsonb,
  remarks         text,
  recommendation  text CHECK (recommendation IN ('selected','wait_list','rejected','hold')),
  evaluated_at    timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_eval_app ON rms_interview_evaluations(application_id);

-- ===== Candidate Documents =====
CREATE TABLE IF NOT EXISTS rms_candidate_documents (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id   uuid NOT NULL REFERENCES rms_applications(id) ON DELETE CASCADE,
  candidate_id     uuid NOT NULL REFERENCES rms_candidate_profiles(id),
  document_type    text NOT NULL,
  document_label   text,
  storage_path     text,
  file_name        text,
  mime_type        text,
  size_bytes       bigint,
  status           text NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending','uploaded','verified','rejected','correction_required')),
  verified_by      uuid REFERENCES auth.users(id),
  verified_at      timestamptz,
  rejection_reason text,
  created_at       timestamptz DEFAULT now(),
  updated_at       timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rms_docs_app       ON rms_candidate_documents(application_id);
CREATE INDEX IF NOT EXISTS idx_rms_docs_candidate ON rms_candidate_documents(candidate_id);
CREATE INDEX IF NOT EXISTS idx_rms_docs_status    ON rms_candidate_documents(status);

DROP TRIGGER IF EXISTS rms_docs_updated_at ON rms_candidate_documents;
CREATE TRIGGER rms_docs_updated_at
  BEFORE UPDATE ON rms_candidate_documents
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Payments =====
CREATE TABLE IF NOT EXISTS rms_payments (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id      uuid NOT NULL REFERENCES rms_applications(id) ON DELETE CASCADE,
  payment_type        text NOT NULL CHECK (payment_type IN ('application_fee','onboarding_fee')),
  amount              numeric(10,2) NOT NULL,
  currency            text NOT NULL DEFAULT 'INR',
  fee_label           text,
  gateway             text DEFAULT 'razorpay'
                        CHECK (gateway IN ('razorpay','cashfree','manual')),
  gateway_order_id    text,
  gateway_payment_id  text,
  status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending','initiated','success','failed','refunded','waived')),
  waived_by           uuid REFERENCES auth.users(id),
  waived_reason       text,
  created_at          timestamptz DEFAULT now(),
  completed_at        timestamptz
);

CREATE INDEX IF NOT EXISTS idx_rms_payments_app    ON rms_payments(application_id);
CREATE INDEX IF NOT EXISTS idx_rms_payments_status ON rms_payments(status);
CREATE INDEX IF NOT EXISTS idx_rms_payments_date   ON rms_payments(completed_at);

-- ===== Payment Receipts =====
CREATE TABLE IF NOT EXISTS rms_payment_receipts (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id      uuid NOT NULL UNIQUE REFERENCES rms_payments(id) ON DELETE CASCADE,
  receipt_number  text UNIQUE NOT NULL,
  receipt_url     text,
  generated_at    timestamptz DEFAULT now()
);

CREATE SEQUENCE IF NOT EXISTS rms_receipt_number_seq START 1;

CREATE OR REPLACE FUNCTION public.rms_generate_receipt_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.receipt_number IS NULL OR NEW.receipt_number = '' THEN
    NEW.receipt_number := 'ABF-RCPT-' || LPAD(nextval('rms_receipt_number_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rms_receipt_number_trigger ON rms_payment_receipts;
CREATE TRIGGER rms_receipt_number_trigger
  BEFORE INSERT ON rms_payment_receipts
  FOR EACH ROW EXECUTE FUNCTION public.rms_generate_receipt_number();

-- ===== Training Batches =====
CREATE TABLE IF NOT EXISTS rms_training_batches (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id     uuid REFERENCES rms_campaigns(id),
  title           text NOT NULL,
  mode            text NOT NULL DEFAULT 'offline'
                    CHECK (mode IN ('online','offline','hybrid')),
  start_date      date,
  end_date        date,
  trainer_name    text,
  location_or_link text,
  capacity        int DEFAULT 0,
  enrolled_count  int NOT NULL DEFAULT 0,
  status          text NOT NULL DEFAULT 'scheduled'
                    CHECK (status IN ('scheduled','in_progress','completed','cancelled')),
  created_by      uuid REFERENCES auth.users(id),
  created_at      timestamptz DEFAULT now(),
  updated_at      timestamptz DEFAULT now()
);

DROP TRIGGER IF EXISTS rms_training_batches_updated_at ON rms_training_batches;
CREATE TRIGGER rms_training_batches_updated_at
  BEFORE UPDATE ON rms_training_batches
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

-- ===== Training Allocations =====
CREATE TABLE IF NOT EXISTS rms_training_allocations (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id    uuid NOT NULL UNIQUE REFERENCES rms_applications(id) ON DELETE CASCADE,
  training_batch_id uuid NOT NULL REFERENCES rms_training_batches(id),
  allocated_by      uuid REFERENCES auth.users(id),
  allocated_at      timestamptz DEFAULT now(),
  completion_status text NOT NULL DEFAULT 'pending'
                      CHECK (completion_status IN ('pending','in_progress','completed','absent')),
  completed_at      timestamptz
);

CREATE INDEX IF NOT EXISTS idx_rms_training_alloc_app   ON rms_training_allocations(application_id);
CREATE INDEX IF NOT EXISTS idx_rms_training_alloc_batch ON rms_training_allocations(training_batch_id);

-- ===== Appointment Letters =====
CREATE TABLE IF NOT EXISTS rms_appointment_letters (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  uuid NOT NULL UNIQUE REFERENCES rms_applications(id) ON DELETE CASCADE,
  letter_number   text UNIQUE NOT NULL,
  pdf_url         text,
  joining_date    date,
  joining_venue   text,
  issued_by       uuid REFERENCES auth.users(id),
  issued_at       timestamptz DEFAULT now(),
  downloaded_at   timestamptz
);

CREATE SEQUENCE IF NOT EXISTS rms_letter_number_seq START 1;

CREATE OR REPLACE FUNCTION public.rms_generate_letter_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.letter_number IS NULL OR NEW.letter_number = '' THEN
    NEW.letter_number := 'ABF-APT-' || LPAD(nextval('rms_letter_number_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS rms_letter_number_trigger ON rms_appointment_letters;
CREATE TRIGGER rms_letter_number_trigger
  BEFORE INSERT ON rms_appointment_letters
  FOR EACH ROW EXECUTE FUNCTION public.rms_generate_letter_number();

-- ===== RLS =====
ALTER TABLE rms_interview_slots ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_slots_select" ON rms_interview_slots
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_slots_write" ON rms_interview_slots
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_interview_bookings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_bookings_select_own" ON rms_interview_bookings
  FOR SELECT TO authenticated
  USING (application_id IN (
    SELECT a.id FROM rms_applications a
    JOIN rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id = auth.uid()
  ));
CREATE POLICY "rms_bookings_insert_own" ON rms_interview_bookings
  FOR INSERT TO authenticated
  WITH CHECK (application_id IN (
    SELECT a.id FROM rms_applications a
    JOIN rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id = auth.uid()
  ));
CREATE POLICY "rms_bookings_hr_select" ON rms_interview_bookings
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_bookings_hr_update" ON rms_interview_bookings
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_interview_evaluations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_eval_select" ON rms_interview_evaluations
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_eval_write" ON rms_interview_evaluations
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_candidate_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_docs_select_own" ON rms_candidate_documents
  FOR SELECT TO authenticated
  USING (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_docs_insert_own" ON rms_candidate_documents
  FOR INSERT TO authenticated
  WITH CHECK (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_docs_update_own" ON rms_candidate_documents
  FOR UPDATE TO authenticated
  USING (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()))
  WITH CHECK (candidate_id IN (SELECT id FROM rms_candidate_profiles WHERE user_id = auth.uid()));
CREATE POLICY "rms_docs_hr_select" ON rms_candidate_documents
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_docs_hr_update" ON rms_candidate_documents
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_payments_select_own" ON rms_payments
  FOR SELECT TO authenticated
  USING (application_id IN (
    SELECT a.id FROM rms_applications a
    JOIN rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id = auth.uid()
  ));
CREATE POLICY "rms_payments_insert_own" ON rms_payments
  FOR INSERT TO authenticated
  WITH CHECK (application_id IN (
    SELECT a.id FROM rms_applications a
    JOIN rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id = auth.uid()
  ));
CREATE POLICY "rms_payments_hr_select" ON rms_payments
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_payments_hr_update" ON rms_payments
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_payment_receipts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_receipts_select" ON rms_payment_receipts
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_receipts_insert" ON rms_payment_receipts
  FOR INSERT TO authenticated WITH CHECK (true);

ALTER TABLE rms_training_batches ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_training_batches_select" ON rms_training_batches
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_training_batches_write" ON rms_training_batches
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_training_allocations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_training_alloc_select_own" ON rms_training_allocations
  FOR SELECT TO authenticated
  USING (application_id IN (
    SELECT a.id FROM rms_applications a
    JOIN rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id = auth.uid()
  ));
CREATE POLICY "rms_training_alloc_hr_select" ON rms_training_allocations
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_training_alloc_hr_write" ON rms_training_allocations
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_appointment_letters ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_apt_letters_select_own" ON rms_appointment_letters
  FOR SELECT TO authenticated
  USING (application_id IN (
    SELECT a.id FROM rms_applications a
    JOIN rms_candidate_profiles cp ON cp.id = a.candidate_id
    WHERE cp.user_id = auth.uid()
  ));
CREATE POLICY "rms_apt_letters_hr_select" ON rms_appointment_letters
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_apt_letters_hr_write" ON rms_appointment_letters
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711150809', '0008_rms_operations_interviews_docs_payments_training', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

-- ============================================================================
-- MIGRATION 9/9: 20260711150845_0009_rms_notifications.sql
-- ============================================================================
BEGIN;

-- ============================================================
-- RMS 0009: Notification Queue + Templates
-- ============================================================

CREATE TABLE IF NOT EXISTS rms_notification_templates (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_key               text NOT NULL,
  channel                 text NOT NULL CHECK (channel IN ('whatsapp','email','inapp')),
  subject                 text,
  body                    text NOT NULL,
  is_enabled              boolean NOT NULL DEFAULT true,
  reminder_offset_minutes int,  -- null = event-triggered; value = minutes before event
  updated_by              uuid REFERENCES auth.users(id),
  updated_at              timestamptz DEFAULT now(),
  UNIQUE (event_key, channel)
);

DROP TRIGGER IF EXISTS rms_notif_templates_updated_at ON rms_notification_templates;
CREATE TRIGGER rms_notif_templates_updated_at
  BEFORE UPDATE ON rms_notification_templates
  FOR EACH ROW EXECUTE FUNCTION public.bump_updated_at();

CREATE TABLE IF NOT EXISTS rms_notification_queue (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type     text NOT NULL,
  entity_id       text,
  event_key       text NOT NULL,
  recipient_mobile text,
  recipient_email  text,
  recipient_user_id uuid REFERENCES auth.users(id),
  template_key    text,
  payload         jsonb DEFAULT '{}'::jsonb,
  status          text NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','processing','sent','failed','cancelled')),
  attempts        int NOT NULL DEFAULT 0,
  last_error      text,
  created_at      timestamptz DEFAULT now(),
  processed_at    timestamptz
);

CREATE INDEX IF NOT EXISTS idx_rms_notif_queue_status  ON rms_notification_queue(status);
CREATE INDEX IF NOT EXISTS idx_rms_notif_queue_event   ON rms_notification_queue(event_key);

CREATE TABLE IF NOT EXISTS rms_notification_delivery_log (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  queue_id    uuid REFERENCES rms_notification_queue(id) ON DELETE CASCADE,
  channel     text NOT NULL CHECK (channel IN ('whatsapp','email','inapp')),
  status      text NOT NULL CHECK (status IN ('sent','failed','skipped')),
  attempts    int NOT NULL DEFAULT 1,
  last_error  text,
  delivered_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_rms_delivery_log_queue ON rms_notification_delivery_log(queue_id);

-- ===== Seed: default notification templates =====
INSERT INTO rms_notification_templates (event_key, channel, subject, body) VALUES
  -- Application submitted
  ('application_submitted', 'inapp',    NULL,                     'Your application {{application_number}} for {{job_title}} has been submitted successfully.'),
  ('application_submitted', 'whatsapp', NULL,                     'Dear {{candidate_name}}, your application {{application_number}} for the position of {{job_title}} has been received. We will keep you updated. - Abhinav Bharat Foundation'),
  ('application_submitted', 'email',    'Application Received - {{job_title}}', 'Dear {{candidate_name}},\n\nThank you for applying for {{job_title}} (Application No: {{application_number}}).\n\nWe have received your application and will review it shortly.\n\nRegards,\nAbhinav Bharat Foundation Recruitment Team'),
  -- Interview confirmed
  ('interview_confirmed', 'inapp',      NULL,                     'Your interview for {{job_title}} is confirmed on {{interview_date}} at {{interview_time}}.'),
  ('interview_confirmed', 'whatsapp',   NULL,                     'Dear {{candidate_name}}, your interview for {{job_title}} is confirmed.\nDate: {{interview_date}}\nTime: {{interview_time}}\nVenue: {{interview_venue}}\n\nPlease carry this message as your confirmation. - ABF HR'),
  ('interview_confirmed', 'email',      'Interview Confirmation - {{job_title}}', 'Dear {{candidate_name}},\n\nYour interview has been scheduled.\nPosition: {{job_title}}\nDate: {{interview_date}}\nTime: {{interview_time}}\nVenue/Link: {{interview_venue}}\n\nPlease be present 15 minutes before the scheduled time.\n\nBest regards,\nABF HR Team'),
  -- Interview reminders
  ('interview_reminder_24h', 'inapp',   NULL,                     'Reminder: Your interview for {{job_title}} is tomorrow at {{interview_time}}.'),
  ('interview_reminder_24h', 'whatsapp',NULL,                     'Reminder: Your interview for {{job_title}} is scheduled TOMORROW at {{interview_time}} at {{interview_venue}}. - ABF HR'),
  ('interview_reminder_2h',  'inapp',   NULL,                     'Reminder: Your interview for {{job_title}} starts in 2 hours.'),
  ('interview_reminder_2h',  'whatsapp',NULL,                     'Reminder: Your interview for {{job_title}} starts in 2 hours at {{interview_venue}}. Please be ready. - ABF HR'),
  ('interview_reminder_30m', 'inapp',   NULL,                     'Your interview starts in 30 minutes. Best of luck!'),
  ('interview_reminder_30m', 'whatsapp',NULL,                     'Your interview starts in 30 minutes! Please ensure you are ready. Good luck! - ABF HR'),
  -- Results
  ('result_selected',    'inapp',    NULL,                  'Congratulations! You have been selected for {{job_title}}.'),
  ('result_selected',    'whatsapp', NULL,                  'Congratulations {{candidate_name}}! We are pleased to inform you that you have been SELECTED for the position of {{job_title}} at Abhinav Bharat Foundation. Our team will contact you with next steps.'),
  ('result_selected',    'email',    'Selection Letter - {{job_title}}', 'Dear {{candidate_name}},\n\nWe are delighted to inform you that you have been selected for the position of {{job_title}}.\n\nNext Steps: Please upload your documents as requested.\n\nCongratulations!\nABF HR Team'),
  ('result_rejected',    'inapp',    NULL,                  'Thank you for applying to {{job_title}}. We will keep your profile for future opportunities.'),
  ('result_rejected',    'whatsapp', NULL,                  'Dear {{candidate_name}}, thank you for your interest in {{job_title}}. After careful consideration, we are unable to move forward at this time. We wish you the very best.'),
  ('result_wait_list',   'inapp',    NULL,                  'You have been placed on the wait list for {{job_title}}.'),
  -- Documents
  ('document_request',       'inapp',    NULL,              'Please upload the required documents for your application {{application_number}}.'),
  ('document_request',       'whatsapp', NULL,              'Dear {{candidate_name}}, please log in to your dashboard and upload the required documents for your {{job_title}} application. - ABF HR'),
  ('document_verified',      'inapp',    NULL,              'Your documents for {{job_title}} have been verified successfully.'),
  ('document_verified',      'whatsapp', NULL,              'Dear {{candidate_name}}, your documents for {{job_title}} have been verified. - ABF HR'),
  ('document_rejected',      'inapp',    NULL,              'Some documents for your {{job_title}} application require correction. Please check your dashboard.'),
  ('document_rejected',      'whatsapp', NULL,              'Dear {{candidate_name}}, some documents for {{job_title}} need correction. Please login to your dashboard to re-upload. - ABF HR'),
  -- Training
  ('training_allocated',   'inapp',    NULL,                'You have been assigned to a training batch for {{job_title}}. Batch starts {{training_start_date}}.'),
  ('training_allocated',   'whatsapp', NULL,                'Dear {{candidate_name}}, you have been allocated to the training batch for {{job_title}}.\nBatch Start: {{training_start_date}}\nMode: {{training_mode}}\nVenue: {{training_venue}}\n- ABF HR'),
  -- Appointment
  ('appointment_ready',    'inapp',    NULL,                'Your appointment letter for {{job_title}} is ready. Please download it from your dashboard.'),
  ('appointment_ready',    'whatsapp', NULL,                'Dear {{candidate_name}}, your appointment letter for {{job_title}} is ready! Please log in to your dashboard to download it. Joining Date: {{joining_date}}. - ABF HR'),
  ('appointment_ready',    'email',    'Appointment Letter - {{job_title}}', 'Dear {{candidate_name}},\n\nYour appointment letter for the position of {{job_title}} is now available.\n\nJoining Date: {{joining_date}}\nJoining Venue: {{joining_venue}}\n\nPlease log in to your dashboard to download your appointment letter.\n\nWelcome to the Abhinav Bharat Foundation family!\n\nHR Team')
ON CONFLICT (event_key, channel) DO NOTHING;

-- ===== RLS =====
ALTER TABLE rms_notification_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_notif_templates_select" ON rms_notification_templates
  FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "rms_notif_templates_write" ON rms_notification_templates
  FOR ALL TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_notification_queue ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_notif_queue_insert" ON rms_notification_queue
  FOR INSERT TO authenticated WITH CHECK (true);
CREATE POLICY "rms_notif_queue_select" ON rms_notification_queue
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_notif_queue_update" ON rms_notification_queue
  FOR UPDATE TO authenticated USING (true) WITH CHECK (true);

ALTER TABLE rms_notification_delivery_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "rms_delivery_log_select" ON rms_notification_delivery_log
  FOR SELECT TO authenticated USING (true);
CREATE POLICY "rms_delivery_log_insert" ON rms_notification_delivery_log
  FOR INSERT TO authenticated WITH CHECK (true);

-- Record migration in history table upon successful execution
INSERT INTO public._maha_migration_history (version, name, batch_id)
VALUES ('20260711150845', '0009_rms_notifications', 1)
ON CONFLICT (version) DO NOTHING;

COMMIT;

