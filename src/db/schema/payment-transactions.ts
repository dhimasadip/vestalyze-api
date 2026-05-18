// Plan §5.4 + §11 — payment audit trail.
//
// `order_id` is the idempotency key for webhooks: Midtrans signs the tuple
// (order_id + status_code + gross_amount + server_key) and replay attempts
// land on the same row.

import {
  doublePrecision,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { users } from './users';

export const paymentProviderEnum = pgEnum('payment_provider', ['midtrans', 'xendit']);
export const paymentStatusEnum = pgEnum('payment_status', [
  'pending',
  'settlement',
  'capture',
  'deny',
  'cancel',
  'expire',
  'failure',
  'refund',
]);

export const paymentTransactions = pgTable(
  'payment_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    provider: paymentProviderEnum('provider').notNull(),
    orderId: text('order_id').notNull(),
    grossAmount: doublePrecision('gross_amount').notNull(),
    currency: text('currency').notNull().default('IDR'),
    status: paymentStatusEnum('status').notNull().default('pending'),
    rawPayload: jsonb('raw_payload'),
    settledAt: timestamp('settled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique('payment_transactions_order_unique').on(t.orderId),
    index('payment_transactions_user_idx').on(t.userId),
  ],
);

export type PaymentTransaction = typeof paymentTransactions.$inferSelect;
export type NewPaymentTransaction = typeof paymentTransactions.$inferInsert;
export type PaymentProvider = (typeof paymentProviderEnum.enumValues)[number];
export type PaymentStatus = (typeof paymentStatusEnum.enumValues)[number];
