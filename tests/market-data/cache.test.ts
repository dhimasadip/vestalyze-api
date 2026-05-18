import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createCache } from '../../src/services/cache';

type FakeRedis = {
  status: string;
  connect: ReturnType<typeof vi.fn>;
  get: ReturnType<typeof vi.fn>;
  set: ReturnType<typeof vi.fn>;
  del: ReturnType<typeof vi.fn>;
};

function makeFakeRedis(): FakeRedis {
  const store = new Map<string, string>();
  return {
    status: 'ready',
    connect: vi.fn(async () => undefined),
    get: vi.fn(async (k: string) => store.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      store.set(k, v);
      return 'OK';
    }),
    del: vi.fn(async (k: string) => {
      store.delete(k);
      return 1;
    }),
  };
}

let fake: FakeRedis;
let cache: ReturnType<typeof createCache>;

beforeEach(() => {
  fake = makeFakeRedis();
  cache = createCache(fake as unknown as Parameters<typeof createCache>[0]);
});

describe('cache wrapper', () => {
  it('roundtrips JSON values through get/set', async () => {
    await cache.set('k', { a: 1, b: [2, 3] }, 60);
    const got = await cache.get<{ a: number; b: number[] }>('k');
    expect(got).toEqual({ a: 1, b: [2, 3] });
  });

  it('returns null on miss', async () => {
    expect(await cache.get('missing')).toBeNull();
  });

  it('cached() fetches once and serves from cache afterwards', async () => {
    const fetcher = vi.fn(async () => ({ value: 42 }));
    const first = await cache.cached('hot-key', 60, fetcher);
    const second = await cache.cached('hot-key', 60, fetcher);
    expect(first).toEqual({ value: 42 });
    expect(second).toEqual({ value: 42 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('cached() re-fetches after del', async () => {
    const fetcher = vi.fn(async () => 'v1');
    await cache.cached('warm', 60, fetcher);
    await cache.del('warm');
    fetcher.mockResolvedValueOnce('v2');
    const after = await cache.cached('warm', 60, fetcher);
    expect(after).toBe('v2');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('returns null when stored JSON is corrupt', async () => {
    fake.get.mockResolvedValueOnce('{not-json');
    expect(await cache.get('x')).toBeNull();
  });

  it('passes the TTL through to redis SET EX', async () => {
    await cache.set('ttl-test', 'v', 120);
    expect(fake.set).toHaveBeenCalledWith(
      expect.stringContaining('ttl-test'),
      expect.any(String),
      'EX',
      120,
    );
  });

  it('connects redis lazily when status is wait', async () => {
    fake.status = 'wait';
    await cache.get('lazy');
    expect(fake.connect).toHaveBeenCalledTimes(1);
  });
});
