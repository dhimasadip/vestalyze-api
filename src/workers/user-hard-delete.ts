// `user.hard-delete` worker — plan §12 / UU PDP §7 grace-window sweep. Thin
// wrapper around `runHardDeleteSweep` so the BullMQ infra stays decoupled
// from the deletion logic (mirrors subscription-renew.ts ↔ subscriptions
// service).

import { runHardDeleteSweep } from '../modules/compliance/service.js';
import { env } from '../config/env.js';

export type HardDeleteSummary = Awaited<ReturnType<typeof runHardDeleteSweep>>;

export async function processUserHardDelete(): Promise<HardDeleteSummary> {
  return runHardDeleteSweep(new Date(), env.ERASURE_HARD_DELETE_AFTER_DAYS);
}
