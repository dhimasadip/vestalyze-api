// Plan §11 state machine: trial → active → grace → cancelled/expired.
//
// Uses a single shared in-memory store + a single vi.mock setup. Each test
// repopulates the store via beforeEach. Tables are matched by drizzle's
// internal name symbol so we don't depend on import-equality across module
// resets.

import { describe, it, expect, beforeEach, vi } from 'vitest';

type Plan = 'free' | 'pro' | 'enterprise';
type SubStatus = 'trial' | 'active' | 'grace' | 'cancelled' | 'expired';

interface SubRow {
  id: string;
  userId: string;
  plan: Plan;
  status: SubStatus;
  billingCycle: 'monthly' | 'yearly';
  currentPeriodStart: Date;
  currentPeriodEnd: Date;
  cancelledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}
interface UserRow {
  id: string;
  email: string;
  fullName: string;
  plan: Plan;
}
interface TxRow {
  id: string;
  userId: string;
  provider: 'midtrans' | 'xendit';
  orderId: string;
  status: string;
  grossAmount: number;
  rawPayload: unknown;
  settledAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const store: { subs: SubRow[]; users: UserRow[]; txs: TxRow[]; audits: Array<{ action: string }> } =
  {
    subs: [],
    users: [],
    txs: [],
    audits: [],
  };

function reset(): void {
  store.subs.length = 0;
  store.users.length = 0;
  store.txs.length = 0;
  store.audits.length = 0;
}

function tableName(t: unknown): string {
  const tt = t as Record<string | symbol, unknown>;
  const sym = Object.getOwnPropertySymbols(tt).find((s) => String(s).includes('drizzle:Name'));
  if (sym) return String(tt[sym]);
  // Drizzle also exposes `.tableName` via config in some versions
  const cfg = (tt as { _?: { name?: string } })._;
  return cfg?.name ?? '';
}

function readChain(rows: unknown[]) {
  return {
    orderBy: () => ({ limit: (n: number) => Promise.resolve(rows.slice(0, n)) }),
    limit: (n: number) => Promise.resolve(rows.slice(0, n)),
    then: (resolve: (v: unknown[]) => unknown) => resolve(rows),
  };
}

vi.mock('../../src/db/client.js', () => {
  return {
    db: {
      select: vi.fn(() => ({
        from: (table: unknown) => ({
          where: () => {
            const name = tableName(table);
            if (name === 'subscriptions') return readChain(store.subs);
            if (name === 'users') return readChain(store.users);
            if (name === 'payment_transactions') return readChain(store.txs);
            return readChain([]);
          },
        }),
      })),
      update: vi.fn((table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => {
            const name = tableName(table);
            if (name === 'subscriptions') {
              for (const sub of store.subs) Object.assign(sub, patch);
            }
            if (name === 'users') {
              for (const u of store.users) Object.assign(u, patch);
            }
            if (name === 'payment_transactions') {
              for (const t of store.txs) Object.assign(t, patch);
            }
            const out =
              name === 'subscriptions'
                ? store.subs
                : name === 'payment_transactions'
                  ? store.txs
                  : [];
            return {
              returning: () => Promise.resolve(out),
              then: (resolve: (v: unknown) => unknown) => resolve(undefined),
            };
          },
        }),
      })),
      insert: vi.fn((table: unknown) => ({
        values: (v: Record<string, unknown>) => {
          let inserted: unknown[] = [];
          const name = tableName(table);
          if (name === 'subscriptions') {
            const sub: SubRow = {
              id: `sub-${store.subs.length + 1}`,
              userId: v.userId as string,
              plan: v.plan as Plan,
              status: (v.status as SubStatus) ?? 'active',
              billingCycle: v.billingCycle as 'monthly' | 'yearly',
              currentPeriodStart: v.currentPeriodStart as Date,
              currentPeriodEnd: v.currentPeriodEnd as Date,
              cancelledAt: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            store.subs.push(sub);
            inserted = [sub];
          }
          if (name === 'payment_transactions') {
            const tx: TxRow = {
              id: `tx-${store.txs.length + 1}`,
              userId: v.userId as string,
              provider: v.provider as 'midtrans' | 'xendit',
              orderId: v.orderId as string,
              status: (v.status as string) ?? 'pending',
              grossAmount: v.grossAmount as number,
              rawPayload: v.rawPayload,
              settledAt: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            };
            store.txs.push(tx);
            inserted = [tx];
          }
          if (name === 'audit_log') {
            store.audits.push({ action: v.action as string });
            inserted = [];
          }
          return {
            returning: () => Promise.resolve(inserted),
            then: (resolve: (v: unknown) => unknown) => resolve(undefined),
          };
        },
      })),
    },
    pool: {},
    pingDb: vi.fn(),
    closeDb: vi.fn(),
  };
});

const { applyPaymentEvent, runSubscriptionRenew } =
  await import('../../src/modules/subscriptions/service');

describe('applyPaymentEvent — webhook idempotency + plan upgrade', () => {
  beforeEach(reset);

  it('settles a pending transaction, provisions the subscription, and upgrades users.plan', async () => {
    store.users.push({ id: 'u1', email: 'a@b.com', fullName: 'A B', plan: 'free' });
    store.txs.push({
      id: 'tx-1',
      userId: 'u1',
      provider: 'midtrans',
      orderId: 'order-1',
      status: 'pending',
      grossAmount: 99000,
      rawPayload: { plan: 'pro', cycle: 'monthly' },
      settledAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await applyPaymentEvent({
      orderId: 'order-1',
      status: 'settlement',
      grossAmount: 99000,
      providerReference: 'mt-1',
      raw: { mock: true },
      provider: 'midtrans',
    });

    expect(result.alreadyProcessed).toBe(false);
    expect(store.subs).toHaveLength(1);
    expect(store.subs[0]?.plan).toBe('pro');
    expect(store.subs[0]?.status).toBe('active');
    expect(store.users[0]?.plan).toBe('pro');
    expect(store.audits.some((a) => a.action === 'subscription.settled')).toBe(true);
  });

  it('replayed webhook with identical status is a no-op', async () => {
    store.users.push({ id: 'u1', email: 'a@b.com', fullName: 'A B', plan: 'pro' });
    store.txs.push({
      id: 'tx-1',
      userId: 'u1',
      provider: 'midtrans',
      orderId: 'order-1',
      status: 'settlement',
      grossAmount: 99000,
      rawPayload: { plan: 'pro', cycle: 'monthly' },
      settledAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await applyPaymentEvent({
      orderId: 'order-1',
      status: 'settlement',
      grossAmount: 99000,
      providerReference: 'mt-1',
      raw: {},
      provider: 'midtrans',
    });

    expect(result.alreadyProcessed).toBe(true);
    expect(store.subs).toHaveLength(0);
  });

  it('does not regress settled → pending on late replay', async () => {
    store.users.push({ id: 'u1', email: 'a@b.com', fullName: 'A B', plan: 'pro' });
    store.txs.push({
      id: 'tx-1',
      userId: 'u1',
      provider: 'midtrans',
      orderId: 'order-1',
      status: 'settlement',
      grossAmount: 99000,
      rawPayload: { plan: 'pro', cycle: 'monthly' },
      settledAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const result = await applyPaymentEvent({
      orderId: 'order-1',
      status: 'pending',
      grossAmount: 99000,
      providerReference: 'mt-1',
      raw: {},
      provider: 'midtrans',
    });

    expect(result.alreadyProcessed).toBe(true);
    expect(store.txs[0]?.status).toBe('settlement');
  });
});

describe('runSubscriptionRenew — state machine cron', () => {
  beforeEach(reset);

  it('moves active rows past period end to grace', async () => {
    store.users.push({ id: 'u1', email: 'a@b.com', fullName: 'A B', plan: 'pro' });
    store.subs.push({
      id: 'sub-1',
      userId: 'u1',
      plan: 'pro',
      status: 'active',
      billingCycle: 'monthly',
      currentPeriodStart: new Date('2026-04-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-05-01T00:00:00Z'),
      cancelledAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const summary = await runSubscriptionRenew(new Date('2026-05-10T00:00:00Z'), 72);

    expect(summary.movedToGrace).toBe(1);
    expect(summary.expired).toBe(0);
    expect(store.subs[0]?.status).toBe('grace');
    expect(store.users[0]?.plan).toBe('pro');
  });

  it('expires grace rows past grace cutoff and downgrades user to free', async () => {
    store.users.push({ id: 'u1', email: 'a@b.com', fullName: 'A B', plan: 'pro' });
    store.subs.push({
      id: 'sub-1',
      userId: 'u1',
      plan: 'pro',
      status: 'grace',
      billingCycle: 'monthly',
      currentPeriodStart: new Date('2026-04-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-05-06T00:00:00Z'),
      cancelledAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const summary = await runSubscriptionRenew(new Date('2026-05-10T00:00:00Z'), 72);

    expect(summary.expired).toBe(1);
    expect(summary.downgraded).toBe(1);
    expect(store.subs[0]?.status).toBe('expired');
    expect(store.users[0]?.plan).toBe('free');
  });

  it('expires cancelled rows that have reached period end', async () => {
    store.users.push({ id: 'u1', email: 'a@b.com', fullName: 'A B', plan: 'pro' });
    store.subs.push({
      id: 'sub-1',
      userId: 'u1',
      plan: 'pro',
      status: 'cancelled',
      billingCycle: 'monthly',
      currentPeriodStart: new Date('2026-04-01T00:00:00Z'),
      currentPeriodEnd: new Date('2026-05-01T00:00:00Z'),
      cancelledAt: new Date('2026-04-15T00:00:00Z'),
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    const summary = await runSubscriptionRenew(new Date('2026-05-10T00:00:00Z'), 72);

    expect(summary.expired).toBe(1);
    expect(store.subs[0]?.status).toBe('expired');
    expect(store.users[0]?.plan).toBe('free');
  });
});
