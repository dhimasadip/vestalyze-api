// UU PDP (UU No. 27/2022) compliance — data export + right to erasure.
// Plan §12: "data export (async, ZIP→S3 signed URL→email, 7-day expiry),
// right to erasure (soft delete + 30-day hard delete cron)".
//
// For MVP the export is a JSON bundle stored inline in
// `data_export_requests.payload`. When the S3 wiring lands, the worker
// switches to writing a ZIP to S3 and populating `storage_url` instead.
// Either way the route returns a tokenised download link with a 7-day TTL.

import { and, desc, eq, inArray, isNotNull, lt } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { env } from '../../config/env.js';
import { users } from '../../db/schema/users.js';
import {
  dataExportRequests,
  type DataExportRequest,
} from '../../db/schema/data-export-requests.js';
import { refreshTokens } from '../../db/schema/refresh-tokens.js';
import { watchlists } from '../../db/schema/watchlists.js';
import { formulas } from '../../db/schema/formulas.js';
import { alerts } from '../../db/schema/alerts.js';
import { pushTokens } from '../../db/schema/push-tokens.js';
import { subscriptions } from '../../db/schema/subscriptions.js';
import { paymentTransactions } from '../../db/schema/payment-transactions.js';
import { recordAudit } from '../../services/audit.js';
import { HttpError } from '../../utils/http-error.js';

export interface DataExportRequestView {
  id: string;
  status: DataExportRequest['status'];
  requestedAt: string;
  completedAt: string | null;
  expiresAt: string | null;
  bytesSize: number | null;
  storageUrl: string | null;
  // Set only on the create response so the FE can poll without listing.
  downloadUrl?: string;
}

function view(req: DataExportRequest): DataExportRequestView {
  return {
    id: req.id,
    status: req.status,
    requestedAt: req.requestedAt.toISOString(),
    completedAt: req.completedAt?.toISOString() ?? null,
    expiresAt: req.expiresAt?.toISOString() ?? null,
    bytesSize: req.bytesSize ?? null,
    storageUrl: req.storageUrl ?? null,
  };
}

export async function createDataExportRequest(
  userId: string,
  actorIp?: string | null,
): Promise<DataExportRequestView> {
  // Throttle: if there's already an in-flight request, return that one rather
  // than fanning out a second bundle assembly. A finished request can still
  // be re-fetched via /me/exports/:id so this is not a hard block.
  const existing = await db
    .select()
    .from(dataExportRequests)
    .where(
      and(
        eq(dataExportRequests.userId, userId),
        inArray(dataExportRequests.status, ['pending', 'processing']),
      ),
    )
    .orderBy(desc(dataExportRequests.requestedAt))
    .limit(1);

  if (existing[0]) {
    return view(existing[0]);
  }

  const [inserted] = await db
    .insert(dataExportRequests)
    .values({ userId, status: 'pending' })
    .returning();
  if (!inserted) throw new Error('Failed to insert data_export_requests row');

  await recordAudit({
    userId,
    actorIp: actorIp ?? null,
    action: 'compliance.data_export.requested',
    resourceType: 'data_export_request',
    resourceId: inserted.id,
  });

  return view(inserted);
}

export async function getDataExportRequest(
  userId: string,
  id: string,
): Promise<DataExportRequestView> {
  const rows = await db
    .select()
    .from(dataExportRequests)
    .where(and(eq(dataExportRequests.id, id), eq(dataExportRequests.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw HttpError.notFound('Data export request');
  return view(row);
}

export async function listDataExportRequests(userId: string): Promise<DataExportRequestView[]> {
  const rows = await db
    .select()
    .from(dataExportRequests)
    .where(eq(dataExportRequests.userId, userId))
    .orderBy(desc(dataExportRequests.requestedAt))
    .limit(20);
  return rows.map(view);
}

// Body returned to the user when they hit /me/export/:id/download. For inline
// (MVP) storage we return the payload directly; for S3 the worker populates
// storage_url and the route 302-redirects.
export async function downloadDataExport(
  userId: string,
  id: string,
): Promise<
  { kind: 'inline'; payload: unknown; bytesSize: number | null } | { kind: 'redirect'; url: string }
> {
  const rows = await db
    .select()
    .from(dataExportRequests)
    .where(and(eq(dataExportRequests.id, id), eq(dataExportRequests.userId, userId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw HttpError.notFound('Data export request');
  if (row.status !== 'ready') {
    throw new HttpError(409, 'EXPORT_NOT_READY', `Export status: ${row.status}`);
  }
  if (row.expiresAt && row.expiresAt.getTime() < Date.now()) {
    throw new HttpError(410, 'EXPORT_EXPIRED', 'Tautan export telah kedaluwarsa');
  }
  if (row.storageUrl) {
    return { kind: 'redirect', url: row.storageUrl };
  }
  return { kind: 'inline', payload: row.payload, bytesSize: row.bytesSize };
}

// Called by the user.export worker. Gathers everything addressable to the
// user and writes the bundle into `payload`. Sets expires_at +
// DATA_EXPORT_DOWNLOAD_TTL_HOURS.
export async function fulfillDataExport(requestId: string): Promise<DataExportRequestView> {
  const requestRows = await db
    .select()
    .from(dataExportRequests)
    .where(eq(dataExportRequests.id, requestId))
    .limit(1);
  const request = requestRows[0];
  if (!request) throw new Error(`data_export_request ${requestId} not found`);

  await db
    .update(dataExportRequests)
    .set({ status: 'processing' })
    .where(eq(dataExportRequests.id, requestId));

  try {
    const bundle = await assembleUserBundle(request.userId);
    const serialised = JSON.stringify(bundle);
    const bytesSize = Buffer.byteLength(serialised, 'utf8');
    const expiresAt = new Date(Date.now() + env.DATA_EXPORT_DOWNLOAD_TTL_HOURS * 60 * 60 * 1000);
    const [updated] = await db
      .update(dataExportRequests)
      .set({
        status: 'ready',
        payload: bundle,
        bytesSize,
        completedAt: new Date(),
        expiresAt,
      })
      .where(eq(dataExportRequests.id, requestId))
      .returning();
    if (!updated) throw new Error('Failed to mark export ready');
    await recordAudit({
      userId: request.userId,
      action: 'compliance.data_export.ready',
      resourceType: 'data_export_request',
      resourceId: requestId,
      after: { bytesSize },
    });
    return view(updated);
  } catch (err) {
    const [updated] = await db
      .update(dataExportRequests)
      .set({
        status: 'failed',
        error: err instanceof Error ? err.message : String(err),
        completedAt: new Date(),
      })
      .where(eq(dataExportRequests.id, requestId))
      .returning();
    await recordAudit({
      userId: request.userId,
      action: 'compliance.data_export.failed',
      resourceType: 'data_export_request',
      resourceId: requestId,
      after: { error: err instanceof Error ? err.message : String(err) },
    });
    if (!updated) throw err;
    throw err;
  }
}

interface UserBundle {
  meta: { exportedAt: string; userId: string; version: number };
  user: unknown;
  subscriptions: unknown;
  payments: unknown;
  watchlists: unknown;
  formulas: unknown;
  alerts: unknown;
  pushTokens: unknown;
}

async function assembleUserBundle(userId: string): Promise<UserBundle> {
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  const subscriptionRows = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId));
  const paymentRows = await db
    .select()
    .from(paymentTransactions)
    .where(eq(paymentTransactions.userId, userId));
  const watchlistRows = await db.select().from(watchlists).where(eq(watchlists.userId, userId));
  const formulaRows = await db.select().from(formulas).where(eq(formulas.userId, userId));
  const alertRows = await db.select().from(alerts).where(eq(alerts.userId, userId));
  const pushTokenRows = await db.select().from(pushTokens).where(eq(pushTokens.userId, userId));

  // Strip secrets — passwordHash and MFA secret never leave the DB.
  const sanitisedUser = userRow
    ? {
        ...userRow,
        passwordHash: undefined,
        mfaSecretEncrypted: undefined,
      }
    : null;
  // Payment payloads contain provider-side notification data; raw_payload is
  // user data per UU PDP but we redact any signature-bearing fields.
  const sanitisedPayments = paymentRows.map((p) => ({
    ...p,
    rawPayload: redactPaymentPayload(p.rawPayload),
  }));

  return {
    meta: { exportedAt: new Date().toISOString(), userId, version: 1 },
    user: sanitisedUser,
    subscriptions: subscriptionRows,
    payments: sanitisedPayments,
    watchlists: watchlistRows,
    formulas: formulaRows,
    alerts: alertRows,
    pushTokens: pushTokenRows.map((t) => ({ ...t, fcmToken: '[redacted]' })),
  };
}

function redactPaymentPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== 'object') return payload;
  const copy: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
  for (const k of ['signature_key', 'card', 'masked_card', 'card_token']) {
    if (k in copy) copy[k] = '[redacted]';
  }
  return copy;
}

// --- Right to erasure ----------------------------------------------------

export interface ErasureResult {
  userId: string;
  deletedAt: string;
  hardDeleteAfter: string;
}

// Soft delete. The auth plugin refuses requests for users where deletedAt is
// set so a soft-deleted user can't continue using their access token; refresh
// tokens are revoked so future refresh attempts fail.
export async function requestErasure(
  userId: string,
  actorIp?: string | null,
): Promise<ErasureResult> {
  const now = new Date();
  const [updated] = await db
    .update(users)
    .set({ deletedAt: now, updatedAt: now })
    .where(eq(users.id, userId))
    .returning();
  if (!updated) throw HttpError.notFound('User');

  await db.update(refreshTokens).set({ revokedAt: now }).where(eq(refreshTokens.userId, userId));

  await recordAudit({
    userId,
    actorIp: actorIp ?? null,
    action: 'compliance.erasure.requested',
    resourceType: 'user',
    resourceId: userId,
    after: { deletedAt: now.toISOString() },
  });

  const hardDeleteAfter = new Date(
    now.getTime() + env.ERASURE_HARD_DELETE_AFTER_DAYS * 24 * 60 * 60 * 1000,
  );

  return {
    userId,
    deletedAt: now.toISOString(),
    hardDeleteAfter: hardDeleteAfter.toISOString(),
  };
}

export interface HardDeleteSummary {
  scanned: number;
  hardDeleted: number;
  errors: number;
  durationMs: number;
}

// Cron worker. Hard-deletes users whose deletedAt < now - ERASURE_HARD_DELETE_AFTER_DAYS.
// Most user-owned tables already CASCADE off users.id; audit rows are kept by
// design (audit retention is 7 years per PRD §7).
export async function runHardDeleteSweep(
  now: Date = new Date(),
  graceDays: number = env.ERASURE_HARD_DELETE_AFTER_DAYS,
): Promise<HardDeleteSummary> {
  const t0 = Date.now();
  const cutoff = new Date(now.getTime() - graceDays * 24 * 60 * 60 * 1000);
  const candidates = await db
    .select({ id: users.id })
    .from(users)
    .where(and(isNotNull(users.deletedAt), lt(users.deletedAt, cutoff)))
    .limit(500);

  let hardDeleted = 0;
  let errors = 0;
  for (const candidate of candidates) {
    try {
      await db.delete(users).where(eq(users.id, candidate.id));
      hardDeleted += 1;
      await recordAudit({
        userId: candidate.id,
        action: 'compliance.erasure.hard_deleted',
        resourceType: 'user',
        resourceId: candidate.id,
      });
    } catch (err) {
      errors += 1;
      console.error('[compliance] hard-delete failed', candidate.id, err);
    }
  }

  return {
    scanned: candidates.length,
    hardDeleted,
    errors,
    durationMs: Date.now() - t0,
  };
}
