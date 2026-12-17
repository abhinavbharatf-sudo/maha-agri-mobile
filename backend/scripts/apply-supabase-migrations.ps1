# ==============================================================================
# MAHA-AGRI Idempotent SQL Migration Applier for New Mumbai Production Project
# Target Default: ehqpudikkkedgmsvycks (ABF ENTERPRISES PLATFORM PRODUCTION)
# Strictly blocks quarantined project dmtetjahbxedugszztla.
# Prompts interactively for Database Password (never logged or saved).
# ==============================================================================

param(
  [string]$ProjectRef = 'ehqpudikkkedgmsvycks',
  [string]$PoolerHost = 'aws-0-ap-south-1.pooler.supabase.com',
  [int]$Port = 5432,
  [string]$Database = 'postgres',
  [string]$MigrationsDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..\supabase\migrations')).Path
)

$ErrorActionPreference = 'Stop'

if ($ProjectRef -eq 'dmtetjahbxedugszztla') {
  throw 'SAFETY ABORT: Target project dmtetjahbxedugszztla is quarantined and must never be migrated.'
}

$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
if (-not (Test-Path $psql)) {
  throw "psql.exe not found at $psql"
}

$dbUser = "postgres.$ProjectRef"

function Convert-SecureToPlain([Security.SecureString]$sec) {
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host " MAHA-AGRI Migration Runner: $ProjectRef ($PoolerHost`:$Port)" -ForegroundColor Cyan
Write-Host " Migrations Dir: $MigrationsDir" -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan

$dbSec = Read-Host "Enter Supabase Database Password for $ProjectRef (hidden)" -AsSecureString
$dbPlain = Convert-SecureToPlain $dbSec
if ([string]::IsNullOrWhiteSpace($dbPlain)) { throw 'Database password cannot be empty.' }

$env:PGPASSWORD = $dbPlain
$env:PGSSLMODE = 'require'

try {
  Write-Host "`n[1/4] Testing connection and ensuring pre-migration extensions..." -ForegroundColor Yellow
  $preSql = @"
CREATE SCHEMA IF NOT EXISTS supabase_migrations;
CREATE TABLE IF NOT EXISTS supabase_migrations.schema_migrations (
  version text PRIMARY KEY,
  statements text[],
  name text
);
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp" WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA extensions;
"@
  $preFile = Join-Path $env:TEMP ("maha_pre_" + [guid]::NewGuid().ToString('N') + '.sql')
  $preSql | Set-Content -Path $preFile -Encoding UTF8
  & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -v ON_ERROR_STOP=1 -f $preFile | Out-Null
  Remove-Item -LiteralPath $preFile -Force -ErrorAction SilentlyContinue
  if ($LASTEXITCODE -ne 0) { throw 'Failed pre-migration check or connection.' }

  Write-Host "[2/4] Reading already-applied migration versions..." -ForegroundColor Yellow
  $appliedRaw = & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -Atc "SELECT version FROM supabase_migrations.schema_migrations;"
  if ($LASTEXITCODE -ne 0) { throw 'Failed querying schema_migrations.' }
  $appliedSet = [System.Collections.Generic.HashSet[string]]::new()
  foreach ($line in ($appliedRaw -split "`r?`n")) {
    $v = $line.Trim()
    if ($v) { [void]$appliedSet.Add($v) }
  }

  $files = Get-ChildItem -Path $MigrationsDir -Filter '*.sql' |
    Where-Object { $_.Name -notlike '*.rollback.sql' -and $_.Name -ne '20261216_security_hardening_proposal.sql' } |
    Sort-Object Name

  Write-Host "[3/4] Applying $($files.Count) chronological migrations..." -ForegroundColor Yellow
  $appliedNow = 0
  $skipped = 0

  foreach ($file in $files) {
    $version = ($file.BaseName -split '_', 2)[0]
    $migName = $file.BaseName
    if ($appliedSet.Contains($version)) {
      $skipped++
      continue
    }

    # Before 20261216190000 runs, ensure rms_system_config exists & active_project_ref is set cleanly
    if ($file.Name -like '20261216190000_*') {
      $seedSql = @"
CREATE TABLE IF NOT EXISTS public.rms_system_config (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.rms_system_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rms_system_config FROM PUBLIC, anon;
INSERT INTO public.rms_system_config (key, value) VALUES ('active_project_ref', '$ProjectRef') ON CONFLICT (key) DO NOTHING;
"@
      $seedFile = Join-Path $env:TEMP ("maha_seed_" + [guid]::NewGuid().ToString('N') + '.sql')
      $seedSql | Set-Content -Path $seedFile -Encoding UTF8
      & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -v ON_ERROR_STOP=1 -f $seedFile | Out-Null
      $seedExit = $LASTEXITCODE
      Remove-Item -LiteralPath $seedFile -Force -ErrorAction SilentlyContinue
      if ($seedExit -ne 0) { throw 'Failed seeding active_project_ref before 20261216190000.' }
    }

    Write-Host "  -> Applying $($file.Name)..." -ForegroundColor Gray
    & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -v ON_ERROR_STOP=1 -f $file.FullName | Out-Null
    if ($LASTEXITCODE -ne 0) {
      throw "Migration failed at $($file.Name). Stopping immediately."
    }

    $recSql = "INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ('$version', '$($migName.Replace("'","''"))') ON CONFLICT (version) DO NOTHING;"
    & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -v ON_ERROR_STOP=1 -c $recSql | Out-Null
    $appliedNow++
  }

  Write-Host "`n[4/4] Post-migration verification summary:" -ForegroundColor Yellow
  $verifySql = @"
SELECT
  (SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE') AS public_tables,
  (SELECT count(*) FROM storage.buckets WHERE public = false) AS private_buckets,
  (SELECT count(*) FROM storage.buckets WHERE public = true) AS public_buckets,
  (SELECT count(*) FROM pg_extension WHERE extname IN ('postgis','pgcrypto','uuid-ossp','pg_cron','pg_net')) AS enabled_extensions;
"@
  & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -c $verifySql
  Write-Host "`nMIGRATIONS COMPLETE: Applied=$appliedNow, Skipped(already present)=$skipped" -ForegroundColor Green
} finally {
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\PGSSLMODE -ErrorAction SilentlyContinue
  $dbPlain = $null
}
