import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { executeProviderRefund, resolveWorkerPaymentProvider } from '../src/refund-provider.js';

describe('Worker refund-provider selection & safety guards', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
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
});
