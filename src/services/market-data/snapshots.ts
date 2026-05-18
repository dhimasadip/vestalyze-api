// Phase 10: rolling per-ticker quote snapshots backing the tier-aware delay
// shift (plan §7.4, §10 Phase 10).
//
// The intraday ingestor writes a fresh snapshot every ~60s during market
// hours; the response layer reads the snapshot whose ts is ≤ (now − tier
// delay) so free=−15min and pro=−5min are real point-in-time prices, not
// just annotated live rows.
//
// Storage: one ZSET per ticker — `vestalyze:quote-snap:<TICKER>`.
//   score  = epoch ms
//   member = JSON(QuoteSnapshot)
// Each write evicts members older than SNAPSHOT_RETENTION_SECONDS via
// ZREMRANGEBYSCORE so memory stays bounded, and refreshes the key TTL.

import type { Redis } from 'ioredis';
import { redis as defaultRedis } from '../redis';

const KEY_PREFIX = 'vestalyze:quote-snap:';

// Free tier needs 15min of history. 20min of headroom covers late ticks and
// brief Redis hiccups before the bucket goes cold.
export const SNAPSHOT_RETENTION_SECONDS = 20 * 60;

export interface QuoteSnapshot {
  ticker: string;
  ts: number;
  price: number;
  changeAbs: number;
  changePercent: number;
  volume: number;
  mktCap: number | null;
}

export interface QuoteSnapshotStore {
  push(snapshot: QuoteSnapshot): Promise<void>;
  pushMany(snapshots: QuoteSnapshot[]): Promise<void>;
  lookupAsOf(ticker: string, asOf: Date): Promise<QuoteSnapshot | null>;
  lookupManyAsOf(tickers: string[], asOf: Date): Promise<Map<string, QuoteSnapshot>>;
}

function key(ticker: string): string {
  return KEY_PREFIX + ticker.toUpperCase();
}

async function ensureConnected(client: Redis): Promise<void> {
  if (client.status === 'wait' || client.status === 'end' || client.status === 'close') {
    await client.connect();
  }
}

export function createRedisSnapshotStore(client: Redis = defaultRedis): QuoteSnapshotStore {
  return {
    async push(snapshot) {
      await ensureConnected(client);
      const k = key(snapshot.ticker);
      const cutoff = snapshot.ts - SNAPSHOT_RETENTION_SECONDS * 1000;
      const pipeline = client.multi();
      pipeline.zadd(k, snapshot.ts, JSON.stringify(snapshot));
      pipeline.zremrangebyscore(k, '-inf', `(${cutoff}`);
      pipeline.expire(k, SNAPSHOT_RETENTION_SECONDS + 60);
      await pipeline.exec();
    },

    async pushMany(snapshots) {
      if (snapshots.length === 0) return;
      await ensureConnected(client);
      const pipeline = client.multi();
      for (const s of snapshots) {
        const k = key(s.ticker);
        const cutoff = s.ts - SNAPSHOT_RETENTION_SECONDS * 1000;
        pipeline.zadd(k, s.ts, JSON.stringify(s));
        pipeline.zremrangebyscore(k, '-inf', `(${cutoff}`);
        pipeline.expire(k, SNAPSHOT_RETENTION_SECONDS + 60);
      }
      await pipeline.exec();
    },

    async lookupAsOf(ticker, asOf) {
      await ensureConnected(client);
      const k = key(ticker);
      const score = asOf.getTime();
      // ZREVRANGEBYSCORE … LIMIT 0 1 → most-recent bucket ≤ asOf.
      const rows = await client.zrevrangebyscore(k, score, '-inf', 'LIMIT', 0, 1);
      const raw = rows[0];
      if (!raw) return null;
      try {
        return JSON.parse(raw) as QuoteSnapshot;
      } catch {
        return null;
      }
    },

    async lookupManyAsOf(tickers, asOf) {
      if (tickers.length === 0) return new Map();
      await ensureConnected(client);
      const score = asOf.getTime();
      const pipeline = client.multi();
      const upper = tickers.map((t) => t.toUpperCase());
      for (const t of upper) {
        pipeline.zrevrangebyscore(key(t), score, '-inf', 'LIMIT', 0, 1);
      }
      const replies = await pipeline.exec();
      const out = new Map<string, QuoteSnapshot>();
      replies?.forEach((reply, i) => {
        if (!reply) return;
        const [err, value] = reply as [Error | null, string[] | null];
        if (err || !value || value.length === 0) return;
        const raw = value[0];
        if (!raw) return;
        try {
          const t = upper[i];
          if (!t) return;
          out.set(t, JSON.parse(raw) as QuoteSnapshot);
        } catch {
          // skip corrupt entries — never block the response on a parse failure
        }
      });
      return out;
    },
  };
}

// In-memory fallback for tests; production calls go through Redis.
export function createInMemorySnapshotStore(): QuoteSnapshotStore {
  const buckets = new Map<string, QuoteSnapshot[]>();

  function evict(k: string, now: number): void {
    const arr = buckets.get(k);
    if (!arr) return;
    const cutoff = now - SNAPSHOT_RETENTION_SECONDS * 1000;
    buckets.set(
      k,
      arr.filter((s) => s.ts >= cutoff),
    );
  }

  const store: QuoteSnapshotStore = {
    async push(snapshot) {
      const k = snapshot.ticker.toUpperCase();
      const arr = buckets.get(k) ?? [];
      arr.push(snapshot);
      arr.sort((a, b) => a.ts - b.ts);
      buckets.set(k, arr);
      evict(k, snapshot.ts);
    },

    async pushMany(snapshots) {
      for (const s of snapshots) {
        await store.push(s);
      }
    },

    async lookupAsOf(ticker, asOf) {
      const arr = buckets.get(ticker.toUpperCase()) ?? [];
      const score = asOf.getTime();
      let best: QuoteSnapshot | null = null;
      for (const s of arr) {
        if (s.ts <= score && (!best || s.ts > best.ts)) best = s;
      }
      return best;
    },

    async lookupManyAsOf(tickers, asOf) {
      const out = new Map<string, QuoteSnapshot>();
      for (const t of tickers) {
        const found = await store.lookupAsOf(t, asOf);
        if (found) out.set(t.toUpperCase(), found);
      }
      return out;
    },
  };

  return store;
}

export const quoteSnapshots = createRedisSnapshotStore();
