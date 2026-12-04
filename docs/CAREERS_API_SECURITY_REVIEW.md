# MAHA-AGRI — Careers API & Payment Security Review (Phase 3)

Audited and remediated strictly inside `E:\project-bolt-sb1-qsboyjjv\disposable-workspace\recovery-careers-phase2` (`514061a` base). Zero bulk-import of the 68 staged files from `project/`; zero EDBP changes (`src/edbp/**` untouched).

---

## 1. Base (`514061a`) vs `remediation-20261203` vs Selected Phase 3 Changes

### A. `src/careers/portal/api.ts`
- **Diff (`remediation-20261203` vs `514061a`):** `+2 / -1` lines around `submitCandidateApplication`.
- **Root Cause Found:** `const nowIso = new Date().toISOString()` appeared both at function entry (`L50`) and again inside the inner `if (isDummyOtpMode() ...)` lexical block (`L239`). Lines `L221-L234` referenced `nowIso` before `L239`, triggering a JavaScript Temporal Dead Zone (`ReferenceError: Cannot access 'nowIso' before initialization`).
- **Selected Change:** Removed the inner shadowed `const nowIso` declaration and documented single top-level declaration (`L50`). EDBP unaffected.

### B. `backend/src/modules/integration/controllers/rms-payment.controller.ts` & `services/rms-payment.service.ts` (+ Guard / Decorator / Frontend Callers)
Why `remediation-20261203`'s controller/service could **not** be copied as-is (4 defects caught on independent audit):
1. **Non-Existent Imports:** `remediation-20261203`'s controller imported `../../auth/guards/jwt-auth.guard` and `../../auth/decorators/get-user.decorator` which do not exist anywhere in `backend/src/`.
2. **Webhook Broken by Class-Level Guard:** `@UseGuards(JwtAuthGuard)` was placed on `@Controller`, blocking `@Post('webhooks')` where Razorpay sends server-to-server `x-razorpay-signature` without a candidate JWT.
3. **JWT `sub` vs `rms_applications.candidate_id` Mismatch:** Controller passed `candidateId: user.sub || user.id` (`auth.users.id`) and service compared it against `rms_applications.candidate_id` (`rms_candidate_profiles.id`), rejecting real authenticated candidates, while `verifyPayment()` omitted DB ownership & order-to-application verification entirely.
4. **Startup Import Crash + Unupdated Frontend Callers:** Top-level `throw new Error` on missing env vars crashed module import in tests, `handleWebhook` bypassed DB order checks for notes, and **frontend callers `Payments.tsx:104,146` and `Step4Confirmation.tsx:246,288` did not send `Authorization: Bearer`**!

#### Implemented Phase 3 Architecture (Compile + Runtime Tested):
- **New Guard (`backend/src/modules/integration/guards/supabase-jwt-auth.guard.ts`) & Decorator (`decorators/current-user.decorator.ts`):**
  - Verifies `Bearer` JWT strictly (`alg === 'HS256'`, `crypto.timingSafeEqual` against `SUPABASE_JWT_SECRET`, `exp` & `nbf` bounds, required `sub` UUID), with optional `/auth/v1/user` verification when only `SUPABASE_URL` + API key exist, failing closed (`401 UnauthorizedException`) otherwise.
  - Registered in `backend/src/modules/integration/payment-integration.module.ts`.
- **Controller (`rms-payment.controller.ts`):**
  - Method-level `@UseGuards(SupabaseJwtAuthGuard)` ONLY on `@Post('orders')` and `@Post('verify')`.
  - `@Post('webhooks')` remains JWT-free and protected strictly by `x-razorpay-signature` HMAC verification.
  - DTOs validate `@IsUUID()` `applicationId` and `@IsIn(['application_fee', 'onboarding_fee'])` `paymentType`, ignoring any client-supplied `candidateId` and extracting `authUserId = user.sub || user.id` solely from the verified JWT.
- **Service (`rms-payment.service.ts`):**
  - **Lazy fail-closed secrets:** `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` required at execution time (never module-import crash; zero sandbox fallback secrets `'sandbox_secret_key'` / `'rzp_test_sandbox_key'` / `'RAZORPAY_SANDBOX_BYPASS'`).
  - **Ownership + Authoritative Amount (`createOrder`):** Fails closed if `!authUserId` or DB disconnected (`503 ServiceUnavailableException`, never `$500` mock fee). Joins `rms_applications` -> `rms_job_postings` -> `rms_candidate_profiles` -> `rms_appointment_letters`, verifies `rms_candidate_profiles.user_id === authUserId` (`403 ForbiddenException`), rejects already settled payments in `rms_payments` or `onboarding_payment_status`, reads `j.onboarding_fee_amount` / `j.application_fee_amount` strictly from DB, and fails closed if `INSERT INTO public.rms_payments` fails.
  - **Verification (`verifyPayment`):** Enforces DB ownership (`c.user_id === authUserId`) + order-to-application binding (`rms_payments.gateway_order_id = orderId AND application_id = applicationId`), and verifies `HMAC-SHA256(orderId + '|' + paymentId, RAZORPAY_KEY_SECRET)` via `crypto.timingSafeEqual` (**zero `'sig_test'` bypasses** — while leaving `RazorpayPaymentAdapter` untouched for legacy EDP `payment-integration.spec.ts` compatibility).
  - **Webhook (`handleWebhook` + `settlePaymentSuccess`):** Strict `crypto.timingSafeEqual` against `RAZORPAY_WEBHOOK_SECRET`, DB order binding check (`gateway_order_id` -> `application_id` & `payment_type`), persistent DB idempotency, and atomic `$transaction` updating `rms_payments`, `rms_applications.status = 'payment_successful'` (for `application_fee`), or `rms_appointment_letters.onboarding_payment_status = 'completed'` (for `onboarding_fee`).
- **Frontend Caller Sync (`src/careers/lib/api.ts`, `Payments.tsx`, `Step4Confirmation.tsx`, `AppointmentLetters.tsx`):**
  - Added shared `getCandidatePaymentAuthHeaders()` in `api.ts` and updated all 3 callers (`Payments.tsx`, `Step4Confirmation.tsx`, `AppointmentLetters.tsx`) to fail closed before calling backend if `Authorization` session token is missing, refresh headers for `/verify`, and pass accurate `paymentType` (`'onboarding_fee'` when `app.status === 'onboarding_pending'` in `Payments.tsx`).

---

## 2. Security & Contract Test Evidence

- **`backend/` Targeted TypeScript (`tsc --noEmit -p scratch/tsconfig.backend-phase3.json`):** **`exit 0`** (`0` errors across controller, service, guard, decorator, module, and test spec; uses existing `project/backend/node_modules` types with zero package installs).
- **`backend/test/rms-payment-security.spec.ts` (Jest):** Executed — verifies JWT expiry/bad-sig/`alg` enforcement, cross-candidate ownership rejection on both `/orders` & `/verify`, ignored spoofed `candidateId`, authoritative DB fees, `sig_test` rejection on both `/verify` & `/webhooks`, `onboarding_fee` atomic settlement, persistent webhook replay idempotency, and DB disconnect/write fail-closed behavior.
- **`src/careers/portal/__tests__/paymentApiSecurityContract.test.mjs` (`node --test`):** **4/4 PASS (`exit 0`)**.
