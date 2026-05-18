import { describe, it, expect } from 'vitest';
import { DummyPaymentAdapter } from '../../src/services/payments/dummy';

describe('DummyPaymentAdapter', () => {
  const adapter = new DummyPaymentAdapter();

  it('createCheckout returns a deterministic token + redirect', async () => {
    const session = await adapter.createCheckout({
      userId: 'u1',
      email: 'a@b.com',
      fullName: 'A B',
      plan: 'pro',
      cycle: 'monthly',
      amountIdr: 99000,
      orderId: 'vstly-pro-monthly-abc',
    });
    expect(session.token).toBe('dummy-vstly-pro-monthly-abc');
    expect(session.redirectUrl).toContain('dummy-checkout');
    expect(session.providerReference).toBe('vstly-pro-monthly-abc');
  });

  it('verifyAndParseWebhook accepts trusted dev body', () => {
    const event = adapter.verifyAndParseWebhook(
      JSON.stringify({ orderId: 'x', status: 'settlement', grossAmount: 99000 }),
      {},
    );
    expect(event.status).toBe('settlement');
    expect(event.grossAmount).toBe(99000);
  });

  it('rejects body without required fields', () => {
    expect(() => adapter.verifyAndParseWebhook(JSON.stringify({ orderId: 'x' }), {})).toThrow(
      /required/i,
    );
  });
});
