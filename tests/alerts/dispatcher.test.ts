import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { AlertDispatchJobData } from '../../src/services/queue';

function makeData(overrides: Partial<AlertDispatchJobData> = {}): AlertDispatchJobData {
  return {
    alertId: '00000000-0000-0000-0000-000000000001',
    ticker: 'BBCA',
    triggeredPrice: 9500,
    condition: 'above',
    channels: ['email'],
    triggeredAt: new Date('2026-05-16T03:00:00Z').toISOString(),
    ...overrides,
  };
}

describe('alert-dispatcher channel fanout', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.unstubAllEnvs();
  });

  it('records email success in alert_history', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const sendEmail = vi.fn(async () => undefined);

    vi.doMock('../../src/services/email/index.js', () => ({
      email: { send: sendEmail },
    }));
    vi.doMock('../../src/services/push/fcm.js', () => ({
      push: { send: vi.fn() },
    }));
    vi.doMock('../../src/services/sms/zenziva.js', () => ({
      sms: { send: vi.fn() },
    }));

    vi.doMock('../../src/db/client.js', () => ({
      db: {
        select: vi.fn(() => ({
          from: () => ({
            innerJoin: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([
                    {
                      userId: 'u1',
                      note: null,
                      email: 'user@example.com',
                      fullName: 'User Satu',
                      plan: 'free',
                    },
                  ]),
              }),
            }),
          }),
        })),
        insert: vi.fn(() => ({
          values: (v: Record<string, unknown>) => {
            inserted.push(v);
            return Promise.resolve();
          },
        })),
      },
      pool: {},
      pingDb: vi.fn(),
      closeDb: vi.fn(),
    }));

    const { processAlertDispatch } = await import('../../src/workers/alert-dispatcher');
    const result = await processAlertDispatch(makeData());

    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendEmail.mock.calls[0]?.[0]?.to).toBe('user@example.com');
    expect(result.delivered).toEqual(['email']);
    expect(result.status.email?.status).toBe('ok');
    expect(inserted).toHaveLength(1);
    expect(inserted[0]?.deliveredChannels).toEqual(['email']);
  });

  it('captures email failure in notification_status without throwing', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const sendEmail = vi.fn(async () => {
      throw new Error('sendgrid 500');
    });

    vi.doMock('../../src/services/email/index.js', () => ({
      email: { send: sendEmail },
    }));
    vi.doMock('../../src/services/push/fcm.js', () => ({
      push: { send: vi.fn() },
    }));
    vi.doMock('../../src/services/sms/zenziva.js', () => ({
      sms: { send: vi.fn() },
    }));
    vi.doMock('../../src/db/client.js', () => ({
      db: {
        select: vi.fn(() => ({
          from: () => ({
            innerJoin: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([
                    {
                      userId: 'u1',
                      note: null,
                      email: 'user@example.com',
                      fullName: 'User Satu',
                      plan: 'pro',
                    },
                  ]),
              }),
            }),
          }),
        })),
        insert: vi.fn(() => ({
          values: (v: Record<string, unknown>) => {
            inserted.push(v);
            return Promise.resolve();
          },
        })),
      },
      pool: {},
      pingDb: vi.fn(),
      closeDb: vi.fn(),
    }));

    const { processAlertDispatch } = await import('../../src/workers/alert-dispatcher');
    const result = await processAlertDispatch(makeData());

    expect(result.delivered).toEqual([]);
    expect(result.status.email?.status).toBe('failed');
    expect(result.status.email?.error).toContain('sendgrid 500');
    expect(inserted[0]?.deliveredChannels).toEqual([]);
  });

  it('skips SMS for non-enterprise plans (downgrade-resistant)', async () => {
    const inserted: Array<Record<string, unknown>> = [];
    const sendSms = vi.fn();

    vi.doMock('../../src/services/email/index.js', () => ({
      email: { send: vi.fn(async () => undefined) },
    }));
    vi.doMock('../../src/services/push/fcm.js', () => ({
      push: { send: vi.fn() },
    }));
    vi.doMock('../../src/services/sms/zenziva.js', () => ({
      sms: { send: sendSms },
    }));
    vi.doMock('../../src/db/client.js', () => ({
      db: {
        select: vi.fn(() => ({
          from: () => ({
            innerJoin: () => ({
              where: () => ({
                limit: () =>
                  Promise.resolve([
                    {
                      userId: 'u1',
                      note: null,
                      email: 'user@example.com',
                      fullName: 'User Satu',
                      plan: 'pro', // not enterprise
                    },
                  ]),
              }),
            }),
          }),
        })),
        insert: vi.fn(() => ({
          values: (v: Record<string, unknown>) => {
            inserted.push(v);
            return Promise.resolve();
          },
        })),
      },
      pool: {},
      pingDb: vi.fn(),
      closeDb: vi.fn(),
    }));

    const { processAlertDispatch } = await import('../../src/workers/alert-dispatcher');
    const result = await processAlertDispatch(makeData({ channels: ['email', 'sms'] }));

    expect(sendSms).not.toHaveBeenCalled();
    expect(result.status.sms?.status).toBe('skipped');
    expect(result.status.sms?.error).toBe('sms_requires_enterprise');
    expect(result.delivered).toEqual(['email']);
  });

  it('reports push skipped when no tokens registered', async () => {
    vi.doMock('../../src/services/email/index.js', () => ({
      email: { send: vi.fn() },
    }));
    vi.doMock('../../src/services/push/fcm.js', () => ({
      push: { send: vi.fn() },
    }));
    vi.doMock('../../src/services/sms/zenziva.js', () => ({
      sms: { send: vi.fn() },
    }));
    vi.doMock('../../src/db/client.js', () => ({
      db: {
        select: vi
          .fn()
          // first call: fetchAlertOwner
          .mockImplementationOnce(() => ({
            from: () => ({
              innerJoin: () => ({
                where: () => ({
                  limit: () =>
                    Promise.resolve([
                      {
                        userId: 'u1',
                        note: null,
                        email: 'user@example.com',
                        fullName: 'User Satu',
                        plan: 'pro',
                      },
                    ]),
                }),
              }),
            }),
          }))
          // second call: fetchPushTokens
          .mockImplementationOnce(() => ({
            from: () => ({
              where: () => Promise.resolve([]),
            }),
          })),
        insert: vi.fn(() => ({ values: () => Promise.resolve() })),
      },
      pool: {},
      pingDb: vi.fn(),
      closeDb: vi.fn(),
    }));

    const { processAlertDispatch } = await import('../../src/workers/alert-dispatcher');
    const result = await processAlertDispatch(makeData({ channels: ['push'] }));

    expect(result.status.push?.status).toBe('skipped');
    expect(result.status.push?.error).toBe('no_push_tokens');
  });
});
