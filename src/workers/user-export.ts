// `user.export` worker — assembles the data-export bundle for one
// requestId. Idempotency anchor is `jobId = user.export:<requestId>` so a
// double-click on /me/exports can't fan out two bundles. The service handles
// status transitions (pending → processing → ready/failed).

import { fulfillDataExport } from '../modules/compliance/service.js';
import type { UserExportJobData } from '../services/queue.js';

export interface UserExportSummary {
  requestId: string;
  status: 'ready' | 'failed';
  bytesSize: number | null;
  durationMs: number;
}

export async function processUserExport(data: UserExportJobData): Promise<UserExportSummary> {
  const t0 = Date.now();
  try {
    const view = await fulfillDataExport(data.requestId);
    return {
      requestId: data.requestId,
      status: view.status === 'ready' ? 'ready' : 'failed',
      bytesSize: view.bytesSize,
      durationMs: Date.now() - t0,
    };
  } catch (err) {
    // The service already wrote `status='failed'` in the catch block; bubble
    // the error so BullMQ retains the job on the failed queue for inspection.
    throw err instanceof Error ? err : new Error(String(err));
  }
}
