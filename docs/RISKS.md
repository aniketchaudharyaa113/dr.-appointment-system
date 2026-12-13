# Risk Analysis & Mitigation Matrix (Top 15 Production Risks)

This document details the top 15 critical failure modes identified for the MediBook platform, along with the precise mitigation mechanism engineered into the system and the automated test that proves its correctness.

---

## Risk Matrix Summary

| # | Risk Description | Severity | Mitigation Strategy | Proof Test |
| :- | :--- | :--- | :--- | :--- |
| **1** | **Concurrent Double-Booking** | Critical | Partial Unique Index on `(doctor_id, slot_time)` (`PENDING_PAYMENT`, `CONFIRMED`, `IN_PROGRESS`) + Redis hold lock | `apps/api/test/slice1-booking-race.spec.ts` |
| **2** | **Duplicate Charge / Double Payment** | Critical | Idempotency keys (`checkout_idempotency_keys`) + DB unique constraints | `apps/api/test/ws1-payments-integrity.spec.ts` |
| **3** | **Webhook Replay Attack / Flood** | High | Raw HMAC-SHA256 signature check + `UNIQUE(provider_event_id)` in `payment_events` | `apps/api/test/slice1-payments-webhook.spec.ts` |
| **4** | **Late Payment After Slot Loss** | High | Atomic slot lock check during webhook capture; auto-refund if slot taken | `apps/api/test/slice1-payments-webhook.spec.ts` & `apps/api/test/p0-payments-hardening.spec.ts` |
| **5** | **Double-Entry Ledger Imbalance** | Critical | Strict transactional double-entry ledger where debit sum = credit sum | `apps/api/test/slice1-payments-webhook.spec.ts` |
| **6** | **Unauthenticated / Unauthorized Video Access** | Critical | Server-minted LiveKit tokens with participant check & consultation join window (-10m to +duration+30m) | `apps/api/test/slice3-realtime-consultation.spec.ts` & `apps/api/test/p1-consultation-guard.spec.ts` |
| **7** | **Socket Data Leakage Between Users** | High | JWT handshake auth; rooms scoped strictly to authorized `consult:<id>` / `ambulance:<id>` | `apps/api/test/slice3-realtime-consultation.spec.ts` & `apps/api/test/slice4-ambulance.spec.ts` |
| **8** | **PHI Leakage in Audit Trails / Logs** | High | Pino redaction serializers + `PHI_CLINICAL_SUMMARY_READ` & clinical audit entries | `apps/api/test/mvc-clinical-admin.spec.ts` & `apps/api/test/ws2-consultation-clinical.spec.ts` |
| **9** | **AI Hallucination in Clinical Advice** | High | Hybrid `pgvector` HNSW + `tsvector` RRF RAG pipeline with threshold-based abstention and citations | `services/ai/evals/test_evals.py` |
| **10** | **Emergency Misclassification (False Negative)** | Critical | Deterministic emergency rule net + LogisticRegression classifier before LLM generation | `services/ai/evals/test_evals.py` |
| **11** | **AI Agent Privilege Escalation** | High | Forwarding user JWT to API + copilot appointment ownership validation & `X-Internal-Token` | `apps/api/test/ai-gateway.spec.ts` & `apps/api/test/ws5-ai-infra-hardening.spec.ts` |
| **12** | **Ambulance Split-Brain Dispatch Race** | High | Conditional SQL `updateMany` (`status: 'OFFERED'`) + active-trip partial unique index | `apps/api/test/slice4-ambulance.spec.ts` |
| **13** | **Stale Ambulance Driver Telemetry** | Medium | Redis heartbeat TTL + GEO index eviction + jump distance guard | `apps/api/test/slice4-ambulance.spec.ts` |
| **14** | **Doctor Leave Orphaning Existing Bookings** | High | Leave dry-run conflict preview + `LIVE` call protection + cascade cancel with 100% refunds | `apps/api/test/slice1-identity-leave-waitlist.spec.ts` |
| **15** | **Database / Redis Network Partition (Dual-Write Loss)** | Critical | Transactional Outbox pattern (`outbox_events` + `FOR UPDATE SKIP LOCKED`) with post-commit BullMQ enqueue | `apps/worker/test/worker.spec.ts` |

---

## Detailed Risk Mitigations & Test Specifications

### Risk 1: Concurrent Double-Booking
- **Failure Mode**: Two patients submit booking requests for the exact same doctor and slot at the exact same millisecond. Both requests pass application validation and commit to the database.
- **Engineered Mitigation**: 
  1. Temporary Redis distributed hold lease `SET hold:{doctorId}:{slotIso} {token}:{patientId} NX EX 600` (with ownership-verified compare-and-delete Lua script).
  2. Database-level partial unique index: `CREATE UNIQUE INDEX idx_appointments_doctor_slot_active ON appointments(doctor_id, slot_time) WHERE status IN ('PENDING_PAYMENT', 'CONFIRMED', 'IN_PROGRESS');` (migrations `0_init` & `14_active_slot_index_in_progress`).
  3. Terminal statuses (`CANCELLED`, `COMPLETED`, `NO_SHOW`, `REFUNDED`) are excluded from the index, allowing immediate rebooking.
- **Proof Test (`apps/api/test/slice1-booking-race.spec.ts`)**:
  Fires 50 simultaneous parallel HTTP booking requests for the same slot, verifies `IN_PROGRESS` visits stay protected from double-booking, and asserts only 1 succeeds (`201`) while conflicts return `409`.

---

### Risk 2: Duplicate Charge / Double Payment
- **Failure Mode**: Network jitter causes the browser to send two order creation requests, generating multiple gateway payment links for a single checkout session.
- **Engineered Mitigation**:
  Each checkout request requires an `idempotency-key` header (UUID). The API checks `idempotency_keys` table using a transaction. If the key exists, it returns the cached order response without calling Razorpay again.
- **Proof Test (`apps/api/test/ws1-payments-integrity.spec.ts`)**:
  Executes concurrent checkout requests sharing idempotency keys, verifies `pending_*` recovery and failure status isolation, and asserts provider order idempotency.

---

### Risk 3: Webhook Replay Attack / Flood
- **Failure Mode**: An attacker intercepts a legitimate Razorpay `payment.captured` webhook and replays it 100 times to artificially credit doctor balances or trigger duplicate ledger postings.
- **Engineered Mitigation**:
  1. Fastify raw-body HMAC-SHA256 signature verification matches `X-Razorpay-Signature`.
  2. Webhook payload is inserted into `payment_events` with a `UNIQUE(provider_event_id)` constraint.
  3. If duplicate, the query triggers an `ON CONFLICT DO NOTHING` and returns HTTP 200 immediately without enqueuing processing jobs.
- **Proof Test (`apps/api/test/slice1-payments-webhook.spec.ts`)**:
  Fires the same signed webhook payload 10 times concurrently. Asserts that the payment is updated once, exactly one set of ledger entries is written, and all 10 calls return HTTP 200.

---

### Risk 4: Late Payment After Slot Loss
- **Failure Mode**: Patient A initiates checkout for 10:00 AM slot. Patient A waits 15 minutes before paying in Razorpay. In the meantime, the 10-minute hold expires and Patient B books and pays for the slot. When Patient A's webhook finally arrives, Patient B's appointment is overwritten or Patient A loses money without an appointment.
- **Engineered Mitigation**:
  When the worker processes `payment.captured`, it acquires a row lock on the slot. If the slot is already confirmed by another patient, the system updates Patient A's payment status to `REFUNDED` and immediately enqueues a full automated refund job to the payment gateway.
- **Proof Test (`apps/api/test/p0-payments-hardening.spec.ts` & `apps/api/test/slice1-payments-webhook.spec.ts`)**:
  Simulates late captured webhook arriving after hold/slot loss and verifies automated full refund record creation while preserving the confirmed winner.

---

### Risk 5: Double-Entry Ledger Imbalance
- **Failure Mode**: Software bug or partial database write records patient payment but fails to record escrow debit, causing financial discrepancies in platform accounting.
- **Engineered Mitigation**:
  All financial operations write balanced debit and credit entries inside an atomic database transaction. An integrity check asserts: `SELECT SUM(amount_paise) FROM ledger_entries WHERE transaction_id = $1` must equal zero (where debits are positive and credits are negative).
- **Proof Test (`apps/api/test/slice1-payments-webhook.spec.ts` & `apps/api/test/ws2-consultation-clinical.spec.ts`)**:
  Executes payment settlement and refund cycles, asserting zero-sum ledger balances across all double-entry postings.

---

### Risk 6: Unauthenticated / Unauthorized Video Access
- **Failure Mode**: Malicious user guesses a consultation room name or UUID and joins the WebRTC media feed of another patient's private consultation.
- **Engineered Mitigation**:
  1. LiveKit room names use internal unguessable tokens.
  2. The LiveKit access token is minted exclusively by NestJS API via `LiveKitService`.
  3. The API checks: (a) user is verified patient or doctor of that appointment, and (b) current time is within `slot_time - 10 min` and `slot_time + slotDurationMinutes + 30 min grace` (`getConsultationJoinWindow`). Doctor session end also supports completing confirmed chat/in-clinic visits cleanly.
- **Proof Test (`apps/api/test/slice3-realtime-consultation.spec.ts` & `apps/api/test/p1-consultation-guard.spec.ts`)**:
  Verifies non-participants receive 403 Forbidden, out-of-window token mints are rejected, and valid participants within the join window succeed.

---

### Risk 7: Socket Data Leakage Between Users
- **Failure Mode**: A WebSocket client listens to global broadcast channels and receives private chat messages or ambulance telemetry intended for another user.
- **Engineered Mitigation**:
  Every Socket.IO connection authenticates via JWT in the connection handshake. Client sockets are strictly restricted to join rooms explicitly authorized for their User ID: `user:<id>` and `consult:<appointmentId>`.
- **Proof Test (`apps/api/test/slice3-realtime-consultation.spec.ts` & `apps/api/test/slice4-ambulance.spec.ts`)**:
  Verifies multi-instance Redis Socket.IO isolation where unauthorized clients are rejected from joining another user's consultation or ambulance tracking room.

---

### Risk 8: PHI Leakage in Audit Trails / Logs
- **Failure Mode**: Clinical diagnoses, patient symptoms, or authentication tokens are logged in plain text in production log aggregators.
- **Engineered Mitigation**:
  Pino logger configured with strict redaction paths: `req.headers.authorization`, `req.headers.cookie`, `password`, `medicines`, `diagnosis`, and `credit_card`. Explicit access to clinical records is logged in an encrypted `audit_logs` table.
- **Proof Test (`apps/api/test/mvc-clinical-admin.spec.ts` & `apps/api/test/ws2-consultation-clinical.spec.ts`)**:
  Verifies PHI read auditing (`PHI_CLINICAL_SUMMARY_READ`) and transactional audit trail integrity.

---

### Risk 9: AI Hallucination in Clinical Advice
- **Failure Mode**: AI Assistant invents incorrect medication dosages or false medical claims when answering patient inquiries.
- **Engineered Mitigation**:
  1. RAG pipeline grounds answers strictly in verified corpus chunks.
  2. Embeddings generated via pgvector; similarity score threshold enforced. If retrieval confidence is low, the model returns a standard fallback: *"I cannot find reliable clinical information on this topic. Please consult a licensed medical professional."*
  3. Every claim requires source citation chips `[Source: Doc Name, §X]`.
- **Proof Test (`services/ai/evals/test_evals.py`)**:
  Verifies out-of-domain queries abstain and in-corpus clinical queries return grounded citations.

---

### Risk 10: Emergency Misclassification (False Negative)
- **Failure Mode**: A patient with symptoms of an acute myocardial infarction or stroke asks the AI assistant a question; the LLM enters a verbose chat dialogue instead of directing immediate emergency care.
- **Engineered Mitigation**:
  A deterministic rule-based matcher + high-sensitivity classifier executes **before** any generative LLM pipeline. If red-flag symptoms are present (chest pain, numbness in arm, severe hemorrhage, respiratory arrest), generative processing is aborted and an immediate emergency response card is returned with click-to-call 112 and ambulance dispatch CTA.
- **Proof Test (`services/ai/evals/test_evals.py`)**:
  Evaluates the clinical triage classifier + emergency safety net and verifies emergency recall on test inputs.

---

### Risk 11: AI Agent Privilege Escalation
- **Failure Mode**: The AI booking agent is tricked via prompt injection into booking an appointment on behalf of another user or booking without holding funds.
- **Engineered Mitigation**:
  When the AI agent invokes tool calls (e.g. `holdSlot`, `createOrder`), it forwards the end-user's authenticated Bearer token. The API validates all authorizations as if the user clicked the button directly.
- **Proof Test (`apps/api/test/ai-gateway.spec.ts` & `apps/api/test/ws5-ai-infra-hardening.spec.ts`)**:
  Verifies internal service token checks, PII scrubbing, and copilot appointment ownership enforcement (Doctor B rejected with 403 for Doctor A's appointment).

---

### Risk 12: Ambulance Split-Brain Dispatch Race
- **Failure Mode**: Two nearby drivers click "Accept Dispatch" at the exact same moment. Both believe they have been assigned to the emergency.
- **Engineered Mitigation**:
  Ambulance acceptance executes an atomic update (`WHERE id = $1 AND status = 'OFFERED' AND driver_id = $2`), backed by partial unique indexes enforcing one active request per patient and one active trip per driver (`15_ambulance_driver_active_index`), linear status transitions (`ACCEPTED -> EN_ROUTE -> ARRIVED -> COMPLETED`), and telemetry distance-jump guards.
- **Proof Test (`apps/api/test/slice4-ambulance.spec.ts`)**:
  Launches 10 parallel accept requests and tests active-trip concurrency, illegal status jumps, and telemetry jump rejection.

---

### Risk 13: Stale Ambulance Driver Telemetry
- **Failure Mode**: A driver's phone runs out of battery or loses network while online. The system continues to offer emergencies to this phantom driver, delaying patient rescue.
- **Engineered Mitigation**:
  Driver location is held in Redis with an expiring heartbeat TTL (15 seconds). If no location ping is received within 15 seconds, a Redis key-expiration hook removes the driver from the active `drivers:locations` GEO index.
- **Proof Test (`apps/api/test/slice4-ambulance.spec.ts`)**:
  Registers active/stale driver heartbeats, tests lazy eviction on stale units, and verifies online unit queries.

---

### Risk 14: Doctor Leave Orphaning Existing Bookings
- **Failure Mode**: A doctor books a week of emergency leave on dates where 25 patients already have confirmed appointments. The appointments remain active without the doctor being present.
- **Engineered Mitigation**:
  Applying for leave executes a dry-run check displaying impacted appointments. Upon confirmation, it executes a cascading cancellation transaction: marks appointments `CANCELLED_BY_DOCTOR`, issues full 100% refunds, notifies patients via SMS/Email, and records audit logs.
- **Proof Test (`apps/api/test/slice1-identity-leave-waitlist.spec.ts`)**:
  Creates confirmed appointments, blocks leave mid-call while `LIVE`, cascades offline cancellations to `CANCELLED`, and queues 100% refunds + patient notifications.

---

### Risk 15: Database / Redis Network Partition (Dual-Write Loss)
- **Failure Mode**: Application successfully saves an appointment to PostgreSQL, but the server crashes before sending the job to Redis/BullMQ. The appointment is saved, but the patient never receives an email, calendar invite, or SMS confirmation.
- **Engineered Mitigation**:
  Transactional Outbox pattern (`outbox_events`) plus two-phase relay (`pollAndPublishOutbox`): marks `FOR UPDATE SKIP LOCKED` rows `PUBLISHED` inside the DB transaction, publishes to BullMQ strictly after transaction commit, and reverts unpublished IDs to `PENDING` if Redis fails.
- **Proof Test (`apps/worker/test/worker.spec.ts`)**:
  Tests Redis outage recovery, post-commit BullMQ enqueue, crash/stalled-lock recovery, idempotent Razorpay refund lookup, and DLQ routing.
