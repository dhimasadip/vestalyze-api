// subscription.renew — BullMQ cron worker (plan §8.1, §11).
//
// One tick fires on SUBSCRIPTION_RENEW_INTERVAL_MS (default 24h) and:
//   1. moves any 'active' row past `current_period_end` to 'grace'
//   2. moves any 'grace' row past `current_period_end + grace` to 'expired'
//      and downgrades users.plan to 'free' with an audit row
//   3. moves any 'cancelled' row past `current_period_end` to 'expired' and
//      downgrades users.plan
//
// The state machine implementation lives in modules/subscriptions/service.ts
// — this file is a thin wrapper so the BullMQ + cron infra stays decoupled
// from the domain logic (mirrors alert-evaluator.ts ↔ alerts service).

import { env } from '../config/env.js';
import { runSubscriptionRenew, type RenewSummary } from '../modules/subscriptions/service.js';

export type { RenewSummary } from '../modules/subscriptions/service.js';

export async function processSubscriptionRenew(): Promise<RenewSummary> {
  return runSubscriptionRenew(new Date(), env.SUBSCRIPTION_GRACE_HOURS);
}
