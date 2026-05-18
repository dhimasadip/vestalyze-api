import { vi, describe, it, expect, beforeEach } from 'vitest';

const dbSelect = vi.fn();
const dbInsert = vi.fn();
const dbUpdate = vi.fn();

vi.mock('../../src/db/client', () => ({
  db: { select: dbSelect, insert: dbInsert, update: dbUpdate },
  pool: {},
  pingDb: async () => true,
  closeDb: async () => undefined,
}));

vi.mock('../../src/services/audit', () => ({
  recordAudit: vi.fn(async () => undefined),
}));

const { refresh } = await import('../../src/modules/auth/service');
const { recordAudit } = await import('../../src/services/audit');

function selectReturning(rows: unknown[]) {
  return {
    from: () => ({
      where: () => ({ limit: () => Promise.resolve(rows) }),
    }),
  };
}

function insertChain(returningRows: unknown[] = []) {
  return {
    values: () => {
      const result: Record<string, unknown> & { then?: unknown } = {
        returning: () => Promise.resolve(returningRows),
      };
      result.then = (resolve: (value: undefined) => void) => resolve(undefined);
      return result;
    },
  };
}

function updateChain() {
  return {
    set: () => ({ where: () => Promise.resolve(undefined) }),
  };
}

const baseUser = {
  id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  email: 'test@vestalyze.id',
  passwordHash: 'irrelevant',
  fullName: 'Test User',
  plan: 'free' as const,
  preferredTicker: null,
  emailVerifiedAt: null,
  mfaEnabled: false,
  mfaSecretEncrypted: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  deletedAt: null,
};

const baseRecord = {
  id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
  userId: baseUser.id,
  tokenHash: 'hash-placeholder',
  familyId: 'cccccccc-cccc-cccc-cccc-cccccccccccc',
  expiresAt: new Date(Date.now() + 86_400_000),
  revokedAt: null as Date | null,
  replacedBy: null,
  userAgent: null,
  ip: null,
  createdAt: new Date(),
};

beforeEach(() => {
  dbSelect.mockReset();
  dbInsert.mockReset();
  dbUpdate.mockReset();
  vi.mocked(recordAudit).mockClear();
});

describe('refresh token rotation', () => {
  it('rotates a valid refresh token: revokes old, issues new', async () => {
    dbSelect
      .mockReturnValueOnce(selectReturning([baseRecord]))
      .mockReturnValueOnce(selectReturning([baseUser]));
    dbInsert.mockReturnValue(insertChain([{ id: 'new-rt-id' }]));
    dbUpdate.mockReturnValue(updateChain());

    const tokens = await refresh('original-token', { ip: '127.0.0.1', userAgent: 'test' });

    expect(tokens.refreshToken).toBeTruthy();
    expect(tokens.refreshToken).not.toEqual('original-token');
    expect(tokens.accessToken.split('.').length).toBe(3);
    expect(dbInsert).toHaveBeenCalledTimes(1);
    expect(dbUpdate).toHaveBeenCalledTimes(1);
  });

  it('reusing a revoked token revokes the whole family and throws REFRESH_REUSED', async () => {
    const revoked = { ...baseRecord, revokedAt: new Date() };
    dbSelect.mockReturnValueOnce(selectReturning([revoked]));
    dbUpdate.mockReturnValue(updateChain());

    await expect(refresh('reused-token', { ip: '1.1.1.1', userAgent: 't' })).rejects.toMatchObject({
      code: 'REFRESH_REUSED',
      statusCode: 401,
    });

    expect(dbUpdate).toHaveBeenCalledTimes(1);
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'auth.refresh.reused' }),
    );
  });

  it('rejects an unknown refresh token', async () => {
    dbSelect.mockReturnValueOnce(selectReturning([]));

    await expect(refresh('nope', { ip: '1.1.1.1' })).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
    });
  });

  it('rejects an expired refresh token', async () => {
    const expired = { ...baseRecord, expiresAt: new Date(Date.now() - 1000) };
    dbSelect.mockReturnValueOnce(selectReturning([expired]));

    await expect(refresh('exp', { ip: '1.1.1.1' })).rejects.toMatchObject({
      code: 'REFRESH_EXPIRED',
    });
  });

  it('rejects when the user has been deleted', async () => {
    const deletedUser = { ...baseUser, deletedAt: new Date() };
    dbSelect
      .mockReturnValueOnce(selectReturning([baseRecord]))
      .mockReturnValueOnce(selectReturning([deletedUser]));

    await expect(refresh('valid-token', { ip: '1.1.1.1' })).rejects.toMatchObject({
      code: 'REFRESH_INVALID',
    });
  });
});
