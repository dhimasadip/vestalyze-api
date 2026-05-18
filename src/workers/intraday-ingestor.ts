// market-data.intraday — BullMQ cron worker (plan §8.2, §10 Phase 10).
//
// One tick fires every INTRADAY_INGESTOR_INTERVAL_MS (default 60s) during IDX
// market hours and:
//   1. fetches every active ticker symbol from `tickers`
//   2. asks the configured MarketDataAdapter for a current quote
//   3. upserts `latest_quotes` (one row per ticker, latest wins)
//   4. pushes a fresh QuoteSnapshot into the Redis ZSET so the delay-shift
//      layer can serve free=−15min / pro=−5min / enterprise=live reads
//
// Outside market hours the tick is a no-op unless
// INTRADAY_RESPECT_MARKET_HOURS=false. Per-ticker errors are captured and
// reported in the summary but never abort the batch.

import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { latestQuotes } from '../db/schema/latest-quotes.js';
import { tickers } from '../db/schema/tickers.js';
import { env } from '../config/env.js';
import { marketData } from '../services/market-data/index.js';
import {
  quoteSnapshots,
  type QuoteSnapshot,
  type QuoteSnapshotStore,
} from '../services/market-data/snapshots.js';
import type { MarketDataAdapter } from '../services/market-data/adapter.js';
import { isMarketHoursWib } from '../utils/wib.js';

// Adapters share an HTTP/WebSocket client; we cap concurrency so a 700-ticker
// universe doesn't spawn 700 in-flight requests on each tick.
const FETCH_CONCURRENCY = 16;

export interface IntradayIngestorSummary {
  scanned: number;
  upserted: number;
  bucketed: number;
  errors: number;
  skippedMarketClosed: boolean;
  durationMs: number;
  adapter: string;
}

export interface IntradayIngestorDeps {
  adapter?: MarketDataAdapter;
  snapshots?: QuoteSnapshotStore;
  respectMarketHours?: boolean;
  tickerList?: string[];
}

async function fetchActiveTickers(): Promise<string[]> {
  const rows = await db
    .select({ ticker: tickers.ticker })
    .from(tickers)
    .where(eq(tickers.isActive, true));
  return rows.map((r) => r.ticker);
}

async function upsertLatestQuote(snap: QuoteSnapshot): Promise<void> {
  const ts = new Date(snap.ts);
  await db
    .insert(latestQuotes)
    .values({
      ticker: snap.ticker,
      ts,
      price: snap.price,
      changeAbs: snap.changeAbs,
      changePercent: snap.changePercent,
      volume: snap.volume,
      mktCap: snap.mktCap,
    })
    .onConflictDoUpdate({
      target: latestQuotes.ticker,
      set: {
        ts,
        price: snap.price,
        changeAbs: snap.changeAbs,
        changePercent: snap.changePercent,
        volume: snap.volume,
        mktCap: snap.mktCap,
      },
    });
}

export async function runIntradayIngestor(
  deps: IntradayIngestorDeps = {},
): Promise<IntradayIngestorSummary> {
  const started = Date.now();
  const respectMarketHours = deps.respectMarketHours ?? env.INTRADAY_RESPECT_MARKET_HOURS;
  const adapter = deps.adapter ?? marketData;
  const store = deps.snapshots ?? quoteSnapshots;

  if (respectMarketHours && !isMarketHoursWib()) {
    return {
      scanned: 0,
      upserted: 0,
      bucketed: 0,
      errors: 0,
      skippedMarketClosed: true,
      durationMs: Date.now() - started,
      adapter: adapter.name,
    };
  }

  const tickerList = deps.tickerList ?? (await fetchActiveTickers());
  let upserted = 0;
  let errors = 0;
  const successful: QuoteSnapshot[] = [];

  for (let i = 0; i < tickerList.length; i += FETCH_CONCURRENCY) {
    const slice = tickerList.slice(i, i + FETCH_CONCURRENCY);
    const fetched = await Promise.all(
      slice.map(async (t) => {
        try {
          const q = await adapter.fetchQuote(t);
          if (!q) return null;
          return {
            ticker: t.toUpperCase(),
            ts: q.ts.getTime(),
            price: q.price,
            changeAbs: q.changeAbs,
            changePercent: q.changePercent,
            volume: q.volume,
            mktCap: q.mktCap ?? null,
          } satisfies QuoteSnapshot;
        } catch {
          errors += 1;
          return null;
        }
      }),
    );

    for (const snap of fetched) {
      if (!snap) continue;
      try {
        await upsertLatestQuote(snap);
        upserted += 1;
        successful.push(snap);
      } catch {
        errors += 1;
      }
    }
  }

  let bucketed = 0;
  if (successful.length > 0) {
    try {
      await store.pushMany(successful);
      bucketed = successful.length;
    } catch {
      // Snapshot push failure shouldn't poison the tick — latest_quotes is
      // already updated, so live reads still work. Free/Pro tiers just keep
      // seeing the previous snapshot bucket until the next successful push.
      errors += 1;
    }
  }

  return {
    scanned: tickerList.length,
    upserted,
    bucketed,
    errors,
    skippedMarketClosed: false,
    durationMs: Date.now() - started,
    adapter: adapter.name,
  };
}
