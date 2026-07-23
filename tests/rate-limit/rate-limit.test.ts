// Plan §7 / PRD §7 — per-IP token bucket. Verifies:
//   - unauth budget enforced (default 60/min)
//   - Bearer presence flips to the auth budget (default 600/min)
//   - exceeding the budget returns 429 with Retry-After and the canonical
//     error envelope
//   - /healthz and /api/v1/webhooks/* are exempt
//   - rate-limit headers are stamped on every non-exempt response

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const store = new Map<string, number>();
function resetStore(): void {
  store.clear();
}

vi.mock('../../src/db/client.js', () => ({
  pool: {},
  db: {},
  pingDb: vi.fn(async () => true),
  closeDb: vi.fn(async () => undefined),
}));

vi.mock('../../src/services/redis.js', () => ({
  redis: {
    status: 'ready',
    disconnect: vi.fn(),
    incr: vi.fn(async (key: string) => {
      const next = (store.get(key) ?? 0) + 1;
      store.set(key, next);
      return next;
    }),
    expire: vi.fn(async () => 1),
    get: vi.fn(async (key: string) => {
      const v = store.get(key);
      return v == null ? null : String(v);
    }),
  },
  pingRedis: vi.fn(async () => true),
  closeRedis: vi.fn(async () => undefined),
}));

process.env.RATE_LIMIT_UNAUTH_PER_MIN = '3';
process.env.RATE_LIMIT_AUTH_PER_MIN = '6';
process.env.RATE_LIMIT_ENABLED = 'true';

const { buildApp } = await import('../../src/app.js');

let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  resetStore();
  app = await buildApp({ logger: false });
  await app.ready();
});

afterEach(async () => {
  await app.close();
});

describe('rate limit — per IP, per minute', () => {
  it('stamps X-RateLimit-* headers on a normal response', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/sectors',
      remoteAddress: '10.0.0.1',
    });
    expect(res.headers['x-ratelimit-limit']).toBe('3');
    expect(res.headers['x-ratelimit-remaining']).toBeDefined();
    expect(res.headers['x-ratelimit-reset']).toBeDefined();
  });

  it('returns 429 after exceeding the unauth budget', async () => {
    for (let i = 0; i < 3; i++) {
      await app.inject({ method: 'GET', url: '/api/v1/sectors', remoteAddress: '10.0.0.2' });
    }
    const over = await app.inject({
      method: 'GET',
      url: '/api/v1/sectors',
      remoteAddress: '10.0.0.2',
    });
    expect(over.statusCode).toBe(429);
    expect(over.json()).toMatchObject({ error: { code: 'RATE_LIMITED' } });
    expect(over.headers['retry-after']).toBeDefined();
  });

  it('Bearer header flips to the auth budget', async () => {
    for (let i = 0; i < 4; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/sectors',
        remoteAddress: '10.0.0.3',
        headers: { authorization: 'Bearer fake' },
      });
      expect(res.headers['x-ratelimit-limit']).toBe('6');
      expect(res.statusCode).not.toBe(429);
    }
  });

  it('does not rate-limit /healthz', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/healthz',
        remoteAddress: '10.0.0.4',
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['x-ratelimit-limit']).toBeUndefined();
    }
  });

  it('does not rate-limit /api/v1/webhooks/*', async () => {
    for (let i = 0; i < 10; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/midtrans',
        remoteAddress: '10.0.0.5',
        payload: { ping: true },
      });
      // We don't care about the route's own outcome (likely 400/401 because
      // signature is missing). What matters is the bucket isn't touched.
      expect(res.headers['x-ratelimit-limit']).toBeUndefined();
    }
  });

  it('per-IP isolation: a second IP starts fresh', async () => {
    for (let i = 0; i < 3; i++) {
      await app.inject({ method: 'GET', url: '/api/v1/sectors', remoteAddress: '10.0.0.6' });
    }
    const blocked = await app.inject({
      method: 'GET',
      url: '/api/v1/sectors',
      remoteAddress: '10.0.0.6',
    });
    expect(blocked.statusCode).toBe(429);

    const other = await app.inject({
      method: 'GET',
      url: '/api/v1/sectors',
      remoteAddress: '10.0.0.7',
    });
    expect(other.statusCode).not.toBe(429);
  });
});
