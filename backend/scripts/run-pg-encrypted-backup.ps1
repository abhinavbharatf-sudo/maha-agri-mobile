# ==============================================================================
# MAHA-AGRI Stratified Encrypted PostgreSQL Backup Runner
# Safe offline export for Supabase Free Plan projects via Session Pooler (IPv4)
# Prompts interactively for DB password & encryption passphrase (never logged).
# ==============================================================================

param(
  [string]$ProjectRef = 'dmtetjahbxedugszztla',
  [string]$PoolerHost = 'aws-0-ap-northeast-1.pooler.supabase.com',
  [int]$Port = 5432,
  [string]$Database = 'postgres',
  [string]$OutputDir = 'F:\MAHA-AGRI-SAFE-BACKUP\abf-digital-backup-20261217'
)

$ErrorActionPreference = 'Stop'

# Guard protected paths
$forbiddenPath = 'MAHA-AGRI-workspace-20261117-204811'
if ($OutputDir -like "*$forbiddenPath*") {
  throw "Refusing to write inside protected backup folder: $OutputDir"
}

$pgBin = 'C:\Program Files\PostgreSQL\18\bin'
$pgDump = Join-Path $pgBin 'pg_dump.exe'
$pgRestore = Join-Path $pgBin 'pg_restore.exe'
$psql = Join-Path $pgBin 'psql.exe'
$nodeExe = 'C:\Program Files\nodejs\node.exe'
$cryptoScript = Join-Path $PSScriptRoot 'lib\archive-crypto.mjs'

foreach ($required in @($pgDump, $pgRestore, $psql, $nodeExe, $cryptoScript)) {
  if (-not (Test-Path $required)) {
    throw "Required tool or script missing: $required"
  }
}

$dbUser = "postgres.$ProjectRef"
$stagingWork = Join-Path $env:TEMP ("maha_pg_backup_" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Force -Path $stagingWork | Out-Null
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null

function Convert-SecureToPlain([Security.SecureString]$sec) {
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
  try {
    return [Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
}

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host " MAHA-AGRI Encrypted Backup: $ProjectRef" -ForegroundColor Cyan
Write-Host " Target Host : ${PoolerHost}:${Port} (Session Pooler SSL)" -ForegroundColor Cyan
Write-Host " Output Dir  : $OutputDir" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

$dbSec = Read-Host "Enter Supabase Database Password for $ProjectRef (hidden)" -AsSecureString
$pass1 = Read-Host "Create Backup Encryption Passphrase (min 12 chars, hidden)" -AsSecureString
$pass2 = Read-Host "Confirm Backup Encryption Passphrase (hidden)" -AsSecureString

$dbPlain = Convert-SecureToPlain $dbSec
$encPlain1 = Convert-SecureToPlain $pass1
$encPlain2 = Convert-SecureToPlain $pass2

if ([string]::IsNullOrWhiteSpace($dbPlain)) { throw 'Database password cannot be empty.' }
if ($encPlain1 -ne $encPlain2) { throw 'Encryption passphrases do not match.' }
if ($encPlain1.Length -lt 12) { throw 'Encryption passphrase must be at least 12 characters.' }

$env:PGPASSWORD = $dbPlain
$env:PGSSLMODE = 'require'
$env:MAHA_BACKUP_PASSPHRASE = $encPlain1

$manifestLayers = @()
$shaLines = @()

function Protect-Artifact([string]$fileName, [string]$layerType, [string]$description) {
  $rawPath = Join-Path $stagingWork $fileName
  if (-not (Test-Path $rawPath)) {
    throw "Expected artifact not created: $rawPath"
  }
  $encName = "$fileName.enc"
  $encPath = Join-Path $OutputDir $encName

  $encJson = & $nodeExe $cryptoScript encrypt $rawPath $encPath
  if ($LASTEXITCODE -ne 0) { throw "Encryption failed for $fileName" }
  $encInfo = $encJson | ConvertFrom-Json

  $verJson = & $nodeExe $cryptoScript verify $encPath $encInfo.rawSha256
  if ($LASTEXITCODE -ne 0) { throw "Round-trip decrypt verification failed for $encName" }
  $verInfo = $verJson | ConvertFrom-Json
  if (-not $verInfo.verified) { throw "Verification returned false for $encName" }

  Remove-Item -LiteralPath $rawPath -Force

  $script:shaLines += "$($encInfo.encryptedSha256) *$encName"
  $script:manifestLayers += [ordered]@{
    layer = $layerType
    description = $description
    encryptedFile = $encName
    rawSizeBytes = $encInfo.rawSizeBytes
    rawSha256 = $encInfo.rawSha256
    encryptedSizeBytes = $encInfo.encryptedSizeBytes
    encryptedSha256 = $encInfo.encryptedSha256
    verifiedRoundTrip = $true
  }
  Write-Host " [OK] $encName (raw $($encInfo.rawSizeBytes) bytes -> verified)" -ForegroundColor Green
}

try {
  Write-Host "`n[1/7] Testing read-only connectivity..." -ForegroundColor Yellow
  & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -c "SELECT current_database(), version();" | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Could not connect to Supabase Session Pooler. Check password or network.' }

  Write-Host "[2/7] Exporting PostgreSQL public schema..." -ForegroundColor Yellow
  $p1 = Join-Path $stagingWork '01_public_schema.sql'
  & $pgDump -h $PoolerHost -p $Port -U $dbUser -d $Database --schema=public --schema-only --no-owner --no-privileges -f $p1
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump public schema failed.' }
  Protect-Artifact '01_public_schema.sql' 'schema' 'PostgreSQL public schema DDL'

  Write-Host "[3/7] Exporting PostgreSQL public table data..." -ForegroundColor Yellow
  $p2 = Join-Path $stagingWork '02_public_data.sql'
  & $pgDump -h $PoolerHost -p $Port -U $dbUser -d $Database --schema=public --data-only --inserts --no-owner --no-privileges -f $p2
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump public data failed.' }
  Protect-Artifact '02_public_data.sql' 'data' 'PostgreSQL public table INSERT statements'

  Write-Host "[4/7] Exporting custom archive (public, auth, storage) & checking pg_restore..." -ForegroundColor Yellow
  $p3 = Join-Path $stagingWork '03_full_archive.dump'
  & $pgDump -h $PoolerHost -p $Port -U $dbUser -d $Database -Fc --schema=public --schema=auth --schema=storage --no-owner --no-privileges -f $p3
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump custom archive failed.' }
  & $pgRestore -l $p3 | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'pg_restore -l archive TOC validation failed.' }
  Protect-Artifact '03_full_archive.dump' 'custom-archive' 'PostgreSQL custom format dump verified with pg_restore -l'

  Write-Host "[5/7] Exporting auth & storage schemas/records..." -ForegroundColor Yellow
  $p4 = Join-Path $stagingWork '04_auth_full.sql'
  & $pgDump -h $PoolerHost -p $Port -U $dbUser -d $Database --schema=auth --no-owner --no-privileges -f $p4
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump auth schema failed.' }
  Protect-Artifact '04_auth_full.sql' 'auth' 'GoTrue auth schema and user/identity records'

  $p5 = Join-Path $stagingWork '05_storage_full.sql'
  & $pgDump -h $PoolerHost -p $Port -U $dbUser -d $Database --schema=storage --no-owner --no-privileges -f $p5
  if ($LASTEXITCODE -ne 0) { throw 'pg_dump storage schema failed.' }
  Protect-Artifact '05_storage_full.sql' 'storage-metadata' 'Supabase Storage buckets and object metadata'

  Write-Host "[6/7] Exporting roles, RLS policies, grants & migration ledger..." -ForegroundColor Yellow
  $p6 = Join-Path $stagingWork '06_roles_rls_migrations.txt'
  $roleSql = @"
\echo === PG_ROLES (NON-SECRET METADATA) ===
SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb, rolcanlogin, rolbypassrls FROM pg_roles ORDER BY rolname;
\echo === PG_POLICIES ===
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check FROM pg_policies ORDER BY schemaname, tablename, policyname;
\echo === SCHEMA_MIGRATIONS ===
SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;
"@
  $roleSqlPath = Join-Path $stagingWork 'query_roles.sql'
  $roleSql | Set-Content -Path $roleSqlPath -Encoding UTF8
  & $psql -h $PoolerHost -p $Port -U $dbUser -d $Database -f $roleSqlPath -o $p6
  Remove-Item -LiteralPath $roleSqlPath -Force
  Protect-Artifact '06_roles_rls_migrations.txt' 'roles-policies' 'PostgreSQL roles metadata, pg_policies, and migration versions'

  Write-Host "[7/7] Writing non-secret config inventory & manifest..." -ForegroundColor Yellow
  $invPath = Join-Path $stagingWork '07_config_inventory.json'
  $inv = [ordered]@{
    projectRef = $ProjectRef
    poolerHost = $PoolerHost
    port = $Port
    exportedAt = (Get-Date).ToString('o')
    encryption = [ordered]@{
      algorithm = 'aes-256-gcm'
      keyDerivation = 'pbkdf2-sha256'
      iterations = 600000
      perFileSaltAndIv = $true
    }
    notes = @(
      'Zero secrets, API keys, or DB passwords stored in this inventory.',
      'Binary storage files confirmed 0 objects in candidate-docs during pre-check.',
      'Edge Function whatsapp (2 months old) exists on project.'
    )
  } | ConvertTo-Json -Depth 5
  $inv | Set-Content -Path $invPath -Encoding UTF8
  Protect-Artifact '07_config_inventory.json' 'config-inventory' 'Non-secret project backup metadata inventory'

  $manifestObj = [ordered]@{
    version = '1.0.0'
    projectRef = $ProjectRef
    createdAt = (Get-Date).ToString('o')
    outputDir = $OutputDir
    encryption = 'aes-256-gcm + pbkdf2-sha256 (600,000 iterations)'
    layers = $manifestLayers
  }
  $manifestPath = Join-Path $OutputDir 'manifest.json'
  $manifestJson = $manifestObj | ConvertTo-Json -Depth 6
  $manifestJson | Set-Content -Path $manifestPath -Encoding UTF8

  $manifestHash = (Get-FileHash -Path $manifestPath -Algorithm SHA256).Hash.ToLower()
  $shaLines += "$manifestHash *manifest.json"
  $shaPath = Join-Path $OutputDir 'SHA256SUMS.txt'
  $shaLines | Set-Content -Path $shaPath -Encoding UTF8

  Write-Host "`nBACKUP COMPLETE & VERIFIED: $OutputDir" -ForegroundColor Green
  Write-Host "IMPORTANT: Save your encryption passphrase safely offline — without it, .enc files cannot be decrypted!" -ForegroundColor Yellow
} finally {
  Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:\PGSSLMODE -ErrorAction SilentlyContinue
  Remove-Item Env:\MAHA_BACKUP_PASSPHRASE -ErrorAction SilentlyContinue
  $dbPlain = $null
  $encPlain1 = $null
  $encPlain2 = $null
  if (Test-Path $stagingWork) {
    Remove-Item -LiteralPath $stagingWork -Recurse -Force -ErrorAction SilentlyContinue
  }
}
