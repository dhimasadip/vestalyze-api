import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const listSpy = vi.fn();
const registerSpy = vi.fn();
const deleteSpy = vi.fn();

vi.mock('../../src/db/client.js', () => ({
  pool: {},
  db: {},
  pingDb: vi.fn(async () => true),
  closeDb: vi.fn(async () => undefined),
}));

vi.mock('../../src/services/redis.js', () => ({
  redis: { status: 'ready', disconnect: vi.fn() },
  pingRedis: vi.fn(async () => true),
  closeRedis: vi.fn(async () => undefined),
}));

vi.mock('../../src/modules/me/service.js', () => ({
  listPushTokens: (...args: unknown[]) => listSpy(...args),
  registerPushToken: (...args: unknown[]) => registerSpy(...args),
  deletePushToken: (...args: unknown[]) => deleteSpy(...args),
}));

// Spoof the JWT verifier so a fake bearer token is accepted as user 'u1'.
vi.mock('../../src/services/jwt.js', () => ({
  verifyAccessToken: vi.fn(async () => ({
    sub: 'u1',
    plan: 'pro',
    mfa: false,
    iat: 1,
    exp: 9999999999,
    jti: 'jti',
  })),
  signAccessToken: vi.fn(),
}));

const { buildApp } = await import('../../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('POST /api/v1/me/push-tokens', () => {
  it('rejects unauthenticated requests', async () => {
    // No Authorization header → auth plugin short-circuits to 401.
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/me/push-tokens',
      payload: { fcmToken: 'abc' },
    });
    expect(res.statusCode).toBe(401);
  });

  it('registers a token and returns 201', async () => {
    registerSpy.mockResolvedValueOnce({
      id: '00000000-0000-0000-0000-000000000001',
      deviceId: 'dev-1',
      platform: 'web',
      lastSeenAt: new Date('2026-05-16T03:00:00Z').toISOString(),
      createdAt: new Date('2026-05-16T03:00:00Z').toISOString(),
    });

    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/me/push-tokens',
      headers: { authorization: 'Bearer faketoken' },
      payload: { fcmToken: 'abc123', deviceId: 'dev-1', platform: 'web' },
    });

    expect(res.statusCode).toBe(201);
    expect(registerSpy).toHaveBeenCalledWith('u1', {
      fcmToken: 'abc123',
      deviceId: 'dev-1',
      platform: 'web',
    });
  });

  it('rejects invalid platform values via TypeBox validation', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/me/push-tokens',
      headers: { authorization: 'Bearer faketoken' },
      payload: { fcmToken: 'abc', platform: 'symbian' },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('DELETE /api/v1/me/push-tokens/:id', () => {
  it('returns 204 on success', async () => {
    deleteSpy.mockResolvedValueOnce(undefined);
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me/push-tokens/00000000-0000-0000-0000-000000000001',
      headers: { authorization: 'Bearer faketoken' },
    });
    expect(res.statusCode).toBe(204);
    expect(deleteSpy).toHaveBeenCalledWith('u1', '00000000-0000-0000-0000-000000000001');
  });

  it('rejects malformed uuid', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/v1/me/push-tokens/not-a-uuid',
      headers: { authorization: 'Bearer faketoken' },
    });
    expect(res.statusCode).toBe(400);
  });
});
