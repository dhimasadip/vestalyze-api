import { describe, expect, it } from 'vitest';
import {
  SNAPSHOT_RETENTION_SECONDS,
  createInMemorySnapshotStore,
  type QuoteSnapshot,
} from '../../src/services/market-data/snapshots';

function snap(ticker: string, ts: number, price: number): QuoteSnapshot {
  return {
    ticker,
    ts,
    price,
    changeAbs: 0,
    changePercent: 0,
    volume: 1_000_000,
    mktCap: null,
  };
}

describe('in-memory QuoteSnapshotStore', () => {
  it('returns null when no snapshots exist', async () => {
    const store = createInMemorySnapshotStore();
    expect(await store.lookupAsOf('BBCA', new Date())).toBeNull();
  });

  it('returns the most-recent snapshot at or before asOf', async () => {
    const store = createInMemorySnapshotStore();
    const t0 = Date.now();
    await store.push(snap('BBCA', t0 - 20 * 60_000, 9000));
    await store.push(snap('BBCA', t0 - 15 * 60_000, 9100));
    await store.push(snap('BBCA', t0 - 5 * 60_000, 9200));
    await store.push(snap('BBCA', t0, 9300));

    const asOf = new Date(t0 - 10 * 60_000);
    const found = await store.lookupAsOf('BBCA', asOf);
    expect(found?.price).toBe(9100);
  });

  it('returns null when every snapshot is newer than asOf', async () => {
    const store = createInMemorySnapshotStore();
    const t0 = Date.now();
    await store.push(snap('BBRI', t0, 5000));
    const asOf = new Date(t0 - 60_000);
    expect(await store.lookupAsOf('BBRI', asOf)).toBeNull();
  });

  it('evicts snapshots older than the retention window', async () => {
    const store = createInMemorySnapshotStore();
    const tNow = Date.now();
    const tOld = tNow - (SNAPSHOT_RETENTION_SECONDS + 60) * 1000;
    await store.push(snap('TLKM', tOld, 3000));
    await store.push(snap('TLKM', tNow, 3500));
    const asOf = new Date(tNow - 30_000);
    const found = await store.lookupAsOf('TLKM', asOf);
    expect(found).toBeNull();
  });

  it('lookupManyAsOf returns the best match per ticker', async () => {
    const store = createInMemorySnapshotStore();
    const t0 = Date.now();
    await store.pushMany([
      snap('BBCA', t0 - 20 * 60_000, 9000),
      snap('BBCA', t0 - 10 * 60_000, 9100),
      snap('BBRI', t0 - 30 * 60_000, 4900), // outside retention — gets evicted on push
      snap('BBRI', t0 - 5 * 60_000, 5000),
    ]);
    const asOf = new Date(t0 - 7 * 60_000);
    const map = await store.lookupManyAsOf(['BBCA', 'BBRI', 'TLKM'], asOf);
    expect(map.get('BBCA')?.price).toBe(9100);
    expect(map.get('BBRI')).toBeUndefined(); // 5000 snapshot is younger than asOf
    expect(map.has('TLKM')).toBe(false);
  });
});
