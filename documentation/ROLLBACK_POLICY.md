# Rollback Policy (DRAFT)

- **Triggers:** Any post-deploy `verify-live.sh` failure (non-`200` on required SPA routes, non-`404` on `/assets/does-not-exist.js`), missing JS/CSS assets, blank page, or checksum mismatch.
- **Execution:** Run `rollback.sh <verified-backup.tar.gz> <docroot>` with `DRY_RUN=false` ONLY for the affected domain.
- **Preservation:** Always exclude `cgi-bin/` and `.well-known/`; verify `.htaccess` (including Careers MultiPHP block) matches the backup.
- **Post-Rollback Verification:** Re-run `verify-live.sh` against the restored domain and preserve the failed deployment archive for forensic inspection.
