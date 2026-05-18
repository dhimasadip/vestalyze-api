import {
  date,
  doublePrecision,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { tickers } from './tickers';

export const fundamentalPeriodEnum = pgEnum('fundamental_period_type', ['Q', 'Y']);

// Phase 4 placeholder so the formula engine and screener can resolve fundamental
// variables (returns NULL until Phase 7 fundamental parser populates rows).
// Plan §5.2 lists 50+ columns — this is the working subset that the dev formula
// catalog depends on; Phase 7 adds the rest.
export const fundamentals = pgTable(
  'fundamentals',
  {
    ticker: text('ticker')
      .notNull()
      .references(() => tickers.ticker, { onDelete: 'cascade' }),
    periodType: fundamentalPeriodEnum('period_type').notNull(),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    revenue: doublePrecision('revenue'),
    grossProfit: doublePrecision('gross_profit'),
    operatingIncome: doublePrecision('operating_income'),
    netIncome: doublePrecision('net_income'),
    eps: doublePrecision('eps'),
    equity: doublePrecision('equity'),
    totalAssets: doublePrecision('total_assets'),
    totalDebt: doublePrecision('total_debt'),
    currentAssets: doublePrecision('current_assets'),
    currentLiabilities: doublePrecision('current_liabilities'),
    ocf: doublePrecision('ocf'),
    dividendPerShare: doublePrecision('dividend_per_share'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ticker, t.periodType, t.periodEnd] })],
);

export type Fundamental = typeof fundamentals.$inferSelect;
export type FundamentalPeriodType = (typeof fundamentalPeriodEnum.enumValues)[number];
