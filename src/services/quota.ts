// Per-user daily quota for tier-bounded actions (PRD §6, §7).
// Used today for AI signal generation and ticker analyses; the helper is
// general so future per-user counters (CSV exports, comparison saves) plug in
// without new infra.
//
// Reset cadence: 00:00 WIB (Asia/Jakarta), not UTC — see plan §3.4. The day
// stamp is computed via Intl on a single Date object so a request at 23:59:59
// WIB and 00:00:01 WIB land in different buckets even though they're only 2s
// apart in UTC.
//
// Storage: Redis INCR + EXPIRE per `userId:day:counter`. TTL is bounded to the
// seconds remaining to the next midnight WIB, so an unused bucket auto-clears.

import { redis } from './redis.js';
import { HttpError } from '../utils/http-error.js';
import { TIER_AI_SIGNAL_DAILY, TIER_TICKER_ANALYSIS_DAILY } from '../utils/tier-limits.js';
import type { UserPlan } from '../db/schema/users.js';
import { DEFAULT_TIMEZONE } from '../config/constants.js';

export type QuotaKey = 'ai-signal' | 'ticker-analysis';

const QUOTA_TABLE: Record<QuotaKey, Record<UserPlan, number>> = {
  'ai-signal': TIER_AI_SIGNAL_DAILY,
  'ticker-analysis': TIER_TICKER_ANALYSIS_DAILY,
};

const WIB_DAY_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: DEFAULT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// "2026-05-18" — en-CA gives ISO-style yyyy-mm-dd which sorts correctly.
export function wibDayStamp(now: Date = new Date()): string {
  return WIB_DAY_FORMAT.format(now);
}

// Seconds until the next 00:00 WIB. Computed by formatting `now` against
// Asia/Jakarta then comparing to the next-midnight Date built from the WIB
// stamp + UTC offset (+07:00, no DST).
export function secondsUntilNextWibMidnight(now: Date = new Date()): number {
  const stamp = wibDayStamp(now);
  const [y, m, d] = stamp.split('-').map(Number);
  // Asia/Jakarta is UTC+07:00 always. Next midnight WIB = next day 00:00 WIB
  // = next day 17:00 UTC of the previous UTC day. Simplest: build a Date at
  // (y, m-1, d+1, 00:00:00 WIB) by subtracting the 7h offset.
  const nextMidnightUtcMs = Date.UTC(y!, (m ?? 1) - 1, (d ?? 1) + 1, 0, 0, 0) - 7 * 60 * 60 * 1000;
  return Math.max(1, Math.ceil((nextMidnightUtcMs - now.getTime()) / 1000));
}

export interface QuotaResult {
  key: QuotaKey;
  limit: number;
  used: number;
  remaining: number;
  resetSeconds: number;
  allowed: boolean;
}

// Increment then check — favours the more accurate post-increment count over a
// check-then-increment race window. If the user is at the limit, the bucket is
// still bumped (cheap one-op INCR) but the response carries `allowed: false`
// and the caller throws.
export async function consumeQuota(
  userId: string,
  plan: UserPlan,
  key: QuotaKey,
): Promise<QuotaResult> {
  const limit = QUOTA_TABLE[key][plan];
  const stamp = wibDayStamp();
  const redisKey = `vestalyze:quota:${key}:${userId}:${stamp}`;
  const used = await redis.incr(redisKey);
  if (used === 1) {
    await redis.expire(redisKey, secondsUntilNextWibMidnight());
  }
  const remaining = Math.max(0, limit - used);
  return {
    key,
    limit,
    used,
    remaining,
    resetSeconds: secondsUntilNextWibMidnight(),
    allowed: used <= limit,
  };
}

// Read-only — for /me/usage style endpoints. Does not bump the counter.
export async function peekQuota(
  userId: string,
  plan: UserPlan,
  key: QuotaKey,
): Promise<QuotaResult> {
  const limit = QUOTA_TABLE[key][plan];
  const stamp = wibDayStamp();
  const redisKey = `vestalyze:quota:${key}:${userId}:${stamp}`;
  const raw = await redis.get(redisKey);
  const used = raw ? Number(raw) : 0;
  return {
    key,
    limit,
    used,
    remaining: Math.max(0, limit - used),
    resetSeconds: secondsUntilNextWibMidnight(),
    allowed: used < limit,
  };
}

// Route helper: enforce + throw 429 on exhaustion. Returns the post-consume
// counters so the caller can stamp response headers.
export async function enforceQuota(
  userId: string,
  plan: UserPlan,
  key: QuotaKey,
): Promise<QuotaResult> {
  const result = await consumeQuota(userId, plan, key);
  if (!result.allowed) {
    throw new HttpError(
      429,
      'QUOTA_EXCEEDED',
      `Kuota harian ${key} habis untuk tier ${plan}. Reset di 00:00 WIB.`,
      { quota: result },
    );
  }
  return result;
}
