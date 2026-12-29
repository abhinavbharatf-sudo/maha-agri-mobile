# CI/CD Security Architecture (DRAFT)

- **Least Privilege:** All workflows declare `permissions: contents: read`.
- **No Untrusted Secret Exposure:** Never use `pull_request_target` with checkout of fork code. Deployment jobs require `environment:` manual reviewer approval.
- **Action Pinning:** Replace all `# PIN_TO_FULL_40_CHAR_COMMIT_SHA_BEFORE_ACTIVATION` tags with verified 40-char commit SHAs before enabling workflows.
- **Separate Credentials:** Use separate SSH deploy keys and pinned `known_hosts` for `production-main` and `production-careers`. Never store secrets in repo files or frontend `VITE_*` variables.
- **Quarantined Supabase Guard:** `preflight.sh` and `reusable-build.yml` fail closed if quarantined ref `dmtetjahbxedugszztla` or test Turnstile keys (`1x`/`2x`/`3x`) appear in production builds.
- **Legacy FTP Deprecation:** `main.yml` (`SYNC_TOKEN` → `abhinavbharatfoundation-v5`) should be disabled only AFTER the new SSH pipelines are tested and owner-approved.
