import { describe, it, expect } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generateOpaqueToken,
  sha256,
} from '../../src/services/crypto';

describe('crypto envelope', () => {
  it('roundtrips a UTF-8 plaintext', () => {
    const plaintext = 'JBSWY3DPEHPK3PXP — MFA secret 🇮🇩';
    const ciphertext = encryptSecret(plaintext);
    expect(ciphertext).not.toEqual(plaintext);
    expect(decryptSecret(ciphertext)).toEqual(plaintext);
  });

  it('produces different ciphertext for same plaintext (random IV)', () => {
    const plaintext = 'secret';
    const a = encryptSecret(plaintext);
    const b = encryptSecret(plaintext);
    expect(a).not.toEqual(b);
    expect(decryptSecret(a)).toEqual(plaintext);
    expect(decryptSecret(b)).toEqual(plaintext);
  });

  it('rejects tampered ciphertext', () => {
    const ciphertext = encryptSecret('hello');
    const buf = Buffer.from(ciphertext, 'base64');
    const lastByte = buf[buf.length - 1] ?? 0;
    buf[buf.length - 1] = lastByte ^ 0xff;
    expect(() => decryptSecret(buf.toString('base64'))).toThrow();
  });

  it('sha256 is deterministic and hex-encoded', () => {
    expect(sha256('abc')).toEqual(sha256('abc'));
    expect(sha256('abc')).toMatch(/^[0-9a-f]{64}$/);
    expect(sha256('abc')).not.toEqual(sha256('abd'));
  });

  it('generateOpaqueToken returns base64url with expected length', () => {
    const token = generateOpaqueToken(32);
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token.length).toBeGreaterThanOrEqual(40);
  });
});
