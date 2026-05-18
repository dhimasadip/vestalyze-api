import { bigint, doublePrecision, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { tickers } from './tickers';

export const latestQuotes = pgTable('latest_quotes', {
  ticker: text('ticker')
    .primaryKey()
    .references(() => tickers.ticker, { onDelete: 'cascade' }),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  price: doublePrecision('price').notNull(),
  changeAbs: doublePrecision('change_abs').notNull().default(0),
  changePercent: doublePrecision('change_percent').notNull().default(0),
  volume: bigint('volume', { mode: 'number' }).notNull().default(0),
  mktCap: doublePrecision('mkt_cap'),
});

export type LatestQuote = typeof latestQuotes.$inferSelect;
export type NewLatestQuote = typeof latestQuotes.$inferInsert;
