# Required GitHub Secrets & Environments Specification (v2 — P3-02 Clarified)

## Scope Separation Rule
- **Pull requests & CI build jobs** never mount `production-main` or `production-careers` deployment credentials.
- **Public frontend build values** (`VITE_*`) are compiled into client JS — never place server secrets, service-role keys, or SSH keys in any `VITE_*` variable.
- **Zero secrets in logs, artifacts, or manifests.**

## Repository-Level Build Secrets/Variables (Used by `reusable-build.yml`)
- `VITE_API_BASE_URL` — HTTPS backend API base URL (no `localhost`).
- `VITE_SUPABASE_URL` — Target Supabase project URL (must NOT match quarantined ref `dmtetjahbxedugszztla`).
- `VITE_SUPABASE_ANON_KEY` — Public anon key only.
- `VITE_TURNSTILE_SITE_KEY` — Production Cloudflare Turnstile sitekey (`careers.abfindiagov.org` allowlisted).

## Environment: `production-main` (Manual Reviewer Required; `main` Branch Only)
- `MAIN_SSH_HOST`, `MAIN_SSH_PORT`, `MAIN_SSH_USER`, `MAIN_SSH_PRIVATE_KEY`, `MAIN_SSH_KNOWN_HOSTS`

## Environment: `production-careers` (Manual Reviewer Required; `main` Branch Only)
- `CAREERS_SSH_HOST`, `CAREERS_SSH_PORT`, `CAREERS_SSH_USER`, `CAREERS_SSH_PRIVATE_KEY`, `CAREERS_SSH_KNOWN_HOSTS`
