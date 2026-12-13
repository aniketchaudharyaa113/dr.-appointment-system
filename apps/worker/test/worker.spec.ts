import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { GenericContainer, Wait } from 'testcontainers';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import pino from 'pino';
import { execSync } from 'child_process';
import * as path from 'path';
import { randomUUID } from 'crypto';
import { createMailer, type Mailer } from '../src/mailer.js';
import { pollAndPublishOutbox } from '../src/outbox-relay.js';
import { WorkerEngine } from '../src/worker-engine.js';

const logger = pino({ level: 'silent' });

async function waitUntil(
  fn: () => Promise<boolean>,
  timeoutMs = 15000,
  intervalMs = 150,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for condition`);
}

describe('Slice 2: Real Outbox Relay, BullMQ Workers, Mailpit, Reminders, Crash Recovery & DLQ', () => {
  let pgContainer: any;
  let redisContainer: any;
  let mailpitContainer: any;

  let databaseUrl: string;
  let redisUrl: string;
  let mailpitApiUrl: string;
  let smtpHost: string;
  let smtpPort: number;

  let prisma: PrismaClient;
  let redisClient: Redis;
  let mailer: Mailer;

  beforeAll(async () => {
    pgContainer = await new GenericContainer('pgvector/pgvector:pg16')
      .withEnvironment({
        POSTGRES_USER: 'postgres',
        POSTGRES_PASSWORD: 'postgrespassword',
        POSTGRES_DB: 'medibook_worker_test',
      })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forListeningPorts())
      .start();

    redisContainer = await new GenericContainer('redis:7-alpine')
      .withExposedPorts(6379)
      .withWaitStrategy(Wait.forListeningPorts())
      .start();

    mailpitContainer = await new GenericContainer('axllent/mailpit:latest')
      .withExposedPorts(1025, 8025)
      .withWaitStrategy(Wait.forListeningPorts())
      .start();

    databaseUrl = `postgresql://postgres:postgrespassword@${pgContainer.getHost()}:${pgContainer.getMappedPort(5432)}/medibook_worker_test?schema=public`;
    redisUrl = `redis://${redisContainer.getHost()}:${redisContainer.getMappedPort(6379)}`;
    smtpHost = mailpitContainer.getHost();
    smtpPort = mailpitContainer.getMappedPort(1025);
    mailpitApiUrl = `http://${mailpitContainer.getHost()}:${mailpitContainer.getMappedPort(8025)}/api/v1`;

    const apiDir = path.resolve(__dirname, '../../api');
    execSync('npx prisma migrate deploy', {
      cwd: apiDir,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: 'inherit',
    });

    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();
    redisClient = new Redis(redisUrl, { maxRetriesPerRequest: null });
    mailer = createMailer({ host: smtpHost, port: smtpPort });
  });

  afterAll(async () => {
    await mailer?.close();
    await redisClient?.quit();
    await prisma?.$disconnect();
    await Promise.allSettled([
      pgContainer?.stop(),
      redisContainer?.stop(),
      mailpitContainer?.stop(),
    ]);
  });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`
      TRUNCATE TABLE notifications, outbox_events, appointments, doctors, users RESTART IDENTITY CASCADE;
    `);
    await redisClient.flushall();
    await fetch(`${mailpitApiUrl}/messages`, { method: 'DELETE' });
  });

  async function seedAppointment(slotOffsetHours = 48) {
    const patient = await prisma.user.create({
      data: {
        email: `patient-${randomUUID().slice(0, 8)}@medibook.test`,
        passwordHash: 'hash',
        name: 'Anita Roy',
        role: 'PATIENT',
      },
    });
    const docUser = await prisma.user.create({
      data: {
        email: `doc-${randomUUID().slice(0, 8)}@medibook.test`,
        passwordHash: 'hash',
        name: 'Dr. Subhash Chandra',
        role: 'DOCTOR',
      },
    });
    const doctor = await prisma.doctor.create({
      data: {
        userId: docUser.id,
        specialty: 'Cardiology',
        consultationFeePaise: 80000,
        isVerified: true,
        verificationStatus: 'APPROVED',
      },
    });
    const slotTime = new Date(Date.now() + slotOffsetHours * 60 * 60 * 1000);
    const appt = await prisma.appointment.create({
      data: {
        bookingRef: `MB-20261128-${Math.floor(Math.random() * 900 + 100)}`,
        patientId: patient.id,
        doctorId: doctor.id,
        slotTime,
        consultationMode: 'VIDEO',
        status: 'CONFIRMED',
      },
    });
    return { patient, doctor, appt };
  }

  it('Outbox relay -> BullMQ (jobId=eventId) -> in-app Notification + Mailpit email + 24h/1h reminders + cancel cleanup', async () => {
    const { patient, doctor, appt } = await seedAppointment(48);
    const engine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      backoffDelayMs: 100,
    });

    try {
      const outbox = await prisma.outboxEvent.create({
        data: {
          aggregateType: 'APPOINTMENT',
          aggregateId: appt.id,
          eventType: 'APPOINTMENT_CONFIRMED',
          payload: { appointmentId: appt.id },
        },
      });

      const published = await engine.pollOutboxOnce();
      expect(published).toBe(1);

      // Verify outbox event finished processing (notifications, Mailpit, & reminders scheduled)
      await waitUntil(async () => {
        const row = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } });
        return row?.status === 'PROCESSED';
      });

      const notifs = await prisma.notification.findMany({ where: { userId: patient.id } });
      expect(notifs.length).toBeGreaterThanOrEqual(1);
      expect(notifs[0].type).toBe('APPOINTMENT_CONFIRMED');

      const docNotifs = await prisma.notification.findMany({ where: { userId: doctor.userId } });
      expect(docNotifs.length).toBeGreaterThanOrEqual(1);
      expect(docNotifs[0].type).toBe('APPOINTMENT_CONFIRMED');

      // Check Mailpit received the email
      const mpRes = await fetch(`${mailpitApiUrl}/messages`);
      const mpData = (await mpRes.json()) as { total: number; messages: Array<{ Subject: string; To: Array<{ Address: string }> }> };
      expect(mpData.total).toBeGreaterThanOrEqual(1);
      expect(mpData.messages.some((m) => m.To[0].Address === patient.email)).toBe(true);

      // Check 24h and 1h delayed jobs exist
      const rem24 = await engine.reminderQueue.getJob(`reminder-24h-${appt.id}`);
      const rem1 = await engine.reminderQueue.getJob(`reminder-1h-${appt.id}`);
      expect(rem24).toBeTruthy();
      expect(rem1).toBeTruthy();

      const processedOutbox = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } });
      expect(processedOutbox?.status).toBe('PROCESSED');

      // Now cancel appointment -> reminders must be cancelled!
      await prisma.appointment.update({
        where: { id: appt.id },
        data: { status: 'CANCELLED', cancellationReason: 'Patient cancelled' },
      });
      await prisma.outboxEvent.create({
        data: {
          aggregateType: 'APPOINTMENT',
          aggregateId: appt.id,
          eventType: 'AppointmentCancelled',
          payload: { appointmentId: appt.id, reason: 'Patient cancelled' },
        },
      });

      await engine.pollOutboxOnce();

      await waitUntil(async () => {
        const j24 = await engine.reminderQueue.getJob(`reminder-24h-${appt.id}`);
        const j1 = await engine.reminderQueue.getJob(`reminder-1h-${appt.id}`);
        return j24 === undefined && j1 === undefined;
      });
    } finally {
      await engine.close();
    }
  });

  it('Worker crash mid-job -> stalled lock recovered and retried by surviving worker', async () => {
    const { patient, appt } = await seedAppointment(48);

    await prisma.outboxEvent.create({
      data: {
        aggregateType: 'APPOINTMENT',
        aggregateId: appt.id,
        eventType: 'APPOINTMENT_CONFIRMED',
        payload: { appointmentId: appt.id },
      },
    });

    let crashedOnce = false;
    const crashingWorker = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      lockDurationMs: 1000,
      stalledIntervalMs: 250,
      onJobStart: async () => {
        if (!crashedOnce) {
          crashedOnce = true;
          // Force-drop Redis connection mid-job to simulate sudden SIGKILL worker crash
          crashingWorker.workerConnection.disconnect();
          // Hang longer than lockDuration so job stalls without completing
          await new Promise((r) => setTimeout(r, 3000));
        }
      },
    });

    await crashingWorker.pollOutboxOnce();
    await waitUntil(async () => crashedOnce, 5000, 50);

    // Boot surviving worker with short stalledInterval to recover stalled job
    const survivingWorker = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      lockDurationMs: 1000,
      stalledIntervalMs: 250,
    });

    try {
      await waitUntil(async () => {
        const count = await prisma.notification.count({ where: { userId: patient.id } });
        return count >= 1;
      }, 20000, 200);

      const notifs = await prisma.notification.findMany({ where: { userId: patient.id } });
      expect(notifs).toHaveLength(1);
      expect(notifs[0].type).toBe('APPOINTMENT_CONFIRMED');
    } finally {
      await crashingWorker.close(true);
      await survivingWorker.close();
    }
  });

  it('Redis down between DB commit and publish -> outbox stays PENDING and delivers once Redis recovers', async () => {
    const { patient, appt } = await seedAppointment(48);

    const outbox = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'APPOINTMENT',
        aggregateId: appt.id,
        eventType: 'APPOINTMENT_CONFIRMED',
        payload: { appointmentId: appt.id },
      },
    });

    // Simulate Redis outage (unreachable Redis client with fail-fast)
    const downRedis = new Redis('redis://127.0.0.1:59999', {
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null,
      lazyConnect: true,
    });
    const downQueue = new Queue('outbox-queue', { connection: downRedis });

    await expect(
      pollAndPublishOutbox(prisma, downQueue, logger, { batchSize: 10 }),
    ).rejects.toThrow();

    await downQueue.close();
    downRedis.disconnect();

    // Event MUST still be PENDING in Postgres
    const stillPending = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } });
    expect(stillPending?.status).toBe('PENDING');

    // Now Redis recovers -> WorkerEngine polls and delivers
    const engine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
    });

    try {
      const published = await engine.pollOutboxOnce();
      expect(published).toBe(1);

      await waitUntil(async () => {
        const count = await prisma.notification.count({ where: { userId: patient.id } });
        return count >= 1;
      });
    } finally {
      await engine.close();
    }
  });

  it('Poison job retries with exponential backoff and routes to DLQ after max attempts', async () => {
    const outbox = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'TEST',
        aggregateId: randomUUID(),
        eventType: 'POISON_JOB',
        payload: { poison: true },
      },
    });

    const engine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      maxAttempts: 3,
      backoffDelayMs: 100,
    });

    try {
      await engine.pollOutboxOnce();

      await waitUntil(async () => {
        const row = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } });
        return row?.status === 'DLQ';
      }, 15000, 150);

      const dlqJob = await engine.dlqQueue.getJob(`dlq-outbox-queue-${outbox.id}`);
      expect(dlqJob).toBeTruthy();
      expect(dlqJob?.data.originalJobId).toBe(outbox.id);
      expect(dlqJob?.data.failedReason).toContain('Simulated poison job failure');
    } finally {
      await engine.close();
    }
  });

  it('P0-3: Refund dispatch calls provider idempotently, notifies on success, and marks FAILED on exhaustion', async () => {
    const { patient, appt } = await seedAppointment(72);

    const payment = await prisma.payment.create({
      data: {
        appointmentId: appt.id,
        provider: 'RAZORPAY',
        providerOrderId: `order_${randomUUID().slice(0, 8)}`,
        providerPaymentId: `pay_${randomUUID().slice(0, 8)}`,
        amountPaise: 60000,
        status: 'REFUNDED',
        idempotencyKey: randomUUID(),
      },
    });

    const failingRefund = await prisma.refund.create({
      data: {
        paymentId: payment.id,
        amountPaise: 60000,
        reason: 'Provider down test',
        status: 'PENDING',
      },
    });

    const failOutbox = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'PAYMENT',
        aggregateId: payment.id,
        eventType: 'PAYMENT_REFUND_REQUESTED',
        payload: { refundId: failingRefund.id },
      },
    });

    let failCalls = 0;
    const failEngine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      maxAttempts: 2,
      backoffDelayMs: 50,
      refundExecutor: async () => {
        failCalls++;
        throw new Error('Razorpay 502 Bad Gateway');
      },
    });

    try {
      await failEngine.pollOutboxOnce();
      await waitUntil(async () => {
        const r = await prisma.refund.findUnique({ where: { id: failingRefund.id } });
        return r?.status === 'FAILED';
      }, 15000, 150);

      expect(failCalls).toBe(2);
      const outboxRow = await prisma.outboxEvent.findUnique({ where: { id: failOutbox.id } });
      expect(outboxRow?.status).toBe('DLQ');
      const prematureNotifs = await prisma.notification.count({
        where: { userId: patient.id, type: 'PAYMENT_REFUNDED' },
      });
      expect(prematureNotifs).toBe(0);
    } finally {
      await failEngine.close();
    }

    // Now test successful provider call -> PROCESSED + PAYMENT_REFUNDED notification
    const okRefund = await prisma.refund.create({
      data: {
        paymentId: payment.id,
        amountPaise: 60000,
        reason: 'Approved refund',
        status: 'PENDING',
      },
    });

    await prisma.outboxEvent.create({
      data: {
        aggregateType: 'PAYMENT',
        aggregateId: payment.id,
        eventType: 'PAYMENT_REFUND_REQUESTED',
        payload: { refundId: okRefund.id },
      },
    });

    const okEngine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      refundExecutor: async () => ({
        providerRefundId: 'rfnd_razorpay_real_999',
        status: 'PROCESSED',
      }),
    });

    try {
      await okEngine.pollOutboxOnce();
      await waitUntil(async () => {
        const r = await prisma.refund.findUnique({ where: { id: okRefund.id } });
        return r?.status === 'PROCESSED';
      }, 15000, 150);

      const updated = await prisma.refund.findUnique({ where: { id: okRefund.id } });
      expect(updated?.providerRefundId).toBe('rfnd_razorpay_real_999');

      const notifCount = await prisma.notification.count({
        where: { userId: patient.id, type: 'PAYMENT_REFUNDED' },
      });
      expect(notifCount).toBe(1);
    } finally {
      await okEngine.close();
    }
  });

  it('B28: fault-isolated expiry sweep continues refresh token and outbox cleanup even if waitlist sweep fails', async () => {
    const user = await prisma.user.create({
      data: {
        email: `b28-worker-${randomUUID()}@medibook.test`,
        name: 'Expiry User',
        passwordHash: 'hash',
        role: 'PATIENT',
      },
    });

    const expiredToken = await prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: `expired-${randomUUID()}`,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });

    const oldProcessed = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'APPOINTMENT',
        aggregateId: randomUUID(),
        eventType: 'OLD_EVENT',
        payload: {},
        status: 'PROCESSED',
        createdAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000),
      },
    });

    const engine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
    });

    const origQueryRaw = prisma.$queryRaw.bind(prisma);
    (prisma as any).$queryRaw = (strings: TemplateStringsArray, ...values: any[]) => {
      if (strings.join(' ').includes('UPDATE waitlists')) {
        return Promise.reject(new Error('Simulated waitlist query outage'));
      }
      return origQueryRaw(strings, ...values);
    };

    try {
      await expect(
        (engine as any).processExpiryJob({ data: { expiryMinutes: 15, retentionDays: 14 } }),
      ).rejects.toThrow(/Simulated waitlist query outage/);

      expect(engine.getExpiryMetrics()).toEqual({
        total: 1,
        byStep: { expire_waitlist: 1 },
      });

      const tokenStillExists = await prisma.refreshToken.findUnique({ where: { id: expiredToken.id } });
      expect(tokenStillExists).toBeNull();

      const outboxStillExists = await prisma.outboxEvent.findUnique({ where: { id: oldProcessed.id } });
      expect(outboxStillExists).toBeNull();
    } finally {
      (prisma as any).$queryRaw = origQueryRaw;
      await engine.close();
    }
  });

  it('P2: outbox relay publishes to BullMQ only after DB transaction commits (rollback never steals jobId)', async () => {
    const { appt } = await seedAppointment(48);
    const outbox = await prisma.outboxEvent.create({
      data: {
        aggregateType: 'APPOINTMENT',
        aggregateId: appt.id,
        eventType: 'APPOINTMENT_CONFIRMED',
        payload: { appointmentId: appt.id },
      },
    });

    const addStatusesSeen: string[] = [];
    const fakeQueue = {
      add: async (_name: string, _data: any) => {
        // Query outside any tx: must already see PUBLISHED committed in Postgres!
        const rowNow = await prisma.outboxEvent.findUnique({ where: { id: outbox.id } });
        addStatusesSeen.push(rowNow?.status ?? 'MISSING');
      },
    } as unknown as Queue;

    const count = await pollAndPublishOutbox(prisma, fakeQueue, logger, { batchSize: 10 });
    expect(count).toBe(1);
    expect(addStatusesSeen).toEqual(['PUBLISHED']);
  });

  it('P1-14: keeps IN_FLIGHT on timeout and reconciles existing provider refund via lookup before re-POSTing', async () => {
    const { appt: appointment } = await seedAppointment(48);
    const payment = await prisma.payment.create({
      data: {
        appointmentId: appointment.id,
        amountPaise: 50000,
        currency: 'INR',
        provider: 'RAZORPAY',
        providerOrderId: 'order_p1_14_test',
        providerPaymentId: 'pay_p1_14_test',
        idempotencyKey: `idem-${randomUUID()}`,
        status: 'CAPTURED',
      },
    });
    const refund = await prisma.refund.create({
      data: {
        paymentId: payment.id,
        amountPaise: 50000,
        reason: 'Timeout idempotency test',
        status: 'PENDING',
      },
    });
    await prisma.outboxEvent.create({
      data: {
        aggregateType: 'PAYMENT',
        aggregateId: payment.id,
        eventType: 'PAYMENT_REFUND_REQUESTED',
        payload: { refundId: refund.id },
      },
    });

    let postCalls = 0;
    let lookupCalls = 0;
    let providerAcceptedSilently = false;
    let sawInFlightAfterTimeout = false;

    const engine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
      maxAttempts: 3,
      backoffDelayMs: 50,
      refundLookupExecutor: async () => {
        lookupCalls++;
        if (providerAcceptedSilently) {
          return {
            providerRefundId: 'rfnd_recovered_after_timeout',
            status: 'PROCESSED',
          };
        }
        return null;
      },
      refundExecutor: async () => {
        postCalls++;
        // Provider actually created the refund before the response timed out
        providerAcceptedSilently = true;
        throw Object.assign(new Error('Request timeout after 10s'), { name: 'TimeoutError' });
      },
    });

    try {
      await engine.pollOutboxOnce();

      await waitUntil(async () => {
        const r = await prisma.refund.findUnique({ where: { id: refund.id } });
        if (r?.status === 'IN_FLIGHT') sawInFlightAfterTimeout = true;
        return r?.status === 'PROCESSED';
      }, 15000, 50);

      expect(postCalls).toBe(1);
      expect(lookupCalls).toBe(1);
      expect(sawInFlightAfterTimeout).toBe(true);

      const finalRefund = await prisma.refund.findUnique({ where: { id: refund.id } });
      expect(finalRefund?.providerRefundId).toBe('rfnd_recovered_after_timeout');

      // FAILED refunds are not auto-claimed & re-POSTed without existing provider match
      providerAcceptedSilently = false;
      const failedRefund = await prisma.refund.create({
        data: {
          paymentId: payment.id,
          amountPaise: 50000,
          reason: 'Previously failed refund',
          status: 'FAILED',
        },
      });
      await expect(
        (engine as any).handleRefundDispatch(failedRefund.id),
      ).rejects.toThrow(/FAILED/);
      expect(postCalls).toBe(1);
    } finally {
      await engine.close();
    }
  });

  it('P1-17: handles APPOINTMENT_CANCELLED and APPOINTMENT_NO_SHOW outbox events with notifications and reminder cleanup', async () => {
    const { patient, doctor, appt: cancelAppt } = await seedAppointment(48);
    const { patient: noShowPatient, doctor: noShowDoc, appt: noShowAppt } = await seedAppointment(48);

    const engine = new WorkerEngine({
      prisma,
      redisUrl,
      mailer,
      logger,
    });

    try {
      await engine.reminderQueue.add(
        'reminder-24h',
        { appointmentId: cancelAppt.id, hoursBefore: 24 },
        { jobId: `reminder-24h-${cancelAppt.id}`, delay: 600_000 },
      );

      const evCancel = await prisma.outboxEvent.create({
        data: {
          aggregateType: 'APPOINTMENT',
          aggregateId: cancelAppt.id,
          eventType: 'APPOINTMENT_CANCELLED',
          payload: { appointmentId: cancelAppt.id, reason: 'Doctor no-show auto-cancel' },
        },
      });

      const evNoShow = await prisma.outboxEvent.create({
        data: {
          aggregateType: 'APPOINTMENT',
          aggregateId: noShowAppt.id,
          eventType: 'APPOINTMENT_NO_SHOW',
          payload: { appointmentId: noShowAppt.id, reason: 'Patient did not join' },
        },
      });

      await engine.pollOutboxOnce();

      await waitUntil(async () => {
        const [r1, r2] = await Promise.all([
          prisma.outboxEvent.findUnique({ where: { id: evCancel.id } }),
          prisma.outboxEvent.findUnique({ where: { id: evNoShow.id } }),
        ]);
        return r1?.status === 'PROCESSED' && r2?.status === 'PROCESSED';
      });

      // Scheduled reminder for cancelled appointment must be removed
      expect(await engine.reminderQueue.getJob(`reminder-24h-${cancelAppt.id}`)).toBeUndefined();

      // Both patient & doctor notified for both event styles
      expect(
        await prisma.notification.count({
          where: { userId: patient.id, type: 'APPOINTMENT_CANCELLED' },
        }),
      ).toBe(1);
      expect(
        await prisma.notification.count({
          where: { userId: doctor.userId, type: 'APPOINTMENT_CANCELLED' },
        }),
      ).toBe(1);
      expect(
        await prisma.notification.count({
          where: { userId: noShowPatient.id, type: 'APPOINTMENT_NO_SHOW' },
        }),
      ).toBe(1);
      expect(
        await prisma.notification.count({
          where: { userId: noShowDoc.userId, type: 'APPOINTMENT_NO_SHOW' },
        }),
      ).toBe(1);

      const mailRes = await fetch(`${mailpitApiUrl}/messages`);
      const mailJson = (await mailRes.json()) as { total: number };
      expect(mailJson.total).toBe(4);
    } finally {
      await engine.close();
    }
  });
});
