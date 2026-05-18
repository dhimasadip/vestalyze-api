import { describe, it, expect, beforeEach, vi } from 'vitest';
import { conditionMatches } from '../../src/workers/alert-evaluator';

describe('alert-evaluator condition logic', () => {
  it('above triggers when price >= target', () => {
    expect(conditionMatches('above', 1000, 999)).toBe(false);
    expect(conditionMatches('above', 1000, 1000)).toBe(true);
    expect(conditionMatches('above', 1000, 1500)).toBe(true);
  });

  it('below triggers when price <= target', () => {
    expect(conditionMatches('below', 1000, 1001)).toBe(false);
    expect(conditionMatches('below', 1000, 1000)).toBe(true);
    expect(conditionMatches('below', 1000, 500)).toBe(true);
  });

  it('touches uses 0.25% band around target', () => {
    // 0.25% of 1000 = 2.5 → band [997.5, 1002.5]
    expect(conditionMatches('touches', 1000, 1002.4)).toBe(true);
    expect(conditionMatches('touches', 1000, 997.6)).toBe(true);
    expect(conditionMatches('touches', 1000, 1003)).toBe(false);
    expect(conditionMatches('touches', 1000, 990)).toBe(false);
  });

  it('touches stays sensible at small target prices', () => {
    // band collapses to ~1e-9 floor → effectively equality
    expect(conditionMatches('touches', 0, 0)).toBe(true);
    expect(conditionMatches('touches', 0, 0.000001)).toBe(false);
  });
});

describe('alert-evaluator integration (mocked db + queue)', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
    // Stay inside market hours for these tests by disabling the guard.
    vi.stubEnv('ALERT_RESPECT_MARKET_HOURS', 'false');
  });

  it('matches alerts whose price meets the condition, skips recent dedup', async () => {
    const enqueued: unknown[] = [];

    vi.doMock('../../src/services/queue.js', () => ({
      enqueueAlertDispatch: vi.fn(async (data: unknown) => {
        enqueued.push(data);
      }),
      ALERT_DISPATCH_QUEUE: 'alert.dispatch',
      ALERT_EVALUATE_QUEUE: 'alert.evaluate',
    }));

    const updateChain = {
      set: vi.fn().mockReturnThis(),
      where: vi.fn().mockResolvedValue(undefined),
    };

    vi.doMock('../../src/db/client.js', () => ({
      db: {
        // First select: scan batch
        // Second select: recent triggers
        select: vi
          .fn()
          .mockImplementationOnce(() => ({
            from: () => ({
              leftJoin: () => ({
                where: () =>
                  Promise.resolve([
                    {
                      id: 'a1',
                      ticker: 'BBCA',
                      condition: 'above',
                      targetPrice: 9000,
                      channels: ['email'],
                      isActive: true,
                      price: 9500, // matches
                    },
                    {
                      id: 'a2',
                      ticker: 'TLKM',
                      condition: 'above',
                      targetPrice: 5000,
                      channels: ['email'],
                      isActive: true,
                      price: 4000, // does not match
                    },
                    {
                      id: 'a3',
                      ticker: 'ANTM',
                      condition: 'below',
                      targetPrice: 2000,
                      channels: ['email'],
                      isActive: true,
                      price: 1800, // matches but dedup'd
                    },
                  ]),
              }),
            }),
          }))
          .mockImplementationOnce(() => ({
            from: () => ({
              where: () => ({
                orderBy: () => Promise.resolve([{ alertId: 'a3' }]),
              }),
            }),
          })),
        update: vi.fn(() => updateChain),
      },
      pool: {},
      pingDb: vi.fn(),
      closeDb: vi.fn(),
    }));

    const { runAlertEvaluator } = await import('../../src/workers/alert-evaluator');
    const summary = await runAlertEvaluator();

    expect(summary.skippedMarketClosed).toBe(false);
    expect(summary.scanned).toBe(3);
    expect(summary.matched).toBe(2);
    expect(summary.dispatched).toBe(1);
    expect(summary.errors).toBe(0);
    expect(enqueued).toHaveLength(1);
    expect((enqueued[0] as { alertId: string }).alertId).toBe('a1');
    expect(updateChain.set).toHaveBeenCalledOnce();
  });

  it('returns market-closed no-op when guard active and outside hours', async () => {
    vi.stubEnv('ALERT_RESPECT_MARKET_HOURS', 'true');

    // Stub the WIB clock to Saturday noon — markets closed.
    vi.doMock('../../src/utils/wib.js', () => ({
      isMarketHoursWib: () => false,
      wibClock: () => ({ weekday: 6, hour: 12, minute: 0 }),
    }));

    vi.doMock('../../src/services/queue.js', () => ({
      enqueueAlertDispatch: vi.fn(),
      ALERT_DISPATCH_QUEUE: 'alert.dispatch',
      ALERT_EVALUATE_QUEUE: 'alert.evaluate',
    }));

    vi.doMock('../../src/db/client.js', () => ({
      db: { select: vi.fn(), update: vi.fn() },
      pool: {},
      pingDb: vi.fn(),
      closeDb: vi.fn(),
    }));

    const { runAlertEvaluator } = await import('../../src/workers/alert-evaluator');
    const summary = await runAlertEvaluator();
    expect(summary.skippedMarketClosed).toBe(true);
    expect(summary.scanned).toBe(0);
    expect(summary.dispatched).toBe(0);
  });
});
