import type { UserPlan } from '../db/schema/users';
import type { QuoteSnapshot, QuoteSnapshotStore } from '../services/market-data/snapshots';

// Plan §7.4: tier-aware quote delay applied at the response layer, not in storage.
//   free       → price as of (now − 15min)
//   pro        → price as of (now − 5min) best-effort
//   enterprise → live (≤60s, treated as 0)
export const TIER_QUOTE_DELAY_SECONDS: Record<UserPlan, number> = {
  free: 15 * 60,
  pro: 5 * 60,
  enterprise: 0,
};

export interface DelayedQuoteView {
  ts: string;
  price: number;
  changeAbs: number;
  changePercent: number;
  volume: number;
  mktCap: number | null;
  delaySeconds: number;
  isDelayed: boolean;
  // 'snapshot' = served from the Redis snapshot bucket at (now − delay).
  // 'live'     = bucket miss (no warm history yet); fell back to latest_quotes.
  // The FE can show "data tertunda" badge regardless; this distinguishes
  // "tertunda + verified historical" from "tertunda + best-effort fallback".
  source: 'snapshot' | 'live';
}

export interface QuoteInput {
  ts: Date;
  price: number;
  changeAbs: number;
  changePercent: number;
  volume: number;
  mktCap: number | null;
}

export interface ApplyQuoteDelayOptions {
  // When provided and the tier has a non-zero delay, this point-in-time
  // snapshot replaces the live row. Callers batch-fetch snapshots via
  // `loadDelayedQuoteSnapshots` so a listing isn't N Redis round-trips.
  snapshot?: QuoteSnapshot | null;
}

export function applyQuoteDelay(
  quote: QuoteInput,
  plan: UserPlan,
  options: ApplyQuoteDelayOptions = {},
): DelayedQuoteView {
  const delaySeconds = TIER_QUOTE_DELAY_SECONDS[plan];
  const isDelayed = delaySeconds > 0;

  if (isDelayed && options.snapshot) {
    const s = options.snapshot;
    return {
      ts: new Date(s.ts).toISOString(),
      price: s.price,
      changeAbs: s.changeAbs,
      changePercent: s.changePercent,
      volume: s.volume,
      mktCap: s.mktCap,
      delaySeconds,
      isDelayed: true,
      source: 'snapshot',
    };
  }

  return {
    ts: quote.ts.toISOString(),
    price: quote.price,
    changeAbs: quote.changeAbs,
    changePercent: quote.changePercent,
    volume: quote.volume,
    mktCap: quote.mktCap,
    delaySeconds,
    isDelayed,
    source: 'live',
  };
}

export function planFromRequest(plan: UserPlan | undefined): UserPlan {
  return plan ?? 'free';
}

// Batch-fetches the as-of snapshot for each ticker in one Redis pipeline call.
// Returns an empty map for enterprise (no delay → no lookup) and for empty
// inputs. The map key is always uppercase.
export async function loadDelayedQuoteSnapshots(
  tickers: string[],
  plan: UserPlan,
  store: QuoteSnapshotStore,
  now: Date = new Date(),
): Promise<Map<string, QuoteSnapshot>> {
  const delaySeconds = TIER_QUOTE_DELAY_SECONDS[plan];
  if (delaySeconds === 0 || tickers.length === 0) return new Map();
  const asOf = new Date(now.getTime() - delaySeconds * 1000);
  return store.lookupManyAsOf(tickers, asOf);
}
