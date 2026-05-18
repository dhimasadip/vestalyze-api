import { date, doublePrecision, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { tickers } from './tickers';

// Populated by Phase 7 — 5-axis z-score per ticker per sektor (rubrik PRD Appendix C).
export const financialHealthScores = pgTable(
  'financial_health_scores',
  {
    ticker: text('ticker')
      .notNull()
      .references(() => tickers.ticker, { onDelete: 'cascade' }),
    periodEnd: date('period_end', { mode: 'string' }).notNull(),
    profitability: doublePrecision('profitability'),
    growth: doublePrecision('growth'),
    valuation: doublePrecision('valuation'),
    liquidity: doublePrecision('liquidity'),
    dividend: doublePrecision('dividend'),
    overall: doublePrecision('overall'),
    computedAt: timestamp('computed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.ticker, t.periodEnd] })],
);

export type FinancialHealthScore = typeof financialHealthScores.$inferSelect;
