import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.mock('../src/db/client.js', () => ({
  pool: {},
  db: {},
  pingDb: vi.fn(async () => true),
  closeDb: vi.fn(async () => undefined),
}));

vi.mock('../src/services/redis.js', () => ({
  redis: { status: 'ready', disconnect: vi.fn() },
  pingRedis: vi.fn(async () => true),
  closeRedis: vi.fn(async () => undefined),
}));

const { buildApp } = await import('../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;

beforeAll(async () => {
  app = await buildApp({ logger: false });
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

describe('health endpoints', () => {
  it('GET /healthz returns ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toBeDefined();
  });

  it('GET /readyz returns ok when DB + Redis healthy', async () => {
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      status: 'ok',
      checks: { db: true, redis: true },
    });
  });

  it('GET /readyz returns 503 when DB unhealthy', async () => {
    const { pingDb } = await import('../src/db/client.js');
    vi.mocked(pingDb).mockResolvedValueOnce(false);
    const res = await app.inject({ method: 'GET', url: '/readyz' });
    expect(res.statusCode).toBe(503);
    expect(res.json()).toMatchObject({
      status: 'unavailable',
      checks: { db: false, redis: true },
    });
  });

  it('unknown route returns error envelope', async () => {
    const res = await app.inject({ method: 'GET', url: '/does-not-exist' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toMatchObject({
      error: { code: 'NOT_FOUND' },
    });
  });
});
