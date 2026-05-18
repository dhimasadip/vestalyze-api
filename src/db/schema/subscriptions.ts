// Plan §5.4 + §11 — subscription lifecycle.
//
// State machine: trial → active → grace → cancelled / expired. The renew
// worker shepherds rows between states; the checkout/cancel endpoints write
// the initial transitions.

import { index, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { userPlanEnum, users } from './users';

export const subscriptionStatusEnum = pgEnum('subscription_status', [
  'trial',
  'active',
  'grace',
  'cancelled',
  'expired',
]);

export const billingCycleEnum = pgEnum('billing_cycle', ['monthly', 'yearly']);

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    plan: userPlanEnum('plan').notNull(),
    status: subscriptionStatusEnum('status').notNull().default('trial'),
    billingCycle: billingCycleEnum('billing_cycle').notNull(),
    currentPeriodStart: timestamp('current_period_start', { withTimezone: true }).notNull(),
    currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }).notNull(),
    // External provider id once the subscription is confirmed paid. Midtrans
    // returns this in the recurring subscription create response.
    midtransSubscriptionId: text('midtrans_subscription_id'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('subscriptions_user_idx').on(t.userId),
    index('subscriptions_status_idx').on(t.status, t.currentPeriodEnd),
  ],
);

export type Subscription = typeof subscriptions.$inferSelect;
export type NewSubscription = typeof subscriptions.$inferInsert;
export type SubscriptionStatus = (typeof subscriptionStatusEnum.enumValues)[number];
export type BillingCycle = (typeof billingCycleEnum.enumValues)[number];
