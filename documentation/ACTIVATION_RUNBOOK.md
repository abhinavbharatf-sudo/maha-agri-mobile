# CI/CD Activation Runbook (DRAFT — DO NOT EXECUTE UNTIL APPROVED)

1. **Git Source Reconciliation:** Resolve the 5 unmerged conflicts in `E:\project-bolt-sb1-qsboyjjv\project` via controlled PR, then selectively reconcile the verified `security-consolidation-wt` frontend files (including 28 Dec P2/P3 fixes) onto one clean canonical `main` branch.
2. **External Verification:**
   - Complete `HOSTINGRAJA_SETUP.md` checks (`rsync`, `tar`, `sha256sum`, SSH port/key auth).
   - Verify `careers.abfindiagov.org` in **Cloudflare Dashboard → Turnstile → Hostnames** (resolves P2-06).
3. **GitHub Configuration:**
   - Create `production-main` and `production-careers` Environments with required manual reviewers.
   - Pin every Action in `.github/workflows/*.yml` to its full 40-char commit SHA.
   - Populate secrets listed in `GITHUB_SECRETS.md`.
4. **Dry-Run Validation:** Run `main-ci.yml`, `careers-ci.yml`, `main-deploy-dryrun.yml`, and `careers-deploy-dryrun.yml` manually first.
5. **Cutover Approval:** Only after owner signs off on dry-run logs, copy drafts into the repo, create live SSH deploy workflows (`DRY_RUN=false`), and disable legacy `main.yml` FTP dispatch.
