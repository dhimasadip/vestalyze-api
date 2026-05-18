import {
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { tickers } from './tickers';

export const aiSignalEnum = pgEnum('ai_signal', ['bullish', 'neutral', 'bearish']);

// Populated by Phase 6 worker (ai-signal.daily); Phase 3 dashboard renders teaser if present.
export const aiSignals = pgTable(
  'ai_signals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    ticker: text('ticker')
      .notNull()
      .references(() => tickers.ticker, { onDelete: 'cascade' }),
    signalDate: date('signal_date', { mode: 'string' }).notNull(),
    signal: aiSignalEnum('signal').notNull(),
    strength: integer('strength').notNull(),
    reason: text('reason'),
    modelVersion: text('model_version'),
    generatedAt: timestamp('generated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ai_signals_ticker_date_unique').on(t.ticker, t.signalDate),
    index('ai_signals_ticker_date_idx').on(t.ticker, t.signalDate),
  ],
);

export type AiSignal = typeof aiSignals.$inferSelect;
