import { describe, expect, it } from 'vitest';
import {
  TIER_QUOTE_DELAY_SECONDS,
  applyQuoteDelay,
  loadDelayedQuoteSnapshots,
} from '../../src/utils/delay-shift';
import {
  createInMemorySnapshotStore,
  type QuoteSnapshot,
} from '../../src/services/market-data/snapshots';

function snap(ticker: string, tsMs: number, price: number): QuoteSnapshot {
  return {
    ticker,
    ts: tsMs,
    price,
    changeAbs: price - 9000,
    changePercent: ((price - 9000) / 9000) * 100,
    volume: 1_000_000,
    mktCap: null,
  };
}

const liveQuote = {
  ts: new Date('2026-05-17T08:30:00Z'),
  price: 9300,
  changeAbs: 100,
  changePercent: 1.09,
  volume: 1_500_000,
  mktCap: 1_000_000_000_000,
};

describe('applyQuoteDelay', () => {
  it('marks enterprise as live with delaySeconds=0', () => {
    const view = applyQuoteDelay(liveQuote, 'enterprise');
    expect(view.delaySeconds).toBe(0);
    expect(view.isDelayed).toBe(false);
    expect(view.source).toBe('live');
    expect(view.price).toBe(9300);
  });

  it('uses the snapshot when free tier passes one in', () => {
    const s = snap('BBCA', Date.parse('2026-05-17T08:15:00Z'), 9100);
    const view = applyQuoteDelay(liveQuote, 'free', { snapshot: s });
    expect(view.delaySeconds).toBe(TIER_QUOTE_DELAY_SECONDS.free);
    expect(view.isDelayed).toBe(true);
    expect(view.source).toBe('snapshot');
    expect(view.price).toBe(9100);
    expect(view.ts).toBe(new Date(s.ts).toISOString());
  });

  it('falls back to the live row when delayed but no snapshot present', () => {
    const view = applyQuoteDelay(liveQuote, 'free');
    expect(view.delaySeconds).toBe(TIER_QUOTE_DELAY_SECONDS.free);
    expect(view.isDelayed).toBe(true);
    expect(view.source).toBe('live');
    expect(view.price).toBe(9300);
  });

  it('ignores the snapshot when tier is live', () => {
    const s = snap('BBCA', Date.parse('2026-05-17T08:15:00Z'), 9100);
    const view = applyQuoteDelay(liveQuote, 'enterprise', { snapshot: s });
    expect(view.source).toBe('live');
    expect(view.price).toBe(9300);
  });
});

describe('loadDelayedQuoteSnapshots', () => {
  it('returns an empty map for enterprise (no delay)', async () => {
    const store = createInMemorySnapshotStore();
    const t0 = Date.now();
    await store.push(snap('BBCA', t0, 9300));
    const map = await loadDelayedQuoteSnapshots(['BBCA'], 'enterprise', store);
    expect(map.size).toBe(0);
  });

  it('returns an empty map when the ticker list is empty', async () => {
    const store = createInMemorySnapshotStore();
    const map = await loadDelayedQuoteSnapshots([], 'free', store);
    expect(map.size).toBe(0);
  });

  it('asks the store for now − 15min when plan is free', async () => {
    const store = createInMemorySnapshotStore();
    const now = new Date('2026-05-17T08:30:00Z');
    const t0 = now.getTime();
    await store.push(snap('BBCA', t0 - 16 * 60_000, 9100));
    await store.push(snap('BBCA', t0 - 5 * 60_000, 9300));
    const map = await loadDelayedQuoteSnapshots(['BBCA'], 'free', store, now);
    // Free tier asks for asOf = now - 900s; the 9100 bar at -16min is the only
    // candidate older than that cutoff.
    expect(map.get('BBCA')?.price).toBe(9100);
  });

  it('asks the store for now − 5min when plan is pro', async () => {
    const store = createInMemorySnapshotStore();
    const now = new Date('2026-05-17T08:30:00Z');
    const t0 = now.getTime();
    await store.push(snap('BBRI', t0 - 6 * 60_000, 4900));
    await store.push(snap('BBRI', t0 - 1 * 60_000, 5000));
    const map = await loadDelayedQuoteSnapshots(['BBRI'], 'pro', store, now);
    expect(map.get('BBRI')?.price).toBe(4900);
  });
});
