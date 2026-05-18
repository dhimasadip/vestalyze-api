import { describe, it, expect } from 'vitest';
import { signAccessToken, verifyAccessToken } from '../../src/services/jwt';

describe('JWT access token', () => {
  it('signs and verifies a token roundtrip', async () => {
    const userId = '11111111-1111-1111-1111-111111111111';
    const token = await signAccessToken({ userId, plan: 'pro', mfa: true });
    const claims = await verifyAccessToken(token);
    expect(claims.sub).toBe(userId);
    expect(claims.plan).toBe('pro');
    expect(claims.mfa).toBe(true);
    expect(claims.jti).toBeDefined();
    expect(claims.exp).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('rejects malformed tokens', async () => {
    await expect(verifyAccessToken('not-a-jwt')).rejects.toThrow();
  });

  it('rejects tokens signed with a different secret', async () => {
    const token = await signAccessToken({ userId: 'abc', plan: 'free', mfa: false });
    const tampered = token.slice(0, -3) + 'AAA';
    await expect(verifyAccessToken(tampered)).rejects.toThrow();
  });
});
