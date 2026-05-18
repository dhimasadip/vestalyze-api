import type { UserPlan } from '../db/schema/users';

// Mirror of apps/web/src/lib/constants.ts (plan §7.2 — duplication is intentional,
// parity verified via contract test in Phase 12).

export const TIER_COMPARISON_LIMITS: Record<UserPlan, number> = {
  free: 2,
  pro: 5,
  enterprise: 10,
};

export const TIER_WATCHLIST_LIMITS: Record<UserPlan, { lists: number; tickersPerList: number }> = {
  free: { lists: 1, tickersPerList: 10 },
  pro: { lists: 5, tickersPerList: 30 },
  enterprise: { lists: 20, tickersPerList: 100 },
};

export const TIER_FORMULA_LIMITS: Record<UserPlan, number> = {
  free: 3,
  pro: 25,
  enterprise: 100,
};

export type AlertChannel = 'email' | 'push' | 'sms';
export const TIER_ALERT_LIMITS: Record<UserPlan, { count: number; channels: AlertChannel[] }> = {
  free: { count: 3, channels: ['email'] },
  pro: { count: 25, channels: ['email', 'push'] },
  enterprise: { count: 100, channels: ['email', 'push', 'sms'] },
};

export const TIER_TICKER_ANALYSIS_DAILY: Record<UserPlan, number> = {
  free: 10,
  pro: 100,
  enterprise: 1000,
};

export const TIER_AI_SIGNAL_DAILY: Record<UserPlan, number> = {
  free: 5,
  pro: 50,
  enterprise: 500,
};

// Plan §11 — subscription pricing. Amounts in IDR (Midtrans gross_amount).
// Free plan has no checkout path so it is omitted from the table. Numbers
// mirror the marketing site / PRD §10 pricing — adjust here, not per-route.
export type PaidPlan = Exclude<UserPlan, 'free'>;
export type BillingCycle = 'monthly' | 'yearly';

export const TIER_PRICING_IDR: Record<PaidPlan, Record<BillingCycle, number>> = {
  pro: {
    monthly: 99_000,
    yearly: 990_000,
  },
  enterprise: {
    monthly: 499_000,
    yearly: 4_990_000,
  },
};

export function priceFor(plan: PaidPlan, cycle: BillingCycle): number {
  return TIER_PRICING_IDR[plan][cycle];
}
