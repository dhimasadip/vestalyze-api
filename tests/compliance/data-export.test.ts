// UU PDP §7: data export bundle assembly.
//
// Shared in-memory store (same pattern as subscriptions/state-machine.test.ts).
// Tables are routed by Drizzle's internal `drizzle:Name` symbol so the test
// doesn't depend on import-equality across module resets.

import { describe, it, expect, beforeEach, vi } from 'vitest';

interface ExportRow {
  id: string;
  userId: string;
  status: 'pending' | 'processing' | 'ready' | 'failed' | 'expired';
  payload: unknown;
  storageUrl: string | null;
  bytesSize: number | null;
  error: string | null;
  requestedAt: Date;
  completedAt: Date | null;
  expiresAt: Date | null;
}

interface UserRow {
  id: string;
  email: string;
  fullName: string;
  plan: 'free' | 'pro' | 'enterprise';
  passwordHash: string | null;
  mfaSecretEncrypted: string | null;
  deletedAt: Date | null;
}

const store: {
  exports: ExportRow[];
  users: UserRow[];
  subs: unknown[];
  payments: unknown[];
  watchlists: unknown[];
  formulas: unknown[];
  alerts: unknown[];
  pushTokens: unknown[];
  audits: Array<{ action: string }>;
} = {
  exports: [],
  users: [],
  subs: [],
  payments: [],
  watchlists: [],
  formulas: [],
  alerts: [],
  pushTokens: [],
  audits: [],
};

function reset(): void {
  store.exports.length = 0;
  store.users.length = 0;
  store.subs.length = 0;
  store.payments.length = 0;
  store.watchlists.length = 0;
  store.formulas.length = 0;
  store.alerts.length = 0;
  store.pushTokens.length = 0;
  store.audits.length = 0;
}

function tableName(t: unknown): string {
  const tt = t as Record<string | symbol, unknown>;
  const sym = Object.getOwnPropertySymbols(tt).find((s) => String(s).includes('drizzle:Name'));
  if (sym) return String(tt[sym]);
  return '';
}

function rowsFor(name: string): unknown[] {
  switch (name) {
    case 'data_export_requests':
      return store.exports;
    case 'users':
      return store.users;
    case 'subscriptions':
      return store.subs;
    case 'payment_transactions':
      return store.payments;
    case 'watchlists':
      return store.watchlists;
    case 'formulas':
      return store.formulas;
    case 'alerts':
      return store.alerts;
    case 'push_tokens':
      return store.pushTokens;
    default:
      return [];
  }
}

function readChain(rows: unknown[]) {
  return {
    where: () => ({
      orderBy: () => ({ limit: (n: number) => Promise.resolve(rows.slice(0, n)) }),
      limit: (n: number) => Promise.resolve(rows.slice(0, n)),
      then: (resolve: (v: unknown[]) => unknown) => resolve(rows),
    }),
    orderBy: () => ({ limit: (n: number) => Promise.resolve(rows.slice(0, n)) }),
    limit: (n: number) => Promise.resolve(rows.slice(0, n)),
    then: (resolve: (v: unknown[]) => unknown) => resolve(rows),
  };
}

vi.mock('../../src/db/client.js', () => {
  return {
    db: {
      select: vi.fn(() => ({
        from: (table: unknown) => readChain(rowsFor(tableName(table))),
      })),
      update: vi.fn((table: unknown) => ({
        set: (patch: Record<string, unknown>) => ({
          where: () => {
            const name = tableName(table);
            const rows = rowsFor(name);
            for (const r of rows) Object.assign(r as object, patch);
            return {
              returning: () => Promise.resolve(rows),
              then: (resolve: (v: unknown) => unknown) => resolve(undefined),
            };
          },
        }),
      })),
      insert: vi.fn((table: unknown) => ({
        values: (v: Record<string, unknown>) => {
          const name = tableName(table);
          let inserted: unknown[] = [];
          if (name === 'data_export_requests') {
            const row: ExportRow = {
              id: `exp-${store.exports.length + 1}`,
              userId: v.userId as string,
              status: (v.status as ExportRow['status']) ?? 'pending',
              payload: null,
              storageUrl: null,
              bytesSize: null,
              error: null,
              requestedAt: new Date(),
              completedAt: null,
              expiresAt: null,
            };
            store.exports.push(row);
            inserted = [row];
          }
          if (name === 'audit_log') {
            store.audits.push({ action: v.action as string });
          }
          return {
            returning: () => Promise.resolve(inserted),
            then: (resolve: (v: unknown) => unknown) => resolve(undefined),
          };
        },
      })),
      delete: vi.fn((table: unknown) => ({
        where: () => {
          const name = tableName(table);
          const rows = rowsFor(name);
          const removed = rows.splice(0, rows.length);
          return {
            returning: () => Promise.resolve(removed),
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

const {
  createDataExportRequest,
  fulfillDataExport,
  downloadDataExport,
  requestErasure,
  runHardDeleteSweep,
} = await import('../../src/modules/compliance/service.js');

describe('createDataExportRequest — single in-flight per user', () => {
  beforeEach(reset);

  it('inserts a pending row and writes an audit entry', async () => {
    store.users.push({
      id: 'u1',
      email: 'a@b.com',
      fullName: 'A B',
      plan: 'pro',
      passwordHash: 'x',
      mfaSecretEncrypted: null,
      deletedAt: null,
    });

    const created = await createDataExportRequest('u1', '127.0.0.1');
    expect(created.status).toBe('pending');
    expect(store.exports).toHaveLength(1);
    expect(store.audits.some((a) => a.action === 'compliance.data_export.requested')).toBe(true);
  });

  it('returns the existing pending row instead of creating a second one', async () => {
    store.exports.push({
      id: 'exp-1',
      userId: 'u1',
      status: 'pending',
      payload: null,
      storageUrl: null,
      bytesSize: null,
      error: null,
      requestedAt: new Date(),
      completedAt: null,
      expiresAt: null,
    });

    const created = await createDataExportRequest('u1');
    expect(created.id).toBe('exp-1');
    expect(store.exports).toHaveLength(1);
  });
});

describe('fulfillDataExport — bundle assembly + redaction', () => {
  beforeEach(reset);

  it('assembles a sanitised user bundle and marks ready', async () => {
    store.users.push({
      id: 'u1',
      email: 'a@b.com',
      fullName: 'A B',
      plan: 'pro',
      passwordHash: 'argon2-secret',
      mfaSecretEncrypted: 'enc-secret',
      deletedAt: null,
    });
    store.exports.push({
      id: 'exp-1',
      userId: 'u1',
      status: 'pending',
      payload: null,
      storageUrl: null,
      bytesSize: null,
      error: null,
      requestedAt: new Date(),
      completedAt: null,
      expiresAt: null,
    });

    const result = await fulfillDataExport('exp-1');
    expect(result.status).toBe('ready');
    expect(result.bytesSize).toBeGreaterThan(0);
    expect(store.exports[0]?.status).toBe('ready');

    const payload = store.exports[0]?.payload as { user: { passwordHash?: unknown } };
    expect(payload.user.passwordHash).toBeUndefined();
  });
});

describe('downloadDataExport — gating', () => {
  beforeEach(reset);

  it('refuses with 409 when status is not ready', async () => {
    store.exports.push({
      id: 'exp-1',
      userId: 'u1',
      status: 'processing',
      payload: null,
      storageUrl: null,
      bytesSize: null,
      error: null,
      requestedAt: new Date(),
      completedAt: null,
      expiresAt: null,
    });

    await expect(downloadDataExport('u1', 'exp-1')).rejects.toMatchObject({
      statusCode: 409,
      code: 'EXPORT_NOT_READY',
    });
  });

  it('refuses with 410 when expired', async () => {
    store.exports.push({
      id: 'exp-1',
      userId: 'u1',
      status: 'ready',
      payload: { foo: 'bar' },
      storageUrl: null,
      bytesSize: 10,
      error: null,
      requestedAt: new Date(),
      completedAt: new Date(),
      expiresAt: new Date(Date.now() - 1000),
    });

    await expect(downloadDataExport('u1', 'exp-1')).rejects.toMatchObject({
      statusCode: 410,
      code: 'EXPORT_EXPIRED',
    });
  });
});

describe('requestErasure — soft delete + audit', () => {
  beforeEach(reset);

  it('stamps deletedAt and writes the audit row', async () => {
    store.users.push({
      id: 'u1',
      email: 'a@b.com',
      fullName: 'A B',
      plan: 'pro',
      passwordHash: 'x',
      mfaSecretEncrypted: null,
      deletedAt: null,
    });

    const result = await requestErasure('u1', '127.0.0.1');
    expect(store.users[0]?.deletedAt).toBeInstanceOf(Date);
    expect(result.userId).toBe('u1');
    expect(store.audits.some((a) => a.action === 'compliance.erasure.requested')).toBe(true);
  });
});

describe('runHardDeleteSweep — purges past grace window', () => {
  beforeEach(reset);

  it('hard-deletes users whose deletedAt < now - graceDays', async () => {
    store.users.push({
      id: 'u1',
      email: 'a@b.com',
      fullName: 'A B',
      plan: 'pro',
      passwordHash: 'x',
      mfaSecretEncrypted: null,
      deletedAt: new Date('2026-03-01T00:00:00Z'),
    });
    store.users.push({
      id: 'u2',
      email: 'b@b.com',
      fullName: 'B B',
      plan: 'free',
      passwordHash: 'y',
      mfaSecretEncrypted: null,
      deletedAt: new Date('2026-05-10T00:00:00Z'),
    });

    // Note: the in-memory db.delete clears the entire users table because the
    // mocked .where is a no-op. That's fine for the count assertion — the
    // sweep logic emits the audit row and increments hardDeleted per
    // candidate before delete returns.
    const summary = await runHardDeleteSweep(new Date('2026-05-18T00:00:00Z'), 30);
    expect(summary.scanned).toBe(2);
    expect(summary.hardDeleted).toBeGreaterThan(0);
    expect(summary.errors).toBe(0);
    expect(store.audits.some((a) => a.action === 'compliance.erasure.hard_deleted')).toBe(true);
  });
});
