import { and, asc, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client';
import { latestQuotes } from '../../db/schema/latest-quotes';
import { screenerPresets, type ScreenerPreset } from '../../db/schema/screener-presets';
import { tickers } from '../../db/schema/tickers';
import { valuationCache } from '../../db/schema/valuation-cache';
import type { UserPlan } from '../../db/schema/users';
import { quoteSnapshots } from '../../services/market-data/snapshots';
import {
  applyQuoteDelay,
  loadDelayedQuoteSnapshots,
  type DelayedQuoteView,
} from '../../utils/delay-shift';
import { decodeCursor, encodeCursor } from '../../utils/cursor';
import { HttpError } from '../../utils/http-error';
import {
  applyCursor,
  buildScreenerConditions,
  buildScreenerSort,
  type ScreenerCursor,
  type ScreenerFilters,
  type ScreenerSort,
} from './query-builder';

const DEFAULT_SORT: ScreenerSort = { field: 'ticker', direction: 'asc' };
const MAX_LIMIT = 200;

export interface ScreenerRow {
  ticker: string;
  name: string;
  sectorCode: string | null;
  quote: DelayedQuoteView | null;
  valuation: {
    per: number | null;
    pbv: number | null;
    badge: string | null;
  } | null;
}

export interface ScreenerResult {
  items: ScreenerRow[];
  nextCursor: string | null;
}

export interface RunScreenerInput {
  filters?: ScreenerFilters;
  sort?: ScreenerSort;
  limit?: number;
  cursor?: string;
}

export async function runScreener(
  input: RunScreenerInput,
  plan: UserPlan,
): Promise<ScreenerResult> {
  const limit = Math.min(Math.max(input.limit ?? 50, 1), MAX_LIMIT);
  const sort = input.sort ?? DEFAULT_SORT;
  const cursor = input.cursor ? decodeCursor<ScreenerCursor>(input.cursor) : null;

  const conditions = buildScreenerConditions(input.filters ?? {});
  const cursorCond = applyCursor(cursor, sort);
  if (cursorCond) conditions.push(cursorCond);

  const sortExpr = buildScreenerSort(sort);
  const tieBreaker = sort.direction === 'asc' ? asc(tickers.ticker) : desc(tickers.ticker);

  const rows = await db
    .select({ ticker: tickers, quote: latestQuotes, valuation: valuationCache })
    .from(tickers)
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, tickers.ticker))
    .leftJoin(valuationCache, eq(valuationCache.ticker, tickers.ticker))
    .where(and(...conditions))
    .orderBy(sortExpr, tieBreaker)
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const sliced = hasMore ? rows.slice(0, limit) : rows;
  const last = sliced[sliced.length - 1];

  const tickerSymbols = sliced.map((r) => r.ticker.ticker);
  const snapshotMap = await loadDelayedQuoteSnapshots(tickerSymbols, plan, quoteSnapshots);

  const items: ScreenerRow[] = sliced.map((r) => ({
    ticker: r.ticker.ticker,
    name: r.ticker.name,
    sectorCode: r.ticker.sectorCode,
    quote: r.quote
      ? applyQuoteDelay(
          {
            ts: r.quote.ts,
            price: r.quote.price,
            changeAbs: r.quote.changeAbs,
            changePercent: r.quote.changePercent,
            volume: r.quote.volume,
            mktCap: r.quote.mktCap,
          },
          plan,
          { snapshot: snapshotMap.get(r.ticker.ticker) ?? null },
        )
      : null,
    valuation: r.valuation
      ? { per: r.valuation.per, pbv: r.valuation.pbv, badge: r.valuation.badge }
      : null,
  }));

  let nextCursor: string | null = null;
  if (hasMore && last) {
    const sortValue = extractSortValue(last, sort.field);
    const payload: ScreenerCursor = { sortValue, ticker: last.ticker.ticker };
    nextCursor = encodeCursor(payload as unknown as Record<string, unknown>);
  }

  return { items, nextCursor };
}

function extractSortValue(
  row: {
    ticker: { ticker: string };
    quote: { price: number; changePercent: number; mktCap: number | null } | null;
    valuation: { per: number | null; pbv: number | null } | null;
  },
  field: ScreenerSort['field'],
): number | string | null {
  switch (field) {
    case 'ticker':
      return row.ticker.ticker;
    case 'price':
      return row.quote?.price ?? null;
    case 'changePercent':
      return row.quote?.changePercent ?? null;
    case 'mktCap':
      return row.quote?.mktCap ?? null;
    case 'per':
      return row.valuation?.per ?? null;
    case 'pbv':
      return row.valuation?.pbv ?? null;
  }
}

export interface PresetView {
  id: string;
  name: string;
  filters: ScreenerFilters;
  createdAt: string;
}

function viewPreset(p: ScreenerPreset): PresetView {
  return {
    id: p.id,
    name: p.name,
    filters: p.filters as ScreenerFilters,
    createdAt: p.createdAt.toISOString(),
  };
}

export async function listPresets(userId: string): Promise<PresetView[]> {
  const rows = await db
    .select()
    .from(screenerPresets)
    .where(eq(screenerPresets.userId, userId))
    .orderBy(desc(screenerPresets.createdAt));
  return rows.map(viewPreset);
}

export async function createPreset(
  userId: string,
  input: { name: string; filters: ScreenerFilters },
): Promise<PresetView> {
  const inserted = await db
    .insert(screenerPresets)
    .values({ userId, name: input.name, filters: input.filters })
    .returning();
  const row = inserted[0];
  if (!row) throw new Error('Failed to create preset');
  return viewPreset(row);
}

export async function deletePreset(userId: string, presetId: string): Promise<void> {
  const rows = await db
    .delete(screenerPresets)
    .where(and(eq(screenerPresets.id, presetId), eq(screenerPresets.userId, userId)))
    .returning({ id: screenerPresets.id });
  if (rows.length === 0) throw HttpError.notFound('Preset');
}
