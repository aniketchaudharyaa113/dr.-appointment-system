import { PrismaClient } from '@prisma/client';
import { Queue, Worker, Job } from 'bullmq';
import Redis from 'ioredis';
import type { Logger } from 'pino';
import {
  DEFAULT_PLATFORM_COMMISSION_BPS,
  executeNoShowSweep,
  expireWaitlistOffersShared,
  offerCancelledSlotToNextShared,
  releaseExpiredPendingAppointmentsShared,
} from '@medibook/shared';
import type { Mailer } from './mailer.js';
import { pollAndPublishOutbox } from './outbox-relay.js';
import {
  executeProviderRefund,
  isUncertainRefundError,
  lookupExistingProviderRefund,
  type RefundExecutor,
  type RefundLookupExecutor,
} from './refund-provider.js';

export interface WorkerEngineOptions {
  prisma: PrismaClient;
  redisUrl: string;
  mailer: Mailer;
  logger: Logger;
  maxAttempts?: number;
  backoffDelayMs?: number;
  lockDurationMs?: number;
  stalledIntervalMs?: number;
  concurrency?: number;
  onJobStart?: (job: Job) => Promise<void> | void;
  refundExecutor?: RefundExecutor;
  refundLookupExecutor?: RefundLookupExecutor;
}

export function escapeHtml(str?: string | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export class WorkerEngine {
  public readonly queueConnection: Redis;
  public readonly workerConnection: Redis;
  public readonly outboxQueue: Queue;
  public readonly reminderQueue: Queue;
  public readonly dlqQueue: Queue;
  public readonly expiryQueue: Queue;
  public readonly outboxWorker: Worker;
  public readonly reminderWorker: Worker;
  public readonly expiryWorker: Worker;

  private readonly prisma: PrismaClient;
  private readonly mailer: Mailer;
  private readonly logger: Logger;
  private readonly maxAttempts: number;
  private readonly backoffDelayMs: number;
  private readonly refundExecutor: RefundExecutor;
  private readonly refundLookupExecutor: RefundLookupExecutor;
  private readonly expiryStepErrors: Record<string, number> = {};

  constructor(private readonly opts: WorkerEngineOptions) {
    this.prisma = opts.prisma;
    this.mailer = opts.mailer;
    this.logger = opts.logger;
    this.maxAttempts = opts.maxAttempts ?? 3;
    this.backoffDelayMs = opts.backoffDelayMs ?? 500;
    this.refundExecutor = opts.refundExecutor ?? executeProviderRefund;
    this.refundLookupExecutor =
      opts.refundLookupExecutor ?? lookupExistingProviderRefund;

    this.queueConnection = new Redis(opts.redisUrl, {
      maxRetriesPerRequest: null,
    });
    this.workerConnection = new Redis(opts.redisUrl, {
      maxRetriesPerRequest: null,
    });

    this.outboxQueue = new Queue('outbox-queue', {
      connection: this.queueConnection,
    });
    this.reminderQueue = new Queue('reminders', {
      connection: this.queueConnection,
    });
    this.dlqQueue = new Queue('dlq-queue', {
      connection: this.queueConnection,
    });
    this.expiryQueue = new Queue('expiry-queue', {
      connection: this.queueConnection,
    });

    const workerOpts = {
      connection: this.workerConnection,
      concurrency: opts.concurrency ?? 5,
      lockDuration: opts.lockDurationMs ?? 30000,
      stalledInterval: opts.stalledIntervalMs ?? 5000,
    };

    this.outboxWorker = new Worker(
      'outbox-queue',
      async (job) => {
        if (this.opts.onJobStart) {
          await this.opts.onJobStart(job);
        }
        return this.processOutboxJob(job);
      },
      workerOpts,
    );

    this.reminderWorker = new Worker(
      'reminders',
      async (job) => this.processReminderJob(job),
      workerOpts,
    );

    this.expiryWorker = new Worker(
      'expiry-queue',
      async (job) => this.processExpiryJob(job),
      workerOpts,
    );

    this.attachDlqHandler(this.outboxWorker, 'outbox-queue');
    this.attachDlqHandler(this.reminderWorker, 'reminders');
  }

  private attachDlqHandler(worker: Worker, queueName: string) {
    worker.on('failed', async (job, err) => {
      if (!job) return;
      const configuredAttempts = job.opts.attempts ?? this.maxAttempts;
      this.logger.warn(
        {
          queue: queueName,
          jobId: job.id,
          name: job.name,
          attemptsMade: job.attemptsMade,
          configuredAttempts,
          error: err.message,
        },
        'Job failed',
      );

      if (job.attemptsMade >= configuredAttempts) {
        await this.dlqQueue.add(
          'dlq-entry',
          {
            originalQueue: queueName,
            originalJobId: job.id,
            eventType: job.name,
            data: job.data,
            failedReason: err.message,
            failedAt: new Date().toISOString(),
          },
          {
            jobId: `dlq-${queueName}-${job.id}`,
            removeOnComplete: false,
          },
        );

        const outboxId = (job.data as any)?.outboxEventId;
        if (outboxId) {
          await this.prisma.$executeRaw`
            UPDATE outbox_events
            SET status = 'DLQ', processed_at = NOW()
            WHERE id = ${outboxId}::uuid
          `;
        }

        if (job.name === 'PAYMENT_REFUND_REQUESTED' && (job.data as any)?.payload?.refundId) {
          const exhaustedRefundId = String((job.data as any).payload.refundId);
          const refund = await this.prisma.refund.findUnique({
            where: { id: exhaustedRefundId },
            include: { payment: true },
          });

          if (refund && refund.status === 'IN_FLIGHT') {
            // Do not force IN_FLIGHT -> FAILED until provider lookup confirms no refund exists
            try {
              const existing = await this.refundLookupExecutor({
                refundId: refund.id,
                paymentId: refund.paymentId,
                providerPaymentId: refund.payment.providerPaymentId,
              });
              if (existing) {
                await this.prisma.refund.update({
                  where: { id: refund.id },
                  data: {
                    providerRefundId: existing.providerRefundId,
                    status: existing.status === 'PROCESSED' ? 'PROCESSED' : 'IN_FLIGHT',
                    lastError: null,
                  },
                });
                if (existing.status === 'PROCESSED') {
                  await this.handlePaymentRefundedNotification({
                    appointmentId: refund.payment.appointmentId,
                    paymentId: refund.paymentId,
                    refundId: refund.id,
                    amountPaise: refund.amountPaise,
                    reason: refund.reason,
                  });
                }
              } else {
                await this.prisma.refund.updateMany({
                  where: { id: refund.id, status: 'IN_FLIGHT' },
                  data: {
                    status: 'FAILED',
                    lastError: err.message
                      ? String(err.message).slice(0, 1000)
                      : 'Refund exhausted retries',
                  },
                });
              }
            } catch (lookupErr: any) {
              // Lookup failed/timed out: keep IN_FLIGHT so reconciliation can verify later
              await this.prisma.refund.updateMany({
                where: { id: refund.id, status: 'IN_FLIGHT' },
                data: {
                  lastError: (lookupErr?.message || err.message || 'Refund lookup uncertain').slice(
                    0,
                    1000,
                  ),
                },
              });
            }
          } else {
            await this.prisma.refund.updateMany({
              where: {
                id: exhaustedRefundId,
                status: 'PENDING',
              },
              data: {
                status: 'FAILED',
                lastError: err.message ? String(err.message).slice(0, 1000) : 'Refund exhausted retries',
              },
            });
          }
        }

        this.logger.error(
          { queue: queueName, jobId: job.id, err: err.message },
          'Moved exhausted poison job to DLQ',
        );
      }
    });
  }

  async pollOutboxOnce(batchSize = 50): Promise<number> {
    return pollAndPublishOutbox(this.prisma, this.outboxQueue, this.logger, {
      batchSize,
      maxAttempts: this.maxAttempts,
      backoffDelayMs: this.backoffDelayMs,
    });
  }

  private async processOutboxJob(job: Job) {
    const data = job.data as {
      outboxEventId?: string;
      aggregateId: string;
      eventType: string;
      payload: Record<string, any>;
    };
    const eventType = data.eventType || job.name;
    const payload = data.payload || {};

    this.logger.info({ jobId: job.id, eventType }, 'Processing outbox event');

    if (eventType === 'POISON_JOB' || payload.poison === true) {
      throw new Error(`Simulated poison job failure for ${job.id}`);
    }

    switch (eventType) {
      case 'APPOINTMENT_CONFIRMED':
      case 'AppointmentConfirmed': {
        await this.handleAppointmentConfirmed(payload.appointmentId || data.aggregateId);
        break;
      }

      case 'APPOINTMENT_CANCELLED':
      case 'APPOINTMENT_NO_SHOW':
      case 'AppointmentCancelled':
      case 'AppointmentCancelledByDoctor':
      case 'APPOINTMENT_EXPIRED':
      case 'AppointmentRescheduled': {
        await this.handleAppointmentCancelledOrExpired(
          payload.appointmentId || data.aggregateId,
          eventType,
          payload.reason,
        );
        break;
      }

      case 'PAYMENT_REFUND_REQUESTED': {
        await this.handleRefundDispatch(payload.refundId);
        break;
      }

      case 'PAYMENT_REFUNDED':
      case 'PAYMENT_AUTO_REFUNDED': {
        await this.handlePaymentRefundedNotification(payload);
        break;
      }

      case 'WaitlistSlotOffered': {
        await this.handleWaitlistOffered(payload);
        break;
      }

      case 'AppointmentSlotFreed': {
        if (payload.doctorId && payload.slotTime) {
          await this.handleAppointmentSlotFreed(payload.doctorId, payload.slotTime);
        }
        break;
      }

      case 'APPOINTMENT_PENDING_PAYMENT':
      case 'PAYMENT_CAPTURED': {
        // Recorded in outbox for audit/downstream subscribers; confirmation notification handled on APPOINTMENT_CONFIRMED
        break;
      }

      case 'EMAIL_VERIFICATION_REQUESTED': {
        if (payload.email && payload.token) {
          const webOrigin = (process.env.CORS_ORIGIN || 'http://localhost').split(',')[0].trim();
          const verifyUrl = `${webOrigin}/auth/login?verifyToken=${encodeURIComponent(payload.token)}`;
          await this.mailer.sendMail({
            to: payload.email,
            subject: 'Verify your CuraBridge account',
            html: `<p>Hello ${escapeHtml(payload.name || 'User')},</p><p>Verify your email to activate your CuraBridge account:</p><p><a href="${escapeHtml(verifyUrl)}">Verify Email</a></p><p>Token: <code>${escapeHtml(payload.token)}</code></p>`,
            text: `Verify your CuraBridge account: ${verifyUrl}`,
          });
        }
        break;
      }

      case 'PASSWORD_RESET_REQUESTED': {
        if (payload.email && payload.token) {
          const webOrigin = (process.env.CORS_ORIGIN || 'http://localhost').split(',')[0].trim();
          const resetUrl = `${webOrigin}/auth/login?resetToken=${encodeURIComponent(payload.token)}`;
          await this.mailer.sendMail({
            to: payload.email,
            subject: 'Reset your CuraBridge password',
            html: `<p>Hello ${escapeHtml(payload.name || 'User')},</p><p>Click below to set a new password:</p><p><a href="${escapeHtml(resetUrl)}">Reset Password</a></p><p>Token: <code>${escapeHtml(payload.token)}</code></p>`,
            text: `Reset your CuraBridge password: ${resetUrl}`,
          });
        }
        break;
      }

      default:
        this.logger.info({ eventType }, 'No-op for informational outbox event');
    }

    if (data.outboxEventId) {
      await this.prisma.$executeRaw`
        UPDATE outbox_events
        SET status = 'PROCESSED', processed_at = NOW()
        WHERE id = ${data.outboxEventId}::uuid
      `;
    }

    return { processed: true, eventType };
  }

  private async handleAppointmentConfirmed(appointmentId: string) {
    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patient: true,
        doctor: { include: { user: true } },
      },
    });
    if (!appt) return;

    const istTime = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(appt.slotTime);

    const safePatientName = escapeHtml(appt.patient.name);
    const safeDoctorName = escapeHtml(appt.doctor.user.name);
    const safeSpecialty = escapeHtml(appt.doctor.specialty);
    const safeBookingRef = escapeHtml(appt.bookingRef || appt.id.slice(0, 8));
    const safeConsultMode = escapeHtml(appt.consultationMode);

    const title = `Appointment Confirmed (${appt.bookingRef || appt.id.slice(0, 8)})`;
    const body = `Your ${appt.consultationMode} consultation with Dr. ${appt.doctor.user.name} (${appt.doctor.specialty}) is confirmed for ${istTime} IST.`;

    // 1. In-app notification row for patient
    await this.prisma.notification.create({
      data: {
        userId: appt.patientId,
        type: 'APPOINTMENT_CONFIRMED',
        title,
        body,
        metadata: {
          appointmentId: appt.id,
          bookingRef: appt.bookingRef,
          slotTime: appt.slotTime.toISOString(),
        },
      },
    });

    // 2. Real email to patient via Nodemailer -> Mailpit (escaped HTML)
    await this.mailer.sendMail({
      to: appt.patient.email,
      subject: `MediBook: ${title}`,
      text: `${body}\n\nBooking Reference: ${appt.bookingRef}\nManage your appointment in MediBook.`,
      html: `<p>Your <strong>${safeConsultMode}</strong> consultation with Dr. <strong>${safeDoctorName}</strong> (${safeSpecialty}) is confirmed for <strong>${escapeHtml(istTime)} IST</strong>.</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`,
    });

    // P1-10 (a): Notify doctor as well
    if (appt.doctor?.userId && appt.doctor?.user?.email) {
      const docTitle = `New Appointment Confirmed (${appt.bookingRef || appt.id.slice(0, 8)})`;
      const docBody = `New ${appt.consultationMode} consultation with patient ${appt.patient.name} confirmed for ${istTime} IST.`;

      await this.prisma.notification.create({
        data: {
          userId: appt.doctor.userId,
          type: 'APPOINTMENT_CONFIRMED',
          title: docTitle,
          body: docBody,
          metadata: {
            appointmentId: appt.id,
            bookingRef: appt.bookingRef,
            patientId: appt.patientId,
            slotTime: appt.slotTime.toISOString(),
          },
        },
      });

      await this.mailer.sendMail({
        to: appt.doctor.user.email,
        subject: `MediBook: ${docTitle}`,
        text: `${docBody}\n\nBooking Reference: ${appt.bookingRef}`,
        html: `<p>You have a new <strong>${safeConsultMode}</strong> consultation with patient <strong>${safePatientName}</strong> confirmed for <strong>${escapeHtml(istTime)} IST</strong>.</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`,
      });
    }

    // 3. Schedule 24h and 1h delayed reminder jobs in BullMQ
    const nowMs = Date.now();
    const slotMs = appt.slotTime.getTime();
    const delay24h = slotMs - 24 * 60 * 60 * 1000 - nowMs;
    const delay1h = slotMs - 1 * 60 * 60 * 1000 - nowMs;

    if (delay24h > 0) {
      await this.reminderQueue.add(
        'REMINDER_24H',
        { appointmentId: appt.id, kind: 'REMINDER_24H' },
        {
          jobId: `reminder-24h-${appt.id}`,
          delay: delay24h,
          attempts: 3,
          backoff: { type: 'exponential', delay: this.backoffDelayMs },
          removeOnComplete: true,
        },
      );
    }

    if (delay1h > 0) {
      await this.reminderQueue.add(
        'REMINDER_1H',
        { appointmentId: appt.id, kind: 'REMINDER_1H' },
        {
          jobId: `reminder-1h-${appt.id}`,
          delay: delay1h,
          attempts: 3,
          backoff: { type: 'exponential', delay: this.backoffDelayMs },
          removeOnComplete: true,
        },
      );
    }
  }

  private async handleAppointmentCancelledOrExpired(
    appointmentId: string,
    eventType: string,
    reason?: string,
  ) {
    // 1. Cancel any pending 24h & 1h reminder jobs
    for (const prefix of ['reminder-24h', 'reminder-1h']) {
      const job = await this.reminderQueue.getJob(`${prefix}-${appointmentId}`);
      if (job) {
        try {
          await job.remove();
          this.logger.info({ jobId: job.id }, 'Cancelled scheduled reminder job');
        } catch (err: any) {
          this.logger.warn({ jobId: job.id, err: err.message }, 'Could not remove reminder job');
        }
      }
    }

    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patient: true,
        doctor: { include: { user: true } },
      },
    });
    if (!appt) return;

    const isExpired = eventType === 'APPOINTMENT_EXPIRED';
    const isNoShow = eventType === 'APPOINTMENT_NO_SHOW';
    const safeBookingRef = escapeHtml(appt.bookingRef || appt.id.slice(0, 8));
    const safeDoctorName = escapeHtml(appt.doctor.user.name);
    const safePatientName = escapeHtml(appt.patient.name);
    const safeReason = escapeHtml(
      reason || appt.cancellationReason || (isNoShow ? 'Patient did not join within grace window' : 'Cancelled'),
    );

    const shortRef = appt.bookingRef || appt.id.slice(0, 8);
    const title = isExpired
      ? `Appointment Payment Window Expired (${shortRef})`
      : isNoShow
        ? `Appointment Marked as No-Show (${shortRef})`
        : `Appointment Cancelled (${shortRef})`;
    const body = isExpired
      ? `Your unpaid reservation with Dr. ${appt.doctor.user.name} expired and the slot was released.`
      : isNoShow
        ? `Your consultation with Dr. ${appt.doctor.user.name} was marked as NO_SHOW because attendance was not recorded within the window.`
        : `Your appointment with Dr. ${appt.doctor.user.name} was cancelled. Reason: ${reason || appt.cancellationReason || 'Cancelled'}.`;

    // 1. Notify patient (in-app & email with escaped HTML)
    await this.prisma.notification.create({
      data: {
        userId: appt.patientId,
        type: eventType,
        title,
        body,
        metadata: { appointmentId: appt.id, bookingRef: appt.bookingRef },
      },
    });

    await this.mailer.sendMail({
      to: appt.patient.email,
      subject: `CuraBridge: ${title}`,
      text: body,
      html: isExpired
        ? `<p>Your unpaid reservation with Dr. <strong>${safeDoctorName}</strong> expired and the slot was released.</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`
        : isNoShow
          ? `<p>Your consultation with Dr. <strong>${safeDoctorName}</strong> was marked as a <strong>No-Show</strong>.</p><p><strong>Reason:</strong> ${safeReason}</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`
          : `<p>Your appointment with Dr. <strong>${safeDoctorName}</strong> was cancelled.</p><p><strong>Reason:</strong> ${safeReason}</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`,
    });

    // Notify doctor as well
    if (appt.doctor?.userId && appt.doctor?.user?.email) {
      const docTitle = isExpired
        ? `Slot Payment Expired (${safeBookingRef})`
        : isNoShow
          ? `Patient No-Show (${safeBookingRef})`
          : `Appointment Cancelled (${safeBookingRef})`;
      const docBody = isExpired
        ? `Unpaid reservation by patient ${appt.patient.name} expired and the slot was released.`
        : isNoShow
          ? `Patient ${appt.patient.name} did not join the consultation within the window (marked NO_SHOW).`
          : `Appointment with patient ${appt.patient.name} was cancelled. Reason: ${reason || appt.cancellationReason || 'Cancelled'}.`;

      await this.prisma.notification.create({
        data: {
          userId: appt.doctor.userId,
          type: eventType,
          title: docTitle,
          body: docBody,
          metadata: { appointmentId: appt.id, bookingRef: appt.bookingRef },
        },
      });

      await this.mailer.sendMail({
        to: appt.doctor.user.email,
        subject: `CuraBridge: ${docTitle}`,
        text: docBody,
        html: isExpired
          ? `<p>Unpaid reservation by patient <strong>${safePatientName}</strong> expired and the slot was released.</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`
          : isNoShow
            ? `<p>Patient <strong>${safePatientName}</strong> did not join in time (marked <strong>NO_SHOW</strong>).</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`
            : `<p>Appointment with patient <strong>${safePatientName}</strong> was cancelled.</p><p><strong>Reason:</strong> ${safeReason}</p><p><strong>Booking Reference:</strong> ${safeBookingRef}</p>`,
      });
    }
  }

  private async handleRefundDispatch(refundId?: string) {
    if (!refundId) return;

    const existingRow = await this.prisma.refund.findUnique({
      where: { id: refundId },
      include: { payment: { include: { appointment: true } } },
    });
    if (!existingRow) return;

    if (existingRow.status === 'PROCESSED' && existingRow.providerRefundId) {
      return;
    }

    // Do not auto-claim FAILED without first reconciling against the provider
    if (existingRow.status === 'FAILED') {
      const existingOnProvider = await this.refundLookupExecutor({
        refundId: existingRow.id,
        paymentId: existingRow.paymentId,
        providerPaymentId: existingRow.payment.providerPaymentId,
      });
      if (existingOnProvider) {
        await this.prisma.refund.update({
          where: { id: existingRow.id },
          data: {
            providerRefundId: existingOnProvider.providerRefundId,
            status: existingOnProvider.status === 'PROCESSED' ? 'PROCESSED' : 'IN_FLIGHT',
            lastError: null,
          },
        });
        if (existingOnProvider.status === 'PROCESSED') {
          await this.handlePaymentRefundedNotification({
            appointmentId: existingRow.payment.appointmentId,
            paymentId: existingRow.paymentId,
            refundId: existingRow.id,
            amountPaise: existingRow.amountPaise,
            reason: existingRow.reason,
          });
        }
        return;
      }
      throw new Error(
        `Refund ${refundId} is FAILED and no existing provider refund was found`,
      );
    }

    let claimedAsInFlight = existingRow.status === 'IN_FLIGHT';
    if (existingRow.status === 'PENDING') {
      // Atomically claim PENDING -> IN_FLIGHT so concurrent workers cannot double-refund
      const claim = await this.prisma.refund.updateMany({
        where: {
          id: refundId,
          status: 'PENDING',
        },
        data: {
          status: 'IN_FLIGHT',
          lastError: null,
        },
      });
      if (claim.count > 0) {
        claimedAsInFlight = false;
      } else {
        const refreshed = await this.prisma.refund.findUnique({ where: { id: refundId } });
        if (!refreshed || (refreshed.status === 'PROCESSED' && refreshed.providerRefundId)) {
          return;
        }
        throw new Error(`Refund ${refundId} is currently ${refreshed.status}`);
      }
    }

    // Reconcile IN_FLIGHT refunds via GET /payments/{id}/refunds before ever issuing another POST
    if (claimedAsInFlight) {
      let existingOnProvider: Awaited<ReturnType<RefundLookupExecutor>>;
      try {
        existingOnProvider = await this.refundLookupExecutor({
          refundId: existingRow.id,
          paymentId: existingRow.paymentId,
          providerPaymentId: existingRow.payment.providerPaymentId,
        });
      } catch (lookupErr: any) {
        await this.prisma.refund.update({
          where: { id: existingRow.id },
          data: {
            lastError: lookupErr?.message
              ? String(lookupErr.message).slice(0, 1000)
              : 'Provider refund reconciliation error',
          },
        });
        throw lookupErr;
      }

      if (existingOnProvider) {
        await this.prisma.refund.update({
          where: { id: existingRow.id },
          data: {
            providerRefundId: existingOnProvider.providerRefundId,
            status: existingOnProvider.status === 'PROCESSED' ? 'PROCESSED' : 'IN_FLIGHT',
            lastError: null,
          },
        });
        if (existingOnProvider.status === 'PROCESSED') {
          await this.handlePaymentRefundedNotification({
            appointmentId: existingRow.payment.appointmentId,
            paymentId: existingRow.paymentId,
            refundId: existingRow.id,
            amountPaise: existingRow.amountPaise,
            reason: existingRow.reason,
          });
        }
        return;
      }
    }

    let providerRes;
    try {
      providerRes = await this.refundExecutor({
        refundId: existingRow.id,
        paymentId: existingRow.paymentId,
        providerPaymentId: existingRow.payment.providerPaymentId,
        amountPaise: existingRow.amountPaise,
        reason: existingRow.reason,
      });
    } catch (err: any) {
      const errorMessage = err?.message
        ? String(err.message).slice(0, 1000)
        : 'Provider refund error';
      if (isUncertainRefundError(err)) {
        // Timeout / 5xx / network failures stay IN_FLIGHT so retries lookup before re-POSTing
        await this.prisma.refund.update({
          where: { id: existingRow.id },
          data: {
            status: 'IN_FLIGHT',
            lastError: errorMessage,
          },
        });
      } else {
        // Definite provider rejection (e.g. 4xx): transition to FAILED rather than blind PENDING loop
        await this.prisma.refund.update({
          where: { id: existingRow.id },
          data: {
            status: 'FAILED',
            lastError: errorMessage,
          },
        });
      }
      throw err;
    }

    await this.prisma.refund.update({
      where: { id: existingRow.id },
      data: {
        providerRefundId: providerRes.providerRefundId,
        status: providerRes.status === 'PROCESSED' ? 'PROCESSED' : 'IN_FLIGHT',
        lastError: null,
      },
    });

    if (providerRes.status === 'PROCESSED') {
      await this.handlePaymentRefundedNotification({
        appointmentId: existingRow.payment.appointmentId,
        paymentId: existingRow.paymentId,
        refundId: existingRow.id,
        amountPaise: existingRow.amountPaise,
        reason: existingRow.reason,
      });
    }
  }

  private async handlePaymentRefundedNotification(payload: Record<string, any>) {
    const appointmentId = payload.appointmentId;
    if (!appointmentId) return;
    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patient: true,
        doctor: { include: { user: true } },
      },
    });
    if (!appt) return;

    const amountInr = ((payload.amountPaise || 0) / 100).toFixed(2);
    const safeBookingRef = escapeHtml(appt.bookingRef || appt.id);
    const safeReason = escapeHtml(payload.reason || 'Refunded');

    const title = `Refund Processed (₹${amountInr})`;
    const body = `A refund of ₹${amountInr} has been processed for booking ${appt.bookingRef || appt.id}. Reason: ${payload.reason || 'Refunded'}.`;

    // 1. In-app notification and email to patient
    await this.prisma.notification.create({
      data: {
        userId: appt.patientId,
        type: 'PAYMENT_REFUNDED',
        title,
        body,
        metadata: payload,
      },
    });

    await this.mailer.sendMail({
      to: appt.patient.email,
      subject: `MediBook: ${title}`,
      text: body,
      html: `<p>A refund of <strong>₹${amountInr}</strong> has been processed for booking <strong>${safeBookingRef}</strong>.</p><p><strong>Reason:</strong> ${safeReason}</p>`,
    });

    // P1-10 (a): Notify doctor as well
    if (appt.doctor?.userId && appt.doctor?.user?.email) {
      const docTitle = `Refund Processed for Booking (${safeBookingRef})`;
      const docBody = `A refund of ₹${amountInr} was processed for patient ${appt.patient.name}'s appointment (${appt.bookingRef || appt.id}). Reason: ${payload.reason || 'Refunded'}.`;

      await this.prisma.notification.create({
        data: {
          userId: appt.doctor.userId,
          type: 'PAYMENT_REFUNDED',
          title: docTitle,
          body: docBody,
          metadata: payload,
        },
      });

      await this.mailer.sendMail({
        to: appt.doctor.user.email,
        subject: `MediBook: ${docTitle}`,
        text: docBody,
        html: `<p>A refund of <strong>₹${amountInr}</strong> was processed for patient <strong>${escapeHtml(appt.patient.name)}</strong>'s appointment (${safeBookingRef}).</p><p><strong>Reason:</strong> ${safeReason}</p>`,
      });
    }
  }

  private async handleWaitlistOffered(payload: Record<string, any>) {
    if (!payload.patientId) return;
    const patient = await this.prisma.user.findUnique({
      where: { id: payload.patientId },
    });
    if (!patient) return;

    const title = 'Waitlist Slot Available — Claim Within 15 Minutes';
    const body = `A slot at ${payload.slotTime} has opened up. Claim your slot before ${payload.claimExpiresAt}.`;

    await this.prisma.notification.create({
      data: {
        userId: patient.id,
        type: 'WAITLIST_OFFERED',
        title,
        body,
        metadata: payload,
      },
    });

    await this.mailer.sendMail({
      to: patient.email,
      subject: `MediBook: ${title}`,
      text: body,
    });
  }

  async handleAppointmentSlotFreed(doctorId: string, slotTimeIso: string) {
    const offered = await offerCancelledSlotToNextShared(
      this.prisma,
      this.queueConnection,
      doctorId,
      slotTimeIso,
    );
    if (!offered) {
      this.logger.debug({ doctorId, slotTimeIso }, 'No eligible waitlist offer created');
    }
    return offered;
  }

  private async processReminderJob(job: Job) {
    const { appointmentId, kind } = job.data as {
      appointmentId: string;
      kind: 'REMINDER_24H' | 'REMINDER_1H';
    };

    const appt = await this.prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patient: true,
        doctor: { include: { user: true } },
      },
    });

    if (!appt || appt.status !== 'CONFIRMED') {
      return { skipped: true, reason: 'Appointment no longer confirmed' };
    }

    const label = kind === 'REMINDER_24H' ? '24 Hours' : '1 Hour';
    const title = `Upcoming Consultation in ${label} (${appt.bookingRef})`;
    const body = `Reminder: Your consultation with ${appt.doctor.user.name} starts in ${label}.`;

    await this.prisma.notification.create({
      data: {
        userId: appt.patientId,
        type: kind,
        title,
        body,
        metadata: { appointmentId: appt.id },
      },
    });

    await this.mailer.sendMail({
      to: appt.patient.email,
      subject: `MediBook Reminder: ${title}`,
      text: body,
    });

    return { sent: true, kind };
  }

  public getExpiryMetrics(): { total: number; byStep: Record<string, number> } {
    const total = Object.values(this.expiryStepErrors).reduce((acc, n) => acc + n, 0);
    return { total, byStep: { ...this.expiryStepErrors } };
  }

  private recordExpiryStepError(step: string, err: unknown, failures: string[]) {
    this.expiryStepErrors[step] = (this.expiryStepErrors[step] ?? 0) + 1;
    const message = err instanceof Error ? err.message : String(err);
    this.logger.error({ err, step, totalStepErrors: this.expiryStepErrors[step] }, 'Expiry step failed');
    failures.push(`${step}: ${message}`);
  }

  private async processExpiryJob(job: Job) {
    const expiryMinutes = (job.data as any)?.expiryMinutes ?? 15;
    const failures: string[] = [];
    let released: Awaited<ReturnType<typeof releaseExpiredPendingAppointmentsShared>> = [];
    try {
      released = await releaseExpiredPendingAppointmentsShared(
        this.prisma,
        this.queueConnection,
        expiryMinutes,
      );
    } catch (err) {
      this.recordExpiryStepError('release_pending', err, failures);
    }

    // Sweep expired waitlist offers and cascade to next in line
    try {
      await expireWaitlistOffersShared(this.prisma, this.queueConnection);
    } catch (err) {
      this.recordExpiryStepError('expire_waitlist', err, failures);
    }

    // Clean up expired or old-revoked refresh tokens (> 7 days old)
    try {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      await this.prisma.refreshToken.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: new Date() } },
            { isRevoked: true, createdAt: { lt: sevenDaysAgo } },
          ],
        },
      });
    } catch (err) {
      this.recordExpiryStepError('refresh_token_cleanup', err, failures);
    }

    // Shared no-show sweep (handles patient-waited doctor-no-show auto-refund vs patient no-show)
    let sweep = { noShowCount: 0, doctorNoShowCount: 0, freedSlots: [] as { doctorId: string }[] };
    try {
      const commissionBps = Number(
        process.env.PLATFORM_COMMISSION_BPS || DEFAULT_PLATFORM_COMMISSION_BPS,
      );
      sweep = await executeNoShowSweep(this.prisma, { commissionBps });
      for (const freed of sweep.freedSlots) {
        await this.queueConnection.del(`cache:next_slot:${freed.doctorId}`);
      }
    } catch (err) {
      this.recordExpiryStepError('no_show_sweep', err, failures);
    }

    // Outbox retention cleanup: purge PROCESSED events older than retentionDays (default 14 days)
    try {
      const retentionDays = (job.data as any)?.retentionDays ?? 14;
      await this.purgeProcessedOutboxEvents(retentionDays);
    } catch (err) {
      this.recordExpiryStepError('outbox_purge', err, failures);
    }

    if (failures.length > 0) {
      throw new Error(`Expiry sweep completed with step failure(s): ${failures.join('; ')}`);
    }

    return {
      released,
      noShowCount: sweep.noShowCount,
      doctorNoShowCount: sweep.doctorNoShowCount,
    };
  }

  async purgeProcessedOutboxEvents(retentionDays = 14): Promise<number> {
    const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
    const result = await this.prisma.$executeRaw`
      DELETE FROM outbox_events
      WHERE status = 'PROCESSED'
        AND created_at < ${cutoff}
    `;
    if (result > 0) {
      this.logger.info({ purgedOutboxCount: result, cutoff }, 'Purged old processed outbox events');
    }
    return result;
  }

  async scheduleExpiryCheck() {
    await this.expiryQueue.add(
      'expire-unpaid-bookings',
      { expiryMinutes: 15 },
      {
        repeat: { every: 60000 },
        jobId: 'repeat-expire-unpaid-bookings',
      },
    );
  }

  async close(force = false) {
    await Promise.allSettled([
      this.outboxWorker.close(force),
      this.reminderWorker.close(force),
      this.expiryWorker.close(force),
    ]);
    await Promise.allSettled([
      this.outboxQueue.close(),
      this.reminderQueue.close(),
      this.dlqQueue.close(),
      this.expiryQueue.close(),
    ]);
    if (force) {
      this.workerConnection.disconnect();
      this.queueConnection.disconnect();
    } else {
      await Promise.allSettled([
        this.workerConnection.quit(),
        this.queueConnection.quit(),
      ]);
    }
  }
}
