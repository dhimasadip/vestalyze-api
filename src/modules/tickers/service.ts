import { and, asc, desc, eq, gt, ilike, or, sql } from 'drizzle-orm';
import { db } from '../../db/client';
import { financialHealthScores } from '../../db/schema/financial-health-scores';
import { latestQuotes, type LatestQuote } from '../../db/schema/latest-quotes';
import { sectors, type Sector } from '../../db/schema/sectors';
import { tickers, type Ticker } from '../../db/schema/tickers';
import { valuationCache, type ValuationCacheRow } from '../../db/schema/valuation-cache';
import type { UserPlan } from '../../db/schema/users';
import { cache } from '../../services/cache';
import { quoteSnapshots } from '../../services/market-data/snapshots';
import {
  applyQuoteDelay,
  loadDelayedQuoteSnapshots,
  type DelayedQuoteView,
} from '../../utils/delay-shift';
import { decodeCursor, encodeCursor } from '../../utils/cursor';
import { HttpError } from '../../utils/http-error';

const LIST_CACHE_TTL = 15 * 60;
const DETAIL_CACHE_TTL = 60;

export interface TickerSummary {
  ticker: string;
  name: string;
  sectorCode: string | null;
  subSector: string | null;
  lotSize: number;
  isActive: boolean;
}

export interface TickerDetail extends TickerSummary {
  listingDate: string | null;
  sector: { code: string; name: string } | null;
  quote: DelayedQuoteView | null;
  valuation: {
    per: number | null;
    pbv: number | null;
    evEbitda: number | null;
    psRatio: number | null;
    badge: string | null;
  } | null;
  financialHealth: {
    periodEnd: string;
    profitability: number | null;
    growth: number | null;
    valuation: number | null;
    liquidity: number | null;
    dividend: number | null;
    overall: number | null;
  } | null;
}

export interface ListTickersInput {
  q?: string;
  sector?: string;
  limit?: number;
  cursor?: string;
}

export interface PagedTickers {
  items: TickerSummary[];
  nextCursor: string | null;
}

function summary(t: Ticker): TickerSummary {
  return {
    ticker: t.ticker,
    name: t.name,
    sectorCode: t.sectorCode,
    subSector: t.subSector,
    lotSize: t.lotSize,
    isActive: t.isActive,
  };
}

function valuationView(v: ValuationCacheRow | null): TickerDetail['valuation'] {
  if (!v) return null;
  return {
    per: v.per,
    pbv: v.pbv,
    evEbitda: v.evEbitda,
    psRatio: v.psRatio,
    badge: v.badge,
  };
}

export async function listTickers(input: ListTickersInput): Promise<PagedTickers> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), 200);
  const after = input.cursor ? decodeCursor<{ ticker: string }>(input.cursor) : null;

  const conditions = [eq(tickers.isActive, true)];
  if (input.sector) conditions.push(eq(tickers.sectorCode, input.sector));
  if (input.q && input.q.trim().length > 0) {
    const needle = `%${input.q.trim()}%`;
    conditions.push(or(ilike(tickers.ticker, needle), ilike(tickers.name, needle)) ?? sql`true`);
  }
  if (after?.ticker) conditions.push(gt(tickers.ticker, after.ticker));

  const cacheable = !input.q && !after;
  const key = `tickers:list:s=${input.sector ?? ''}:limit=${limit}`;

  const loader = async () => {
    const rows = await db
      .select()
      .from(tickers)
      .where(and(...conditions))
      .orderBy(asc(tickers.ticker))
      .limit(limit + 1);
    const hasMore = rows.length > limit;
    const sliced = hasMore ? rows.slice(0, limit) : rows;
    const last = sliced[sliced.length - 1];
    return {
      items: sliced.map(summary),
      nextCursor: hasMore && last ? encodeCursor({ ticker: last.ticker }) : null,
    } satisfies PagedTickers;
  };

  return cacheable ? cache.cached(key, LIST_CACHE_TTL, loader) : loader();
}

export async function getTickerDetail(
  tickerSymbol: string,
  plan: UserPlan = 'free',
): Promise<TickerDetail> {
  const normalized = tickerSymbol.trim().toUpperCase();
  if (!/^[A-Z0-9]{1,8}$/.test(normalized)) {
    throw HttpError.badRequest('INVALID_TICKER', 'Format ticker tidak valid');
  }

  const rows = await db
    .select({
      ticker: tickers,
      sector: sectors,
      quote: latestQuotes,
      valuation: valuationCache,
    })
    .from(tickers)
    .leftJoin(sectors, eq(tickers.sectorCode, sectors.code))
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, tickers.ticker))
    .leftJoin(valuationCache, eq(valuationCache.ticker, tickers.ticker))
    .where(eq(tickers.ticker, normalized))
    .limit(1);

  const row = rows[0];
  if (!row) throw HttpError.notFound('Ticker');

  // Most-recent financial health score (one row per period_end; we want the latest period).
  const healthRows = await db
    .select()
    .from(financialHealthScores)
    .where(eq(financialHealthScores.ticker, normalized))
    .orderBy(desc(financialHealthScores.periodEnd))
    .limit(1);
  const health = healthRows[0] ?? null;

  const t = row.ticker;
  const sector: Sector | null = row.sector;
  const quote: LatestQuote | null = row.quote;

  // Free/Pro tiers serve a point-in-time snapshot from the Redis bucket;
  // enterprise gets the live row directly (no lookup).
  const snapshots = await loadDelayedQuoteSnapshots([normalized], plan, quoteSnapshots);
  const snapshot = snapshots.get(normalized) ?? null;

  return {
    ...summary(t),
    listingDate: t.listingDate,
    sector: sector ? { code: sector.code, name: sector.name } : null,
    quote: quote
      ? applyQuoteDelay(
          {
            ts: quote.ts,
            price: quote.price,
            changeAbs: quote.changeAbs,
            changePercent: quote.changePercent,
            volume: quote.volume,
            mktCap: quote.mktCap,
          },
          plan,
          { snapshot },
        )
      : null,
    valuation: valuationView(row.valuation),
    financialHealth: health
      ? {
          periodEnd: health.periodEnd,
          profitability: health.profitability,
          growth: health.growth,
          valuation: health.valuation,
          liquidity: health.liquidity,
          dividend: health.dividend,
          overall: health.overall,
        }
      : null,
  };
}

export async function getTickerDetailCached(
  tickerSymbol: string,
  plan: UserPlan = 'free',
): Promise<TickerDetail> {
  const key = `tickers:detail:${tickerSymbol.toUpperCase()}:plan=${plan}`;
  return cache.cached<TickerDetail>(key, DETAIL_CACHE_TTL, () =>
    getTickerDetail(tickerSymbol, plan),
  );
}

export async function invalidateTickerCaches(tickerSymbol?: string): Promise<void> {
  if (tickerSymbol) {
    const upper = tickerSymbol.toUpperCase();
    await Promise.all(
      (['free', 'pro', 'enterprise'] as const).map((p) =>
        cache.del(`tickers:detail:${upper}:plan=${p}`),
      ),
    );
  }
}
