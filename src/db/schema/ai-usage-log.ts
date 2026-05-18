import {
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tickers } from './tickers';
import { users } from './users';

// Tokens/cost ledger for every Claude call made by vestalyze-worker (Phase 6+) or
// the API tier (chat in Phase 2 Bulan 5). user_id is NULL for system-generated
// rows like the daily ai-signal batch; populated for user-initiated chat.
export const aiUsageLog = pgTable(
  'ai_usage_log',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    model: text('model').notNull(),
    ticker: text('ticker').references(() => tickers.ticker, { onDelete: 'set null' }),
    purpose: text('purpose').notNull(),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    cacheReadTokens: integer('cache_read_tokens').notNull().default(0),
    cacheCreationTokens: integer('cache_creation_tokens').notNull().default(0),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    requestId: text('request_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('ai_usage_log_user_created_idx').on(t.userId, t.createdAt),
    index('ai_usage_log_purpose_created_idx').on(t.purpose, t.createdAt),
  ],
);

export type AiUsageLogEntry = typeof aiUsageLog.$inferSelect;
export type NewAiUsageLogEntry = typeof aiUsageLog.$inferInsert;
