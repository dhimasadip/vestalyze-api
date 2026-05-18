import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  mapMidtransStatus,
  midtransSignature,
  MidtransAdapter,
} from '../../src/services/payments/midtrans';

describe('mapMidtransStatus', () => {
  it('treats accepted capture as settled', () => {
    expect(mapMidtransStatus('capture', 'accept')).toBe('capture');
  });
  it('treats unverified capture as pending', () => {
    expect(mapMidtransStatus('capture', 'challenge')).toBe('pending');
  });
  it('maps settlement straight through', () => {
    expect(mapMidtransStatus('settlement')).toBe('settlement');
  });
  it('maps refund variants', () => {
    expect(mapMidtransStatus('refund')).toBe('refund');
    expect(mapMidtransStatus('partial_refund')).toBe('refund');
  });
  it('maps terminal statuses', () => {
    expect(mapMidtransStatus('deny')).toBe('deny');
    expect(mapMidtransStatus('cancel')).toBe('cancel');
    expect(mapMidtransStatus('expire')).toBe('expire');
    expect(mapMidtransStatus('failure')).toBe('failure');
  });
  it('falls back to pending for unknown', () => {
    expect(mapMidtransStatus('weird')).toBe('pending');
  });
});

describe('midtransSignature', () => {
  it('computes SHA512(orderId + statusCode + grossAmount + serverKey) per docs', () => {
    const expected = createHash('sha512')
      .update('orderX' + '200' + '99000.00' + 'serverkey')
      .digest('hex');
    expect(midtransSignature('orderX', '200', '99000.00', 'serverkey')).toBe(expected);
  });
});

describe('MidtransAdapter.verifyAndParseWebhook', () => {
  const serverKey = 'fake-server-key';
  const adapter = new MidtransAdapter(serverKey, false);

  function signedBody(overrides: Record<string, unknown> = {}): string {
    const orderId = 'vstly-pro-monthly-abc';
    const statusCode = '200';
    const grossAmount = '99000.00';
    const sig = midtransSignature(orderId, statusCode, grossAmount, serverKey);
    return JSON.stringify({
      order_id: orderId,
      status_code: statusCode,
      gross_amount: grossAmount,
      signature_key: sig,
      transaction_status: 'settlement',
      transaction_id: 'mt-tx-1',
      ...overrides,
    });
  }

  it('accepts a valid signed body and normalises status', () => {
    const event = adapter.verifyAndParseWebhook(signedBody(), {});
    expect(event.orderId).toBe('vstly-pro-monthly-abc');
    expect(event.status).toBe('settlement');
    expect(event.grossAmount).toBe(99000);
    expect(event.providerReference).toBe('mt-tx-1');
  });

  it('rejects when signature_key does not match', () => {
    const tampered = JSON.stringify({
      ...JSON.parse(signedBody()),
      signature_key: 'badbeef',
    });
    expect(() => adapter.verifyAndParseWebhook(tampered, {})).toThrow(/signature mismatch/i);
  });

  it('rejects when required fields are missing', () => {
    const partial = JSON.stringify({ order_id: 'x' });
    expect(() => adapter.verifyAndParseWebhook(partial, {})).toThrow(/required/i);
  });

  it('rejects malformed JSON', () => {
    expect(() => adapter.verifyAndParseWebhook('{not json', {})).toThrow(/JSON/);
  });

  it('honours fraud_status on capture transitions', () => {
    const body = signedBody({ transaction_status: 'capture', fraud_status: 'challenge' });
    const event = adapter.verifyAndParseWebhook(body, {});
    expect(event.status).toBe('pending');
  });
});
