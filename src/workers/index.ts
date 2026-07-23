// Boot helpers for the BullMQ workers. Called from server.ts when the
// corresponding ENABLE_* flag is true. Kept out of the Fastify app factory
// so the test harness can build the HTTP app without spinning up Redis-backed
// workers.

import { env } from '../config/env.js';
import {
  ALERT_DISPATCH_QUEUE,
  ALERT_EVALUATE_QUEUE,
  INTRADAY_INGESTOR_QUEUE,
  SUBSCRIPTION_RENEW_QUEUE,
  USER_EXPORT_QUEUE,
  USER_HARD_DELETE_QUEUE,
  closeQueueInfra,
  registerWorker,
  scheduleAlertEvaluateRepeat,
  scheduleIntradayIngestorRepeat,
  scheduleSubscriptionRenewRepeat,
  scheduleUserHardDeleteRepeat,
  type AlertDispatchJobData,
  type AlertEvaluateJobData,
  type IntradayIngestorJobData,
  type SubscriptionRenewJobData,
  type UserExportJobData,
  type UserHardDeleteJobData,
} from '../services/queue.js';
import { runAlertEvaluator } from './alert-evaluator.js';
import { processAlertDispatch } from './alert-dispatcher.js';
import { runIntradayIngestor } from './intraday-ingestor.js';
import { processSubscriptionRenew } from './subscription-renew.js';
import { processUserExport } from './user-export.js';
import { processUserHardDelete } from './user-hard-delete.js';

export async function startAlertWorkers(): Promise<void> {
  if (!env.ENABLE_ALERT_WORKERS) return;

  registerWorker<AlertEvaluateJobData>({
    name: ALERT_EVALUATE_QUEUE,
    concurrency: 1, // single-flight: the tick is global
    processor: async () => {
      return runAlertEvaluator();
    },
  });

  registerWorker<AlertDispatchJobData>({
    name: ALERT_DISPATCH_QUEUE,
    concurrency: 8, // per-alert fanout — bounded so a stampede can't OOM
    processor: async (job) => {
      return processAlertDispatch(job.data);
    },
  });

  await scheduleAlertEvaluateRepeat(env.ALERT_EVAL_INTERVAL_MS);
}

export async function startIntradayIngestor(): Promise<void> {
  if (!env.ENABLE_INTRADAY_INGESTOR) return;

  registerWorker<IntradayIngestorJobData>({
    name: INTRADAY_INGESTOR_QUEUE,
    concurrency: 1, // single-flight tick — see plan §10 latency target
    processor: async () => runIntradayIngestor(),
  });

  await scheduleIntradayIngestorRepeat(env.INTRADAY_INGESTOR_INTERVAL_MS);
}

export async function startSubscriptionRenewWorker(): Promise<void> {
  if (!env.ENABLE_SUBSCRIPTION_RENEW) return;

  registerWorker<SubscriptionRenewJobData>({
    name: SUBSCRIPTION_RENEW_QUEUE,
    concurrency: 1, // single-flight daily tick
    processor: async () => processSubscriptionRenew(),
  });

  await scheduleSubscriptionRenewRepeat(env.SUBSCRIPTION_RENEW_INTERVAL_MS);
}

export async function startUuPdpWorkers(): Promise<void> {
  if (!env.ENABLE_UU_PDP_WORKERS) return;

  registerWorker<UserExportJobData>({
    name: USER_EXPORT_QUEUE,
    concurrency: 2, // bundle assembly is IO-bound; small fanout is enough
    processor: async (job) => processUserExport(job.data),
  });

  registerWorker<UserHardDeleteJobData>({
    name: USER_HARD_DELETE_QUEUE,
    concurrency: 1, // single-flight sweep
    processor: async () => processUserHardDelete(),
  });

  await scheduleUserHardDeleteRepeat(env.UU_PDP_SWEEP_INTERVAL_MS);
}

export async function stopAlertWorkers(): Promise<void> {
  await closeQueueInfra();
}
