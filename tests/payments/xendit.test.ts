import { describe, it, expect } from 'vitest';
import { mapXenditStatus, XenditAdapter } from '../../src/services/payments/xendit';

describe('mapXenditStatus', () => {
  it('treats PAID/SETTLED as settlement', () => {
    expect(mapXenditStatus('PAID')).toBe('settlement');
    expect(mapXenditStatus('SETTLED')).toBe('settlement');
  });
  it('maps PENDING/EXPIRED/FAILED/REFUNDED', () => {
    expect(mapXenditStatus('PENDING')).toBe('pending');
    expect(mapXenditStatus('EXPIRED')).toBe('expire');
    expect(mapXenditStatus('FAILED')).toBe('failure');
    expect(mapXenditStatus('REFUNDED')).toBe('refund');
  });
  it('falls back to pending', () => {
    expect(mapXenditStatus('SOMETHING_NEW')).toBe('pending');
  });
});

describe('XenditAdapter.verifyAndParseWebhook', () => {
  const adapter = new XenditAdapter('fake-secret', 'cb-token');

  it('rejects missing callback token', () => {
    expect(() =>
      adapter.verifyAndParseWebhook(JSON.stringify({ external_id: 'x', status: 'PAID' }), {}),
    ).toThrow(/callback token/i);
  });

  it('rejects mismatched callback token', () => {
    expect(() =>
      adapter.verifyAndParseWebhook(JSON.stringify({ external_id: 'x', status: 'PAID' }), {
        'x-callback-token': 'wrong',
      }),
    ).toThrow(/callback token/i);
  });

  it('parses valid PAID body', () => {
    const event = adapter.verifyAndParseWebhook(
      JSON.stringify({
        id: 'inv_123',
        external_id: 'vstly-pro-monthly-abc',
        status: 'PAID',
        paid_amount: 99000,
      }),
      { 'x-callback-token': 'cb-token' },
    );
    expect(event.orderId).toBe('vstly-pro-monthly-abc');
    expect(event.status).toBe('settlement');
    expect(event.grossAmount).toBe(99000);
    expect(event.providerReference).toBe('inv_123');
  });

  it('rejects malformed JSON', () => {
    expect(() =>
      adapter.verifyAndParseWebhook('{garbage', { 'x-callback-token': 'cb-token' }),
    ).toThrow(/JSON/);
  });

  it('rejects missing external_id', () => {
    expect(() =>
      adapter.verifyAndParseWebhook(JSON.stringify({ status: 'PAID' }), {
        'x-callback-token': 'cb-token',
      }),
    ).toThrow(/required/i);
  });
});
