import { PrismaClient, Prisma } from '@prisma/client';
import { Queue } from 'bullmq';
import type { Logger } from 'pino';

export interface OutboxRow {
  id: string;
  aggregate_type: string;
  aggregate_id: string;
  event_type: string;
  payload: unknown;
}

/**
 * Polls pending outbox events with FOR UPDATE SKIP LOCKED, marks the claimed batch
 * PUBLISHED inside the DB transaction so concurrent relays skip it, and publishes
 * to BullMQ strictly AFTER the transaction commits. If BullMQ enqueue fails after
 * commit, any un-enqueued rows are reverted to PENDING for retry.
 */
export async function pollAndPublishOutbox(
  prisma: PrismaClient,
  outboxQueue: Queue,
  logger: Logger,
  options: {
    batchSize?: number;
    maxAttempts?: number;
    backoffDelayMs?: number;
  } = {},
): Promise<number> {
  const batchSize = options.batchSize ?? 50;
  const maxAttempts = options.maxAttempts ?? 3;
  const backoffDelayMs = options.backoffDelayMs ?? 500;

  // Phase 1: Claim PENDING rows and transition to PUBLISHED strictly inside DB tx.
  const rows = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const selected = await tx.$queryRaw<OutboxRow[]>`
      SELECT id, aggregate_type, aggregate_id, event_type, payload
      FROM outbox_events
      WHERE status = 'PENDING'
      ORDER BY created_at ASC
      LIMIT ${batchSize}
      FOR UPDATE SKIP LOCKED
    `;

    if (selected.length === 0) {
      return [];
    }

    const ids = selected.map((r) => r.id);
    await tx.$executeRaw`
      UPDATE outbox_events
      SET status = 'PUBLISHED', processed_at = NOW()
      WHERE id::text IN (${Prisma.join(ids)})
    `;

    return selected;
  });

  if (rows.length === 0) {
    return 0;
  }

  // Phase 2: Publish to BullMQ strictly AFTER the DB transaction has committed
  // so rolled-back transactions never leave orphaned jobs colliding on jobId.
  let published = 0;
  try {
    for (const row of rows) {
      await outboxQueue.add(
        row.event_type,
        {
          outboxEventId: row.id,
          aggregateType: row.aggregate_type,
          aggregateId: row.aggregate_id,
          eventType: row.event_type,
          payload: row.payload,
        },
        {
          jobId: row.id,
          attempts: maxAttempts,
          backoff: {
            type: 'exponential',
            delay: backoffDelayMs,
          },
          removeOnComplete: false,
          removeOnFail: false,
        },
      );
      published++;
    }
  } catch (err) {
    const unpublishedIds = rows.slice(published).map((r) => r.id);
    if (unpublishedIds.length > 0) {
      try {
        await prisma.$executeRaw`
          UPDATE outbox_events
          SET status = 'PENDING', processed_at = NULL
          WHERE id::text IN (${Prisma.join(unpublishedIds)})
            AND status = 'PUBLISHED'
        `;
      } catch (revertErr) {
        logger.error(
          { revertErr, unpublishedIds },
          'Failed to revert un-enqueued outbox events back to PENDING',
        );
      }
    }
    throw err;
  }

  logger.info({ published }, 'Published outbox batch to BullMQ');
  return published;
}
