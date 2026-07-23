import { and, asc, desc, eq, gt, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import { latestQuotes } from '../../db/schema/latest-quotes';
import { tickers } from '../../db/schema/tickers';
import { valuationCache } from '../../db/schema/valuation-cache';

export interface RangeFilter {
  min?: number;
  max?: number;
}

export interface ScreenerFilters {
  sectors?: string[];
  per?: RangeFilter;
  pbv?: RangeFilter;
  priceChangePercent?: RangeFilter;
  mktCap?: RangeFilter;
  price?: RangeFilter;
}

export type ScreenerSortField = 'ticker' | 'price' | 'changePercent' | 'mktCap' | 'per' | 'pbv';
export type SortDirection = 'asc' | 'desc';

export interface ScreenerSort {
  field: ScreenerSortField;
  direction: SortDirection;
}

const SORT_COLUMNS = {
  ticker: tickers.ticker,
  price: latestQuotes.price,
  changePercent: latestQuotes.changePercent,
  mktCap: latestQuotes.mktCap,
  per: valuationCache.per,
  pbv: valuationCache.pbv,
} as const;

function applyRange(
  column: SQL.Aliased | typeof tickers.ticker | unknown,
  range?: RangeFilter,
): SQL[] {
  if (!range) return [];
  const conds: SQL[] = [];
  // We use any of the typed Pg columns; drizzle accepts them via gte/lte.
  if (range.min !== undefined) conds.push(gte(column as never, range.min));
  if (range.max !== undefined) conds.push(lte(column as never, range.max));
  return conds;
}

export function buildScreenerConditions(filters: ScreenerFilters): SQL[] {
  const conditions: SQL[] = [eq(tickers.isActive, true)];

  if (filters.sectors && filters.sectors.length > 0) {
    conditions.push(inArray(tickers.sectorCode, filters.sectors));
  }
  conditions.push(...applyRange(latestQuotes.price, filters.price));
  conditions.push(...applyRange(latestQuotes.changePercent, filters.priceChangePercent));
  conditions.push(...applyRange(latestQuotes.mktCap, filters.mktCap));
  conditions.push(...applyRange(valuationCache.per, filters.per));
  conditions.push(...applyRange(valuationCache.pbv, filters.pbv));
  return conditions;
}

export function buildScreenerSort(sort: ScreenerSort) {
  const column = SORT_COLUMNS[sort.field];
  return sort.direction === 'asc' ? asc(column) : desc(column);
}

export function buildScreenerWhere(filters: ScreenerFilters): SQL | undefined {
  const conditions = buildScreenerConditions(filters);
  return and(...conditions);
}

// Cursor pagination — keyset on (sortValue, ticker) where ticker is the tiebreaker.
export interface ScreenerCursor {
  sortValue: number | string | null;
  ticker: string;
}

export function applyCursor(cursor: ScreenerCursor | null, sort: ScreenerSort): SQL | undefined {
  if (!cursor) return undefined;
  const column = SORT_COLUMNS[sort.field];
  if (sort.direction === 'asc') {
    if (cursor.sortValue === null) return gt(tickers.ticker, cursor.ticker);
    return sql`(${column}, ${tickers.ticker}) > (${cursor.sortValue}, ${cursor.ticker})`;
  }
  if (cursor.sortValue === null) return gt(tickers.ticker, cursor.ticker);
  return sql`(${column}, ${tickers.ticker}) < (${cursor.sortValue}, ${cursor.ticker})`;
}
