import {
  date,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { fundamentalPeriodEnum } from './fundamentals';
import { tickers } from './tickers';

// Provenance / audit trail for Phase 7 fundamental.parse runs. Each row keeps
// the raw extracted payload (JSON from Claude tool-use) and source PDF URL so
// a parser-version regression can be replayed without re-fetching the PDF.
export const fundamentalRaw = pgTable(
  'fundamental_raw',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ticker: text('ticker')
      .notNull()
      .references(() => tickers.ticker, { onDelete: 'cascade' }),
    periodType: fundamentalPeriodEnum('period_type').notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    sourceUrl: text('source_url'),
    rawJson: jsonb('raw_json').notNull(),
    parserVersion: text('parser_version').notNull(),
    parsedAt: timestamp('parsed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('fundamental_raw_ticker_period_idx').on(t.ticker, t.periodEnd),
    index('fundamental_raw_parsed_at_idx').on(t.parsedAt),
  ],
);

export type FundamentalRaw = typeof fundamentalRaw.$inferSelect;
export type NewFundamentalRaw = typeof fundamentalRaw.$inferInsert;
