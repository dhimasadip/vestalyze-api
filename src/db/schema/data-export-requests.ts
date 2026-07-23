// UU PDP (UU No. 27/2022) — GDPR-style data export. One row per export
// request; the `user.export` worker fills `payload` (and optionally
// `storage_url` when S3 is wired) when the bundle is ready. PRD §7 specifies
// a 7-day expiry on the download link.

import { bigint, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users } from './users';

export const dataExportStatusEnum = pgEnum('data_export_status', [
  'pending',
  'processing',
  'ready',
  'failed',
  'expired',
]);

export const dataExportRequests = pgTable(
  'data_export_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    status: dataExportStatusEnum('status').notNull().default('pending'),
    // Inline bundle for MVP — gigabytes-of-OHLCV per user would call for S3
    // instead. `storage_url` is populated by the worker when S3 is wired.
    payload: jsonb('payload'),
    storageUrl: text('storage_url'),
    bytesSize: bigint('bytes_size', { mode: 'number' }),
    error: text('error'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (t) => [
    index('data_export_requests_user_idx').on(t.userId, t.requestedAt),
    index('data_export_requests_status_idx').on(t.status),
  ],
);

export type DataExportRequest = typeof dataExportRequests.$inferSelect;
export type DataExportStatus = (typeof dataExportStatusEnum.enumValues)[number];
