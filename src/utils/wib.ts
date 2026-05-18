// IDX market-hours guard in Asia/Jakarta (WIB, UTC+07:00 — no DST).
// Used by the alert evaluator to keep the 60s scan a no-op outside market hours
// (PRD §8.1, plan §10 Phase 9).

import { DEFAULT_TIMEZONE } from '../config/constants.js';

interface WibClock {
  weekday: number; // 0=Sun..6=Sat (JS convention)
  hour: number;
  minute: number;
}

const TWO_DIGIT_FORMAT = new Intl.DateTimeFormat('en-GB', {
  timeZone: DEFAULT_TIMEZONE,
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

function partsToClock(parts: Intl.DateTimeFormatPart[]): WibClock {
  const lookup = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const weekday = WEEKDAY_MAP[lookup.weekday ?? 'Sun'] ?? 0;
  const hour = Number(lookup.hour ?? '0');
  const minute = Number(lookup.minute ?? '0');
  return { weekday, hour, minute };
}

export function wibClock(now: Date = new Date()): WibClock {
  return partsToClock(TWO_DIGIT_FORMAT.formatToParts(now));
}

// IDX regular session: Mon–Fri 09:00–15:30 WIB (PRD §8.1). The 15:30 cutoff is
// inclusive so a 15:30:00 tick still scans.
const MARKET_OPEN_MIN = 9 * 60;
const MARKET_CLOSE_MIN = 15 * 60 + 30;

export function isMarketHoursWib(now: Date = new Date()): boolean {
  const c = wibClock(now);
  if (c.weekday < 1 || c.weekday > 5) return false;
  const m = c.hour * 60 + c.minute;
  return m >= MARKET_OPEN_MIN && m <= MARKET_CLOSE_MIN;
}
