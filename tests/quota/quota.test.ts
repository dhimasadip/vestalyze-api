// Plan §12 / PRD §7 — per-user daily quota, WIB-aligned (00:00 Asia/Jakarta).
//
// Mocks an in-memory Redis with just enough of the ioredis surface (INCR,
// EXPIRE, GET) to exercise `consumeQuota`, `peekQuota`, `enforceQuota`. Wall
// time is frozen with `vi.useFakeTimers()` so the WIB day stamp + reset
// window are deterministic.

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const store = new Map<string, string>();
const ttls = new Map<string, number>();

function reset(): void {
  store.clear();
  ttls.clear();
}

vi.mock('../../src/services/redis.js', () => ({
  redis: {
    incr: vi.fn(async (key: string) => {
      const current = Number(store.get(key) ?? 0);
      const next = current + 1;
      store.set(key, String(next));
      return next;
    }),
    expire: vi.fn(async (key: string, seconds: number) => {
      ttls.set(key, seconds);
      return 1;
    }),
    get: vi.fn(async (key: string) => store.get(key) ?? null),
  },
}));

const { consumeQuota, peekQuota, enforceQuota, wibDayStamp, secondsUntilNextWibMidnight } =
  await import('../../src/services/quota.js');

describe('quota — WIB day boundaries', () => {
  beforeEach(() => {
    reset();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('wibDayStamp rolls over at 17:00 UTC (= 00:00 WIB)', () => {
    vi.setSystemTime(new Date('2026-05-18T16:59:59Z'));
    expect(wibDayStamp()).toBe('2026-05-18');
    vi.setSystemTime(new Date('2026-05-18T17:00:01Z'));
    expect(wibDayStamp()).toBe('2026-05-19');
  });

  it('secondsUntilNextWibMidnight returns a positive countdown that shrinks toward midnight', () => {
    vi.setSystemTime(new Date('2026-05-18T16:00:00Z')); // 23:00 WIB
    const sec = secondsUntilNextWibMidnight();
    expect(sec).toBeGreaterThan(0);
    expect(sec).toBeLessThanOrEqual(3601); // ≤ 1h + cushion
  });
});

describe('consumeQuota — free tier daily counter', () => {
  beforeEach(() => {
    reset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-18T03:00:00Z')); // 10:00 WIB
  });
  afterEach(() => vi.useRealTimers());

  it('first call sets TTL and returns remaining=limit-1', async () => {
    const res = await consumeQuota('u1', 'free', 'ai-signal');
    expect(res.used).toBe(1);
    expect(res.allowed).toBe(true);
    expect(res.limit).toBeGreaterThan(0);
    expect(res.remaining).toBe(res.limit - 1);
    // TTL should be set on first increment.
    expect(ttls.size).toBe(1);
  });

  it('blocks free-tier ai-signal at the daily ceiling', async () => {
    const limit = (await peekQuota('u1', 'free', 'ai-signal')).limit;
    for (let i = 0; i < limit; i++) {
      const res = await consumeQuota('u1', 'free', 'ai-signal');
      expect(res.allowed).toBe(true);
    }
    const overflow = await consumeQuota('u1', 'free', 'ai-signal');
    expect(overflow.allowed).toBe(false);
    expect(overflow.remaining).toBe(0);
  });

  it('different quota keys do not collide', async () => {
    await consumeQuota('u1', 'free', 'ai-signal');
    const ticker = await consumeQuota('u1', 'free', 'ticker-analysis');
    expect(ticker.used).toBe(1);
  });

  it('different users do not share a bucket', async () => {
    await consumeQuota('u1', 'free', 'ai-signal');
    const u2 = await consumeQuota('u2', 'free', 'ai-signal');
    expect(u2.used).toBe(1);
  });
});

describe('peekQuota — read-only counter', () => {
  beforeEach(() => {
    reset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-18T03:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('returns used=0 when the bucket is empty', async () => {
    const res = await peekQuota('u1', 'free', 'ai-signal');
    expect(res.used).toBe(0);
    expect(res.remaining).toBe(res.limit);
    expect(res.allowed).toBe(true);
  });

  it('does not bump the counter', async () => {
    await peekQuota('u1', 'free', 'ai-signal');
    await peekQuota('u1', 'free', 'ai-signal');
    const after = await consumeQuota('u1', 'free', 'ai-signal');
    expect(after.used).toBe(1);
  });
});

describe('enforceQuota — throws on exhaustion', () => {
  beforeEach(() => {
    reset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-18T03:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('throws HttpError(429) when over the limit', async () => {
    const { limit } = await peekQuota('u1', 'free', 'ai-signal');
    for (let i = 0; i < limit; i++) await enforceQuota('u1', 'free', 'ai-signal');
    await expect(enforceQuota('u1', 'free', 'ai-signal')).rejects.toMatchObject({
      statusCode: 429,
      code: 'QUOTA_EXCEEDED',
    });
  });
});
