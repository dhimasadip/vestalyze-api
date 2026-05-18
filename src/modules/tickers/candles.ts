import { sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { HttpError } from '../../utils/http-error';

export type Timeframe = '1H' | '1D' | '1W' | '1M' | 'YTD' | '1Y';

interface TimeframeConfig {
  bucket: string;
  windowDays: number | 'ytd';
}

const TIMEFRAMES: Record<Timeframe, TimeframeConfig> = {
  '1H': { bucket: '1 hour', windowDays: 7 },
  '1D': { bucket: '1 day', windowDays: 90 },
  '1W': { bucket: '7 days', windowDays: 365 },
  '1M': { bucket: '30 days', windowDays: 365 * 3 },
  YTD: { bucket: '1 day', windowDays: 'ytd' },
  '1Y': { bucket: '1 day', windowDays: 365 },
};

export interface Candle {
  ts: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

function rangeFor(timeframe: Timeframe): { from: Date; to: Date } {
  const cfg = TIMEFRAMES[timeframe];
  const to = new Date();
  if (cfg.windowDays === 'ytd') {
    const from = new Date(Date.UTC(to.getUTCFullYear(), 0, 1));
    return { from, to };
  }
  return { from: new Date(to.getTime() - cfg.windowDays * 86_400_000), to };
}

export async function getCandles(tickerSymbol: string, timeframe: Timeframe): Promise<Candle[]> {
  const cfg = TIMEFRAMES[timeframe];
  if (!cfg) throw HttpError.badRequest('INVALID_TIMEFRAME', 'Timeframe tidak didukung');
  const ticker = tickerSymbol.toUpperCase();
  if (!/^[A-Z0-9]{1,8}$/.test(ticker)) {
    throw HttpError.badRequest('INVALID_TICKER', 'Format ticker tidak valid');
  }

  const { from, to } = rangeFor(timeframe);

  // TimescaleDB time_bucket + first/last aggregates (require TimescaleDB extension).
  const rows = await db.execute<{
    bucket: Date;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }>(sql`
    SELECT
      time_bucket(${cfg.bucket}::interval, ts) AS bucket,
      first(open, ts)::double precision AS open,
      max(high)::double precision AS high,
      min(low)::double precision AS low,
      last(close, ts)::double precision AS close,
      sum(volume)::bigint AS volume
    FROM ohlcv
    WHERE ticker = ${ticker}
      AND ts >= ${from.toISOString()}::timestamptz
      AND ts <= ${to.toISOString()}::timestamptz
    GROUP BY bucket
    ORDER BY bucket ASC
  `);

  return rows.rows.map((r) => ({
    ts: new Date(r.bucket).toISOString(),
    open: Number(r.open),
    high: Number(r.high),
    low: Number(r.low),
    close: Number(r.close),
    volume: Number(r.volume),
  }));
}
