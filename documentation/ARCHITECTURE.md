# ABF Unified CI/CD Architecture (DRAFT)

- **Repository:** `https://github.com/abhinavbharatf-sudo/maha-agri-mobile.git`
- **Build Strategy:** One shared immutable React + Vite SPA bundle produced by `reusable-build.yml` (both websites use runtime hostname-aware routing via `src/lib/config/hostnameRouting.ts`).
- **Allowlist Package:** `index.html`, `favicon.svg`, `assets/*`, `RELEASE_SHA.txt`, `build-SHA256SUMS.txt`. Excludes all preview HTML files and `public/.htaccess`.
- **Independent Targets:**
  - **Main Website:** `https://abfindiagov.org/` → `/home/abhinavb/public_html/` (`environment: production-main`, `concurrency: prod-main`)
  - **Careers Portal:** `https://careers.abfindiagov.org/` → `/home/abhinavb/careers.abfindiagov.org/` (`environment: production-careers`, `concurrency: prod-careers`)
- **Failure Isolation:** Each target has its own backup, concurrency group, approval gate, and rollback. A failure on one domain never modifies the other.
