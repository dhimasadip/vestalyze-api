import { sql } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { tickers } from './tickers';
import { users } from './users';

export const alertConditionEnum = pgEnum('alert_condition', ['above', 'below', 'touches']);

export const alerts = pgTable(
  'alerts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    ticker: text('ticker')
      .notNull()
      .references(() => tickers.ticker, { onDelete: 'cascade' }),
    condition: alertConditionEnum('condition').notNull(),
    targetPrice: doublePrecision('target_price').notNull(),
    channels: text('channels')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    note: text('note'),
    isActive: boolean('is_active').notNull().default(true),
    lastEvaluatedAt: timestamp('last_evaluated_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('alerts_user_idx').on(t.userId),
    index('alerts_active_ticker_idx').on(t.isActive, t.ticker),
  ],
);

export const alertHistory = pgTable(
  'alert_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    alertId: uuid('alert_id')
      .notNull()
      .references(() => alerts.id, { onDelete: 'cascade' }),
    triggeredAt: timestamp('triggered_at', { withTimezone: true }).notNull().defaultNow(),
    triggeredPrice: doublePrecision('triggered_price').notNull(),
    deliveredChannels: text('delivered_channels')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    notificationStatus: jsonb('notification_status'),
  },
  (t) => [index('alert_history_alert_idx').on(t.alertId)],
);

export type Alert = typeof alerts.$inferSelect;
export type NewAlert = typeof alerts.$inferInsert;
export type AlertHistoryEntry = typeof alertHistory.$inferSelect;
export type AlertCondition = (typeof alertConditionEnum.enumValues)[number];
