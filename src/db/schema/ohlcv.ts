import {
  bigint,
  doublePrecision,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const ohlcv = pgTable(
  'ohlcv',
  {
    ticker: text('ticker').notNull(),
    ts: timestamp('ts', { withTimezone: true }).notNull(),
    open: doublePrecision('open').notNull(),
    high: doublePrecision('high').notNull(),
    low: doublePrecision('low').notNull(),
    close: doublePrecision('close').notNull(),
    volume: bigint('volume', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.ticker, t.ts] }),
    index('ohlcv_ticker_ts_brin_idx').using('brin', t.ticker, t.ts),
  ],
);

export type OhlcvBar = typeof ohlcv.$inferSelect;
export type NewOhlcvBar = typeof ohlcv.$inferInsert;
