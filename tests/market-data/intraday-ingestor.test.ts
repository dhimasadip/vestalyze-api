// Unit tests for the intraday ingestor. The DB upsert is exercised indirectly:
// we inject a fake adapter + in-memory snapshot store and assert the worker
// scans the ticker list, fetches per ticker, and pushes the resulting batch.
// The real DB write is covered by integration tests (deferred until a Postgres
// testcontainer harness exists).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runIntradayIngestor,
  type IntradayIngestorDeps,
} from '../../src/workers/intraday-ingestor';
import { createInMemorySnapshotStore } from '../../src/services/market-data/snapshots';
import type { MarketDataAdapter, Quote } from '../../src/services/market-data/adapter';

// The worker also writes to `latest_quotes`. We stub the drizzle client at the
// module boundary so the unit test stays DB-free.
vi.mock('../../src/db/client.js', () => {
  return {
    db: {
      insert: () => ({
        values: () => ({
          onConflictDoUpdate: async () => undefined,
        }),
      }),
      select: () => ({
        from: () => ({
          where: async () => [{ ticker: 'BBCA' }, { ticker: 'BBRI' }, { ticker: 'TLKM' }],
        }),
      }),
    },
  };
});

function quote(ticker: string, price: number): Quote {
  return {
    ticker,
    ts: new Date(),
    price,
    changeAbs: 0,
    changePercent: 0,
    volume: 1_000,
  };
}

function makeAdapter(overrides: Partial<MarketDataAdapter> = {}): MarketDataAdapter {
  return {
    name: 'fake',
    async fetchQuote(ticker: string) {
      return quote(ticker, 1000);
    },
    async fetchOhlcv() {
      return [];
    },
    ...overrides,
  };
}

describe('runIntradayIngestor', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // Mon 2026-05-18 10:00 WIB = 03:00 UTC — inside market hours.
    vi.setSystemTime(new Date('2026-05-18T03:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('upserts and buckets a quote for every active ticker', async () => {
    const snapshots = createInMemorySnapshotStore();
    const deps: IntradayIngestorDeps = {
      adapter: makeAdapter(),
      snapshots,
      respectMarketHours: true,
    };
    const summary = await runIntradayIngestor(deps);
    expect(summary.scanned).toBe(3);
    expect(summary.upserted).toBe(3);
    expect(summary.bucketed).toBe(3);
    expect(summary.errors).toBe(0);
    expect(summary.skippedMarketClosed).toBe(false);
    expect(summary.adapter).toBe('fake');

    const map = await snapshots.lookupManyAsOf(['BBCA', 'BBRI', 'TLKM'], new Date());
    expect(map.size).toBe(3);
    expect(map.get('BBCA')?.price).toBe(1000);
  });

  it('no-ops outside market hours when respectMarketHours=true', async () => {
    // Sun = weekend, before market open.
    vi.setSystemTime(new Date('2026-05-17T03:00:00Z'));
    const snapshots = createInMemorySnapshotStore();
    const summary = await runIntradayIngestor({
      adapter: makeAdapter(),
      snapshots,
      respectMarketHours: true,
    });
    expect(summary.skippedMarketClosed).toBe(true);
    expect(summary.scanned).toBe(0);
  });

  it('runs even outside market hours when respectMarketHours=false', async () => {
    vi.setSystemTime(new Date('2026-05-17T03:00:00Z'));
    const snapshots = createInMemorySnapshotStore();
    const summary = await runIntradayIngestor({
      adapter: makeAdapter(),
      snapshots,
      respectMarketHours: false,
    });
    expect(summary.skippedMarketClosed).toBe(false);
    expect(summary.scanned).toBe(3);
    expect(summary.upserted).toBe(3);
  });

  it('counts per-ticker fetch errors without aborting the batch', async () => {
    let calls = 0;
    const adapter = makeAdapter({
      async fetchQuote(ticker: string) {
        calls += 1;
        if (ticker === 'BBRI') throw new Error('vendor 503');
        return quote(ticker, 1000);
      },
    });
    const snapshots = createInMemorySnapshotStore();
    const summary = await runIntradayIngestor({
      adapter,
      snapshots,
      respectMarketHours: true,
    });
    expect(calls).toBe(3);
    expect(summary.upserted).toBe(2);
    expect(summary.bucketed).toBe(2);
    expect(summary.errors).toBe(1);
  });

  it('treats a null fetchQuote result as a non-error miss', async () => {
    const adapter = makeAdapter({
      async fetchQuote(ticker: string) {
        if (ticker === 'TLKM') return null;
        return quote(ticker, 1000);
      },
    });
    const snapshots = createInMemorySnapshotStore();
    const summary = await runIntradayIngestor({
      adapter,
      snapshots,
      respectMarketHours: true,
    });
    expect(summary.upserted).toBe(2);
    expect(summary.bucketed).toBe(2);
    expect(summary.errors).toBe(0);
  });
});
