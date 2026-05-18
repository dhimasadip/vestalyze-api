import { describe, it, expect } from 'vitest';
import { isMarketHoursWib, wibClock } from '../../src/utils/wib';

// IDX regular session: Mon–Fri 09:00–15:30 WIB (Asia/Jakarta, UTC+7).
// Test fixtures use explicit UTC instants to make the timezone math obvious.

describe('wib market-hours guard', () => {
  it('open Monday 09:00 WIB (= 02:00 UTC)', () => {
    expect(isMarketHoursWib(new Date('2026-05-18T02:00:00Z'))).toBe(true);
  });

  it('open Friday 15:30 WIB (= 08:30 UTC) — closing edge', () => {
    expect(isMarketHoursWib(new Date('2026-05-22T08:30:00Z'))).toBe(true);
  });

  it('closed Monday 08:59 WIB (one minute before open)', () => {
    expect(isMarketHoursWib(new Date('2026-05-18T01:59:00Z'))).toBe(false);
  });

  it('closed Friday 15:31 WIB (one minute after close)', () => {
    expect(isMarketHoursWib(new Date('2026-05-22T08:31:00Z'))).toBe(false);
  });

  it('closed Saturday 12:00 WIB', () => {
    expect(isMarketHoursWib(new Date('2026-05-23T05:00:00Z'))).toBe(false);
  });

  it('closed Sunday 10:00 WIB', () => {
    expect(isMarketHoursWib(new Date('2026-05-24T03:00:00Z'))).toBe(false);
  });

  it('wibClock returns Asia/Jakarta wall-clock', () => {
    const c = wibClock(new Date('2026-05-18T02:00:00Z'));
    expect(c.weekday).toBe(1); // Monday
    expect(c.hour).toBe(9);
    expect(c.minute).toBe(0);
  });
});
