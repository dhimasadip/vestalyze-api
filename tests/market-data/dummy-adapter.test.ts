import { describe, it, expect } from 'vitest';
import { DummyAdapter } from '../../src/services/market-data/dummy-adapter';

const adapter = new DummyAdapter();

describe('DummyAdapter', () => {
  it('reports its name as "dummy"', () => {
    expect(adapter.name).toBe('dummy');
  });

  it('returns a positive quote for any ticker', async () => {
    const q = await adapter.fetchQuote('BBCA');
    expect(q.price).toBeGreaterThan(0);
    expect(typeof q.changeAbs).toBe('number');
    expect(typeof q.changePercent).toBe('number');
    expect(q.volume).toBeGreaterThanOrEqual(0);
  });

  it('returns deterministic OHLCV bars across runs', async () => {
    const from = new Date('2026-01-05T00:00:00Z');
    const to = new Date('2026-01-10T00:00:00Z');
    const a = await adapter.fetchOhlcv('BBCA', from, to);
    const b = await adapter.fetchOhlcv('BBCA', from, to);
    expect(a).toEqual(b);
    expect(a.length).toBeGreaterThan(0);
  });

  it('skips weekend days in the OHLCV stream', async () => {
    const from = new Date('2026-01-03T00:00:00Z'); // Sat
    const to = new Date('2026-01-05T00:00:00Z'); // Mon
    const bars = await adapter.fetchOhlcv('TLKM', from, to);
    expect(bars.length).toBe(1); // only Monday
    const day = bars[0]!.ts.getUTCDay();
    expect(day).toBe(1);
  });

  it('emits well-formed bars (high >= low, prices > 0)', async () => {
    const from = new Date('2026-02-02T00:00:00Z');
    const to = new Date('2026-02-13T00:00:00Z');
    const bars = await adapter.fetchOhlcv('UNKNOWN_TICKER', from, to);
    for (const bar of bars) {
      expect(bar.high).toBeGreaterThanOrEqual(bar.low);
      expect(bar.open).toBeGreaterThan(0);
      expect(bar.close).toBeGreaterThan(0);
      expect(bar.volume).toBeGreaterThan(0);
    }
  });
});
