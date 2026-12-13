import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { executeProviderRefund, resolveWorkerPaymentProvider } from '../src/refund-provider.js';

describe('Worker refund-provider selection & safety guards', () => {
  const originalEnv = { ...process.env };
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    globalThis.fetch = originalFetch;
  });

  afterEach(() => {
    process.env = originalEnv;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('P0-3: rejects PAYMENT_PROVIDER=STRIPE and never silently falls back to FAKE success', async () => {
    process.env.PAYMENT_PROVIDER = 'STRIPE';
    process.env.NODE_ENV = 'test';

    expect(() => resolveWorkerPaymentProvider()).toThrow(/STRIPE/i);
    await expect(
      executeProviderRefund({
        refundId: 'ref-stripe-1',
        paymentId: 'pay-stripe-1',
        amountPaise: 50000,
      }),
    ).rejects.toThrow(/STRIPE/i);
  });

  it('P0-4 & P2: unset PAYMENT_PROVIDER in production throws instead of defaulting to FAKE', () => {
    delete process.env.PAYMENT_PROVIDER;
    process.env.NODE_ENV = 'production';

    expect(() => resolveWorkerPaymentProvider()).toThrow(/explicitly configured/i);
  });

  it('P0-4: PAYMENT_PROVIDER=RAZORPAY never takes FAKE branch and requires Razorpay execution', async () => {
    process.env.PAYMENT_PROVIDER = 'RAZORPAY';
    process.env.NODE_ENV = 'production';
    process.env.RAZORPAY_KEY_ID = 'rzp_live_key';
    process.env.RAZORPAY_KEY_SECRET = 'rzp_live_secret';

    expect(resolveWorkerPaymentProvider()).toBe('RAZORPAY');

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'rfnd_rzp_12345', status: 'processed' }),
    });
    globalThis.fetch = fetchMock as any;

    const result = await executeProviderRefund({
      refundId: 'ref-rzp-1',
      paymentId: 'pay-1',
      providerPaymentId: 'pay_rzp_999',
      amountPaise: 80000,
      reason: 'Doctor leave',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      'https://api.razorpay.com/v1/payments/pay_rzp_999/refund',
    );
    expect(result.providerRefundId).toBe('rfnd_rzp_12345');
    expect(result.status).toBe('PROCESSED');
  });
});
