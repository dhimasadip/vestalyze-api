// BullMQ queue + worker factory (plan §3.1, §8.1).
//
// Two queues today:
//   - `alert.evaluate`  — repeat-every-60s scan; one match enqueues N dispatch jobs.
//   - `alert.dispatch`  — fan-out to email/push/sms per matched alert.
//
// All BullMQ clients share one ioredis-equivalent connection config. We pass the
// REDIS_URL through `ConnectionOptions` so the queue uses its own ioredis pool
// (BullMQ owns the connection lifecycle; do NOT share the cache-layer client).

import { Queue, Worker, type ConnectionOptions, type Job, type JobsOptions } from 'bullmq';
import { env } from '../config/env.js';

export const ALERT_EVALUATE_QUEUE = 'alert.evaluate';
export const ALERT_DISPATCH_QUEUE = 'alert.dispatch';
export const INTRADAY_INGESTOR_QUEUE = 'market-data.intraday';
export const SUBSCRIPTION_RENEW_QUEUE = 'subscription.renew';
// Phase 12 UU PDP queues.
export const USER_EXPORT_QUEUE = 'user.export';
export const USER_HARD_DELETE_QUEUE = 'user.hard-delete';

export interface AlertEvaluateJobData {
  // Empty today — the cron tick scans every active alert. Reserved for future
  // per-ticker shards if the scan ever grows too large for a single 60s tick.
  shard?: string;
}

export interface IntradayIngestorJobData {
  // Per plan §8.2 reserved for shard support once a single 60s tick stops
  // covering the full ticker universe.
  shard?: string;
}

export interface SubscriptionRenewJobData {
  // Empty today — the cron tick scans every subscription past its period end.
  shard?: string;
}

export interface UserExportJobData {
  requestId: string;
}

export interface UserHardDeleteJobData {
  // Empty — the cron tick scans every soft-deleted user past the grace window.
  shard?: string;
}

export interface AlertDispatchJobData {
  alertId: string;
  ticker: string;
  triggeredPrice: number;
  condition: 'above' | 'below' | 'touches';
  channels: ('email' | 'push' | 'sms')[];
  triggeredAt: string; // ISO-8601
}

let connection: ConnectionOptions | null = null;

export function getQueueConnection(): ConnectionOptions {
  if (connection) return connection;
  // BullMQ accepts either an ioredis instance or a connection-options object.
  // Use the URL form so a single REDIS_URL env covers dev + prod (Railway).
  const url = new URL(env.REDIS_URL);
  connection = {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: url.password || undefined,
    username: url.username || undefined,
    db: url.pathname && url.pathname.length > 1 ? Number(url.pathname.slice(1)) : 0,
    // BullMQ requires maxRetriesPerRequest=null when using blocking commands.
    maxRetriesPerRequest: null,
  };
  return connection;
}

const queues = new Map<string, Queue>();
const workers = new Map<string, Worker>();

export function getQueue<T = unknown>(name: string): Queue<T> {
  let q = queues.get(name) as Queue<T> | undefined;
  if (!q) {
    q = new Queue<T>(name, { connection: getQueueConnection() });
    queues.set(name, q);
  }
  return q;
}

export interface RegisterWorkerOptions<T> {
  name: string;
  processor: (job: Job<T>) => Promise<unknown>;
  concurrency?: number;
}

export function registerWorker<T = unknown>(opts: RegisterWorkerOptions<T>): Worker<T> {
  const existing = workers.get(opts.name);
  if (existing) return existing as Worker<T>;
  const w = new Worker<T>(opts.name, opts.processor, {
    connection: getQueueConnection(),
    concurrency: opts.concurrency ?? 4,
  });
  workers.set(opts.name, w);
  return w;
}

export async function enqueueAlertDispatch(
  data: AlertDispatchJobData,
  opts: JobsOptions = {},
): Promise<void> {
  // Stable jobId so two evaluator ticks racing on the same alert in the same
  // minute can't double-fire. BullMQ dedupes by jobId within the queue.
  const jobId = `${data.alertId}:${data.triggeredAt}`;
  await getQueue<AlertDispatchJobData>(ALERT_DISPATCH_QUEUE).add('dispatch', data, {
    jobId,
    removeOnComplete: { age: 3600, count: 1000 },
    removeOnFail: { age: 24 * 3600 },
    ...opts,
  });
}

export async function scheduleAlertEvaluateRepeat(intervalMs: number): Promise<void> {
  const queue = getQueue<AlertEvaluateJobData>(ALERT_EVALUATE_QUEUE);
  // BullMQ dedupes repeat jobs by name + repeat key — calling this on each boot
  // is safe.
  await queue.add(
    'tick',
    {},
    {
      repeat: { every: intervalMs },
      jobId: 'alert.evaluate.tick',
      removeOnComplete: { age: 3600, count: 200 },
      removeOnFail: { age: 24 * 3600 },
    },
  );
}

export async function scheduleIntradayIngestorRepeat(intervalMs: number): Promise<void> {
  const queue = getQueue<IntradayIngestorJobData>(INTRADAY_INGESTOR_QUEUE);
  await queue.add(
    'tick',
    {},
    {
      repeat: { every: intervalMs },
      jobId: 'market-data.intraday.tick',
      removeOnComplete: { age: 3600, count: 200 },
      removeOnFail: { age: 24 * 3600 },
    },
  );
}

export async function scheduleSubscriptionRenewRepeat(intervalMs: number): Promise<void> {
  const queue = getQueue<SubscriptionRenewJobData>(SUBSCRIPTION_RENEW_QUEUE);
  await queue.add(
    'tick',
    {},
    {
      repeat: { every: intervalMs },
      jobId: 'subscription.renew.tick',
      removeOnComplete: { age: 24 * 3600, count: 30 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  );
}

export async function enqueueUserExport(data: UserExportJobData): Promise<void> {
  // jobId = requestId so a double-click on /me/exports doesn't fan out two
  // bundle assemblies for the same export request.
  await getQueue<UserExportJobData>(USER_EXPORT_QUEUE).add('export', data, {
    jobId: `user.export:${data.requestId}`,
    removeOnComplete: { age: 7 * 24 * 3600, count: 200 },
    removeOnFail: { age: 30 * 24 * 3600 },
  });
}

export async function scheduleUserHardDeleteRepeat(intervalMs: number): Promise<void> {
  const queue = getQueue<UserHardDeleteJobData>(USER_HARD_DELETE_QUEUE);
  await queue.add(
    'tick',
    {},
    {
      repeat: { every: intervalMs },
      jobId: 'user.hard-delete.tick',
      removeOnComplete: { age: 24 * 3600, count: 30 },
      removeOnFail: { age: 7 * 24 * 3600 },
    },
  );
}

export async function closeQueueInfra(): Promise<void> {
  await Promise.all(Array.from(workers.values()).map((w) => w.close()));
  workers.clear();
  await Promise.all(Array.from(queues.values()).map((q) => q.close()));
  queues.clear();
}
