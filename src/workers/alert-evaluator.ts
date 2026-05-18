// alert.evaluate — BullMQ cron worker (plan §8.1, PRD F-04).
//
// One tick fires every ALERT_EVAL_INTERVAL_MS (default 60s) and:
//   1. fetches every active alert joined to its current `latest_quotes` row
//   2. evaluates condition (above / below / touches with a 0.25% band)
//   3. filters out any alert whose last `alert_history.triggered_at` is younger
//      than ALERT_DEDUP_MINUTES (60min default) — PRD F-04 anti-spam guard
//   4. enqueues an `alert.dispatch` job per surviving match
//   5. updates `alerts.last_evaluated_at` so the FE shows scan freshness
//
// Outside IDX market hours (Mon–Fri 09:00–15:30 WIB) the tick is a no-op
// unless ALERT_RESPECT_MARKET_HOURS=false. The repeatable job still fires —
// we just return early.
//
// All per-alert errors are captured in the summary; the batch never aborts.

import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { alerts, alertHistory, type AlertCondition } from '../db/schema/alerts.js';
import { latestQuotes } from '../db/schema/latest-quotes.js';
import { env } from '../config/env.js';
import { enqueueAlertDispatch, type AlertDispatchJobData } from '../services/queue.js';
import { isMarketHoursWib } from '../utils/wib.js';

// 0.25% band around target — same behaviour the FE renders as "menyentuh".
const TOUCHES_BAND = 0.0025;

export interface EvaluatorSummary {
  scanned: number;
  matched: number;
  dispatched: number;
  skippedDedup: number;
  skippedMarketClosed: boolean;
  errors: number;
  durationMs: number;
}

interface AlertRow {
  id: string;
  ticker: string;
  condition: AlertCondition;
  targetPrice: number;
  channels: string[];
  isActive: boolean;
  price: number | null;
}

export function conditionMatches(
  condition: AlertCondition,
  targetPrice: number,
  price: number,
): boolean {
  switch (condition) {
    case 'above':
      return price >= targetPrice;
    case 'below':
      return price <= targetPrice;
    case 'touches': {
      const band = Math.max(targetPrice * TOUCHES_BAND, 1e-9);
      return Math.abs(price - targetPrice) <= band;
    }
  }
}

async function fetchScanBatch(): Promise<AlertRow[]> {
  // One join keeps the round-trip count flat even with thousands of alerts.
  const rows = await db
    .select({
      id: alerts.id,
      ticker: alerts.ticker,
      condition: alerts.condition,
      targetPrice: alerts.targetPrice,
      channels: alerts.channels,
      isActive: alerts.isActive,
      price: latestQuotes.price,
    })
    .from(alerts)
    .leftJoin(latestQuotes, eq(latestQuotes.ticker, alerts.ticker))
    .where(eq(alerts.isActive, true));
  return rows.map((r) => ({
    id: r.id,
    ticker: r.ticker,
    condition: r.condition,
    targetPrice: r.targetPrice,
    channels: r.channels,
    isActive: r.isActive,
    price: r.price,
  }));
}

async function fetchRecentTriggers(
  alertIds: string[],
  windowMinutes: number,
): Promise<Set<string>> {
  if (alertIds.length === 0) return new Set();
  const cutoff = new Date(Date.now() - windowMinutes * 60_000);
  const rows = await db
    .select({ alertId: alertHistory.alertId })
    .from(alertHistory)
    .where(
      and(
        inArray(alertHistory.alertId, alertIds),
        sql`${alertHistory.triggeredAt} >= ${cutoff}`,
      ),
    )
    .orderBy(desc(alertHistory.triggeredAt));
  return new Set(rows.map((r) => r.alertId));
}

async function markEvaluated(alertIds: string[], at: Date): Promise<void> {
  if (alertIds.length === 0) return;
  await db
    .update(alerts)
    .set({ lastEvaluatedAt: at })
    .where(inArray(alerts.id, alertIds));
}

export async function runAlertEvaluator(): Promise<EvaluatorSummary> {
  const started = Date.now();

  if (env.ALERT_RESPECT_MARKET_HOURS && !isMarketHoursWib()) {
    return {
      scanned: 0,
      matched: 0,
      dispatched: 0,
      skippedDedup: 0,
      skippedMarketClosed: true,
      errors: 0,
      durationMs: Date.now() - started,
    };
  }

  const batch = await fetchScanBatch();
  const matched = batch.filter(
    (r) => r.price != null && conditionMatches(r.condition, r.targetPrice, r.price),
  );

  const recentlyTriggered = await fetchRecentTriggers(
    matched.map((m) => m.id),
    env.ALERT_DEDUP_MINUTES,
  );

  const triggeredAt = new Date().toISOString();
  let dispatched = 0;
  let errors = 0;
  for (const m of matched) {
    if (recentlyTriggered.has(m.id)) continue;
    if (!m.channels || m.channels.length === 0) continue;
    const data: AlertDispatchJobData = {
      alertId: m.id,
      ticker: m.ticker,
      triggeredPrice: m.price as number,
      condition: m.condition,
      channels: m.channels as AlertDispatchJobData['channels'],
      triggeredAt,
    };
    try {
      await enqueueAlertDispatch(data);
      dispatched += 1;
    } catch {
      errors += 1;
    }
  }

  // Mark every scanned alert (matched or not) as evaluated. The FE uses this
  // timestamp to render "Terakhir dicek 12 detik lalu".
  try {
    await markEvaluated(
      batch.map((b) => b.id),
      new Date(),
    );
  } catch {
    errors += 1;
  }

  return {
    scanned: batch.length,
    matched: matched.length,
    dispatched,
    skippedDedup: matched.length - dispatched - errors,
    skippedMarketClosed: false,
    errors,
    durationMs: Date.now() - started,
  };
}
