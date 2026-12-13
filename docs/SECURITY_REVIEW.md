# MediBook Security Architecture & OWASP Top 10 Review

This document provides a comprehensive security review of the rebuilt MediBook telehealth and EMS platform, mapping the OWASP Top 10 (2021) risks directly to our architectural controls, code implementations, and automated verification suites.

---

## OWASP Top 10 Mapping & Verification

### A01: Broken Access Control
- **Risk:** Patients accessing other patients' medical records, doctors viewing unassigned consultations, or users impersonating administrative roles.
- **Implementation & Mitigations:**
  - Role-Based Access Control (`RolesGuard` in `apps/api/src/modules/identity/guards/roles.guard.ts`) enforcing `PATIENT | DOCTOR | ADMIN | DRIVER`.
  - Scoped data access: Database queries filter by `user.id` or verified `appointment.patient_id` / `appointment.doctor_id`.
  - Room isolation in WebSockets (`ConsultationGateway` and `AmbulanceGateway`): users are verified against the specific appointment or emergency request before being allowed to join room `consult:<id>` or `ambulance:<id>`.
- **Proof Tests:**
  - `apps/api/test/rbac.spec.ts` (verifies role guard enforcement across `PATIENT`, `DOCTOR`, `ADMIN`, `DRIVER`)
  - `apps/api/test/slice4-ambulance.spec.ts` (verifies `/ambulance` socket room isolation & live tracking authorization)
  - `apps/api/test/slice3-realtime-consultation.spec.ts`, `apps/api/test/p1-consultation-guard.spec.ts`, and `apps/api/test/ws2-consultation-clinical.spec.ts` (verify non-participants cannot mint LiveKit tokens, mark messages read, or mutate sessions)

---

### A02: Cryptographic Failures
- **Risk:** Plaintext credential exposure, weak hashing, leaked JWT secrets, unencrypted PHI in transit.
- **Implementation & Mitigations:**
  - Password hashing via **Argon2id** (`argon2.hash` with memoryCost=65536, timeCost=3, parallelism=4).
  - Short-lived Access JWTs (15 minutes).
  - Rotating Refresh Tokens: SHA-256 hashed in database, transmitted via `httpOnly`, `Secure`, `SameSite=Strict` cookies. If a revoked or reused refresh token is presented, theft detection invalidates the entire token family.
  - MinIO Presigned URLs with 15-minute TTL, restricted to verified MIME types (`application/pdf`, `image/jpeg`, `image/png`) and 10MB max size.
  - TLS encryption across all services; HTTPS and WSS enforced in Nginx.
- **Proof Tests:**
  - `apps/api/test/p0-security-auth-leave.spec.ts` & `apps/api/test/ws4-auth-privacy.spec.ts` (verify refresh rotation reuse vs expired token handling, password reset/email verification gating, and private field stripping)
  - `apps/api/test/slice3-realtime-consultation.spec.ts` (verifies MinIO presigned MIME type, size bounds, and attachment verification)

---

### A03: Injection (SQL, NoSQL, Command)
- **Risk:** SQL injection through doctor searches or financial transactions.
- **Implementation & Mitigations:**
  - **Prisma ORM** uses parameterized queries for all operations.
  - Raw SQL queries (e.g. `pg_trgm` similarity search and `FOR UPDATE SKIP LOCKED`) utilize strictly parameterized tagged template literals (`Prisma.sql` and `$queryRaw`).
  - Strict input validation via NestJS Zod validation pipes (`ZodValidationPipe`) rejecting unvalidated inputs before hitting controllers.
- **Proof Tests:**
  - `apps/api/test/env.spec.ts` and automated Zod pipe validation tests.

---

### A04: Insecure Design & Financial Concurrency
- **Risk:** Double-booking appointments, double-charging credit cards, claiming ambulances concurrently, orphan bookings.
- **Implementation & Mitigations:**
  - **Zero Double-Booking:** PostgreSQL partial unique index `UNIQUE(doctor_id, slot_time) WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS')` (`0_init` + `14_active_slot_index_in_progress`), backed by Redis `hold:{doctor}:{slot}` (`{token}:{patient}`) ownership verification.
  - **Double-Entry Ledger:** Integer paise financial transactions where `SUM(debits) === SUM(credits)` strictly maintained.
  - **Atomic Claims:** Ambulance accept uses atomic conditional updates (`updateMany` with `status: 'OFFERED'`) plus partial unique indexes limiting active requests per patient and active trips per driver (`12_auth_privacy_ambulance` + `15_ambulance_driver_active_index`), guaranteeing 1 winning driver.
  - **Leave Cascade:** Doctor leaves trigger dry-run conflict evaluations, block mid-call leave during `LIVE` consultations, and trigger automated 100% refunds without silent orphan states.
- **Proof Tests:**
  - `apps/api/test/slice1-booking-race.spec.ts` & `apps/api/test/ws3-scheduling-waitlist.spec.ts` (50 parallel booking race, `IN_PROGRESS` slot uniqueness, and 100-booking ref counter test)
  - `apps/api/test/slice4-ambulance.spec.ts` (10 drivers concurrently accepting emergency request & single-active-trip constraints)
  - `apps/api/test/slice1-payments-webhook.spec.ts` & `apps/api/test/ws1-payments-integrity.spec.ts` (10x webhook replay flood & zero-sum ledger invariant)

---

### A05: Security Misconfiguration
- **Risk:** Default credentials, debug endpoints exposed in production, missing security headers.
- **Implementation & Mitigations:**
  - Startup environment schema validation with Zod (`apps/api/src/common/config/env.schema.ts`), failing immediately on startup if secrets or required keys are missing or if `PAYMENT_PROVIDER=FAKE`/`STRIPE`, `ENABLE_DEV_ENDPOINTS=true`, or missing `AI_INTERNAL_TOKEN` are used in production.
  - Multi-stage Dockerfiles with non-root users (`USER nestjs -u 1001`, `USER nextjs -u 1001`, `USER appuser -u 1001`).
  - Production Nginx headers: Content-Security-Policy (CSP allowing checkout.razorpay.com and MINIO_PUBLIC_URL without `unsafe-eval`), X-Frame-Options (SAMEORIGIN), X-Content-Type-Options (nosniff), Referrer-Policy, and HTTPS/HSTS config.

---

### A06: Vulnerable and Outdated Components
- **Risk:** Known CVEs in dependencies.
- **Implementation & Mitigations:**
  - Strict dependency pin via `pnpm-lock.yaml`.
  - Verified package provenance via `pnpm.onlyBuiltDependencies`.
  - Monorepo dependencies managed with automated build script approvals.

---

### A07: Identification and Authentication Failures
- **Risk:** Brute-force credential attacks, credential stuffing, session fixation.
- **Implementation & Mitigations:**
  - Redis-backed rate limiting on `/api/auth/login` and `/api/auth/register` (throttled by IP + email and per-account failed-login lockout, failing closed when Redis is unavailable).
  - Nginx rate-limiting zone: `zone=auth_limit:10m rate=5r/s burst=10 nodelay`.
  - Access token revocation lists and rotating refresh tokens.
- **Proof Tests:**
  - `apps/api/test/rate-limit.spec.ts` & `apps/api/test/ws4-auth-privacy.spec.ts` (verify brute-force lockouts & fail-closed auth limiters)

---

### A08: Software and Data Integrity Failures
- **Risk:** Spoofed payment webhooks, tampered prescriptions, modified clinical records.
- **Implementation & Mitigations:**
  - Payment Webhook Inbox: Raw body HMAC-SHA256 signature verification (`X-Razorpay-Signature`) before processing. Invalid signatures rejected with HTTP 400.
  - Immutable Prescriptions: Once an appointment is marked `COMPLETED`, prescriptions are versioned (`PrescriptionVersion`), digitally signed, and cannot be modified in place. Edits create new immutable version records.
- **Proof Tests:**
  - `apps/api/test/p0-payments-hardening.spec.ts` & `apps/api/test/ws1-payments-integrity.spec.ts` (tampered webhook signatures rejected & amount/currency mismatch handling)
  - `apps/api/test/p1-prescription-concurrency-notification.spec.ts` & `apps/api/test/ws2-consultation-clinical.spec.ts` (immutable version lineage & clinical audit)

---

### A09: Security Logging and Monitoring Failures
- **Risk:** Undetected data exfiltration, unlogged medical record reads (HIPAA / DISHA non-compliance).
- **Implementation & Mitigations:**
  - Pino structured JSON logging with correlation IDs (`x-request-id`) injected into every request and error context.
  - **Immutable Audit Logging Service:** All state-changing mutations and **PHI reads** (prescriptions, consultation chat transcripts) write audit entries to the database with user ID, IP address, and resource metadata.
  - Prometheus `/metrics` endpoint protected by optional `METRICS_TOKEN` (`Authorization: Bearer` / `x-metrics-token`) or loopback/RFC1918 internal network ACL in `MetricsController` (and blocked in Nginx public ingress).
- **Proof Tests:**
  - `apps/api/test/metrics.spec.ts` (Prometheus exposition & external IP / token ACL checks)
  - `apps/api/test/mvc-clinical-admin.spec.ts` (verifies `PHI_CLINICAL_SUMMARY_READ` and admin audit logs)

---

### A10: Server-Side Request Forgery (SSRF) & Service-to-Service Auth
- **Risk:** AI service or webhook client making requests to arbitrary internal addresses, or direct bypass of role checks by reaching backend microservices.
- **Implementation & Mitigations:**
  - Outgoing HTTP clients (AI Gateway, Razorpay client) connect strictly to validated upstream URLs (`AI_SERVICE_URL`, Razorpay/Fake gateways).
  - Fast-fail circuit breaker in `AiClientService` opens on upstream timeout/5xx errors, preventing cascading thread/connection exhaustion, while Indian phone/Aadhaar PII regexes enforce digit word-boundaries (`(?<!\d)` / `(?!\d)`).
  - FastAPI AI service enforces constant-time `X-Internal-Token` authentication (`hmac.compare_digest`), rejects non-`DOCTOR` callers on `/copilot/draft-note`, scrubs chat transcripts before upstream inference, and is isolated to internal Docker networks (`expose: ["8000"]`).
  - Strict boolean environment parsing (`strictBooleanEnv` rejecting `ENABLE_DEV_ENDPOINTS="false"` -> `false`), non-admin driver coordinates redaction on `/ambulance/drivers/online`, `ESCAPE '!'` LIKE wildcard neutralization in `DoctorService`, and `ConsultationAttachment.isVerified` checks on chat attachments.
- **Proof Tests:**
  - `apps/api/test/ws4-auth-privacy.spec.ts`, `apps/api/test/ws5-ai-infra-hardening.spec.ts`, `apps/api/test/ws6-performance-search.spec.ts`, and `services/ai/evals/test_evals.py`.
