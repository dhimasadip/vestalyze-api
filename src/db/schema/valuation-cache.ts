import { doublePrecision, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { tickers } from './tickers';

// Populated by Phase 7 (financial-health.score) — Phase 3 just JOINs against it,
// so all metric columns are nullable.
export const valuationCache = pgTable('valuation_cache', {
  ticker: text('ticker')
    .primaryKey()
    .references(() => tickers.ticker, { onDelete: 'cascade' }),
  per: doublePrecision('per'),
  pbv: doublePrecision('pbv'),
  evEbitda: doublePrecision('ev_ebitda'),
  psRatio: doublePrecision('ps_ratio'),
  badge: text('badge'),
  computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
});

export type ValuationCacheRow = typeof valuationCache.$inferSelect;
