import { describe, it, expect } from 'vitest';
import { normalizeIndonesianMsisdn } from '../../src/services/sms/zenziva';

describe('normalizeIndonesianMsisdn', () => {
  it('accepts +62 form', () => {
    expect(normalizeIndonesianMsisdn('+6281234567890')).toBe('6281234567890');
  });

  it('accepts 62 prefix without leading +', () => {
    expect(normalizeIndonesianMsisdn('6281234567890')).toBe('6281234567890');
  });

  it('converts local 0-prefix to 62', () => {
    expect(normalizeIndonesianMsisdn('081234567890')).toBe('6281234567890');
  });

  it('strips spaces, dashes, and parens', () => {
    expect(normalizeIndonesianMsisdn('+62 812-3456-7890')).toBe('6281234567890');
  });

  it('rejects non-Indonesian numbers', () => {
    expect(() => normalizeIndonesianMsisdn('+14155551234')).toThrow(/Indonesian/);
  });

  it('rejects too-short Indonesian numbers', () => {
    expect(() => normalizeIndonesianMsisdn('+62812')).toThrow(/Invalid/);
  });

  it('rejects landline-style 62xx (not starting with 628)', () => {
    expect(() => normalizeIndonesianMsisdn('+62213456789')).toThrow(/Invalid/);
  });
});
