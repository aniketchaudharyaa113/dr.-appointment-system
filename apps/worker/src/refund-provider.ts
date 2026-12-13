import * as crypto from 'crypto';

export interface RefundExecutionParams {
  refundId: string;
  paymentId: string;
  providerPaymentId?: string | null;
  amountPaise: number;
  reason?: string | null;
}

export interface RefundLookupParams {
  refundId: string;
  paymentId: string;
  providerPaymentId?: string | null;
}

export interface RefundExecutionResult {
  providerRefundId: string;
  status: 'PROCESSED' | 'PENDING';
}

export type RefundExecutor = (
  params: RefundExecutionParams,
) => Promise<RefundExecutionResult>;

export type RefundLookupExecutor = (
  params: RefundLookupParams,
) => Promise<RefundExecutionResult | null>;

export class UncertainRefundError extends Error {
  readonly uncertain = true;
  readonly httpStatus?: number;

  constructor(message: string, httpStatus?: number) {
    super(message);
    this.name = 'UncertainRefundError';
    this.httpStatus = httpStatus;
  }
}

export function isUncertainRefundError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err instanceof UncertainRefundError || (err as any).uncertain === true) {
    return true;
  }
  const name = String((err as any).name || '');
  if (name === 'TimeoutError' || name === 'AbortError') {
    return true;
  }
  const message = String((err as any).message || '');
  return /\b(5\d\d|timeout|timed out|aborted|econnreset|etimedout|network|fetch failed)\b/i.test(
    message,
  );
}

export function resolveWorkerPaymentProvider(): 'RAZORPAY' | 'FAKE' {
  const raw = process.env.PAYMENT_PROVIDER?.trim().toUpperCase();
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('PAYMENT_PROVIDER must be explicitly configured in production');
    }
    return 'FAKE';
  }
  if (raw === 'STRIPE') {
    throw new Error(
      'PAYMENT_PROVIDER=STRIPE is not supported until a real Stripe refund integration exists',
    );
  }
  if (raw !== 'RAZORPAY' && raw !== 'FAKE') {
    throw new Error(`Unsupported PAYMENT_PROVIDER: ${raw}`);
  }
  if (raw === 'FAKE' && process.env.NODE_ENV === 'production') {
    throw new Error('FAKE payment provider cannot execute refunds in production');
  }
  return raw;
}

/**
 * Looks up whether a refund already exists at the payment provider (matched by notes.refundId)
 * before retrying a POST so timeouts / crashes never create duplicate Razorpay refunds.
 */
export const lookupExistingProviderRefund: RefundLookupExecutor = async (params) => {
  const provider = resolveWorkerPaymentProvider();

  if (provider !== 'RAZORPAY') {
    return null;
  }

  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret || !params.providerPaymentId) {
    throw new Error(
      'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and providerPaymentId are required for Razorpay refund lookup',
    );
  }

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
  let response: Response;
  try {
    response = await fetch(
      `https://api.razorpay.com/v1/payments/${params.providerPaymentId}/refunds?count=100`,
      {
        method: 'GET',
        headers: {
          Authorization: `Basic ${auth}`,
        },
        signal: AbortSignal.timeout(10_000),
      },
    );
  } catch (err: any) {
    throw new UncertainRefundError(
      `Razorpay refund lookup failed: ${err?.message || String(err)}`,
    );
  }

  if (!response.ok) {
    const errText = await response.text();
    if (response.status >= 500) {
      throw new UncertainRefundError(
        `Razorpay refund lookup failed (${response.status}): ${errText}`,
        response.status,
      );
    }
    throw new Error(
      `Razorpay refund lookup failed (${response.status}): ${errText}`,
    );
  }

  const data = (await response.json()) as {
    items?: Array<{
      id: string;
      status: string;
      notes?: Record<string, unknown>;
    }>;
  };

  const matched = (data.items || []).find(
    (item) => item?.notes && String(item.notes.refundId || '') === params.refundId,
  );
  if (!matched) {
    return null;
  }

  return {
    providerRefundId: matched.id,
    status: matched.status === 'processed' ? 'PROCESSED' : 'PENDING',
  };
};

/**
 * Executes a refund against the configured payment provider (Razorpay or sandbox FAKE).
 */
export const executeProviderRefund: RefundExecutor = async (params) => {
  const provider = resolveWorkerPaymentProvider();

  if (provider === 'RAZORPAY') {
    const keyId = process.env.RAZORPAY_KEY_ID || '';
    const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
    if (!keyId || !keySecret || !params.providerPaymentId) {
      throw new Error(
        'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and providerPaymentId are required for Razorpay refund',
      );
    }

    const auth = Buffer.from(`${keyId}:${keySecret}`).toString('base64');
    let response: Response;
    try {
      response = await fetch(
        `https://api.razorpay.com/v1/payments/${params.providerPaymentId}/refund`,
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(10_000),
          body: JSON.stringify({
            amount: params.amountPaise,
            notes: {
              refundId: params.refundId,
              reason: params.reason || 'Requested by patient or system',
            },
          }),
        },
      );
    } catch (err: any) {
      throw new UncertainRefundError(
        `Razorpay refund network/timeout error: ${err?.message || String(err)}`,
      );
    }

    if (!response.ok) {
      const errText = await response.text();
      if (response.status >= 500) {
        throw new UncertainRefundError(
          `Razorpay refund failed (${response.status}): ${errText}`,
          response.status,
        );
      }
      throw new Error(`Razorpay refund failed (${response.status}): ${errText}`);
    }

    const data = (await response.json()) as {
      id: string;
      status: string;
    };

    return {
      providerRefundId: data.id,
      status: data.status === 'processed' ? 'PROCESSED' : 'PENDING',
    };
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('FAKE payment provider cannot execute refunds in production');
  }

  return {
    providerRefundId: `rfnd_fake_${crypto.createHash('sha256').update(params.refundId).digest('hex').slice(0, 14)}`,
    status: 'PROCESSED',
  };
};
