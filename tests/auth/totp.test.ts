import { describe, it, expect } from 'vitest';
import { authenticator } from 'otplib';
import { buildOtpAuthUri, generateTotpSecret, verifyTotp } from '../../src/services/totp';

describe('TOTP', () => {
  it('generates a base32 secret', () => {
    const secret = generateTotpSecret();
    expect(secret).toMatch(/^[A-Z2-7]+$/);
    expect(secret.length).toBeGreaterThanOrEqual(16);
  });

  it('builds an otpauth URI containing issuer + account + secret', () => {
    const secret = generateTotpSecret();
    const uri = buildOtpAuthUri({
      secret,
      account: 'investor@vestalyze.id',
      issuer: 'Vestalyze',
    });
    expect(uri).toMatch(/^otpauth:\/\/totp\//);
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('issuer=Vestalyze');
    expect(uri).toContain('Vestalyze');
  });

  it('verifies a currently-valid TOTP code', () => {
    const secret = generateTotpSecret();
    const code = authenticator.generate(secret);
    expect(verifyTotp(code, secret)).toBe(true);
  });

  it('rejects an obviously wrong code', () => {
    const secret = generateTotpSecret();
    expect(verifyTotp('000000', secret)).toBe(false);
  });

  it('returns false (not throw) on garbage input', () => {
    expect(verifyTotp('zzz', 'NOTASECRET')).toBe(false);
  });
});
