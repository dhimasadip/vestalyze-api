import { and, count, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../../db/client';
import {
  alertHistory,
  alerts,
  type Alert,
  type AlertCondition,
  type AlertHistoryEntry,
} from '../../db/schema/alerts';
import { tickers } from '../../db/schema/tickers';
import type { UserPlan } from '../../db/schema/users';
import { HttpError } from '../../utils/http-error';
import { TIER_ALERT_LIMITS, type AlertChannel } from '../../utils/tier-limits';

const VALID_CHANNELS = new Set<AlertChannel>(['email', 'push', 'sms']);

export interface AlertView {
  id: string;
  ticker: string;
  condition: AlertCondition;
  targetPrice: number;
  channels: AlertChannel[];
  note: string | null;
  isActive: boolean;
  lastEvaluatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertHistoryView {
  id: string;
  alertId: string;
  ticker: string;
  triggeredAt: string;
  triggeredPrice: number;
  deliveredChannels: string[];
  notificationStatus: unknown;
}

function view(a: Alert): AlertView {
  return {
    id: a.id,
    ticker: a.ticker,
    condition: a.condition,
    targetPrice: a.targetPrice,
    channels: a.channels as AlertChannel[],
    note: a.note,
    isActive: a.isActive,
    lastEvaluatedAt: a.lastEvaluatedAt ? a.lastEvaluatedAt.toISOString() : null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
  };
}

function validateChannels(channels: string[] | undefined, plan: UserPlan): AlertChannel[] {
  if (!channels || channels.length === 0) return ['email'];
  const allowed = new Set(TIER_ALERT_LIMITS[plan].channels);
  const cleaned: AlertChannel[] = [];
  for (const ch of channels) {
    if (!VALID_CHANNELS.has(ch as AlertChannel)) {
      throw HttpError.badRequest('INVALID_CHANNEL', `Channel '${ch}' tidak valid`);
    }
    if (!allowed.has(ch as AlertChannel)) {
      throw new HttpError(
        403,
        'CHANNEL_NOT_ALLOWED',
        `Plan ${plan} tidak mengizinkan channel '${ch}'`,
        { plan, allowed: Array.from(allowed) },
      );
    }
    if (!cleaned.includes(ch as AlertChannel)) cleaned.push(ch as AlertChannel);
  }
  return cleaned;
}

export async function listAlerts(userId: string): Promise<AlertView[]> {
  const rows = await db
    .select()
    .from(alerts)
    .where(eq(alerts.userId, userId))
    .orderBy(desc(alerts.createdAt));
  return rows.map(view);
}

export interface CreateAlertInput {
  ticker: string;
  condition: AlertCondition;
  targetPrice: number;
  channels?: string[];
  note?: string;
}

export async function createAlert(
  userId: string,
  plan: UserPlan,
  input: CreateAlertInput,
): Promise<AlertView> {
  const ticker = input.ticker.trim().toUpperCase();
  const tickerRow = await db
    .select({ t: tickers.ticker })
    .from(tickers)
    .where(eq(tickers.ticker, ticker))
    .limit(1);
  if (tickerRow.length === 0) throw HttpError.notFound('Ticker');

  if (!(input.targetPrice > 0)) {
    throw HttpError.badRequest('INVALID_TARGET_PRICE', 'targetPrice harus > 0');
  }

  const channels = validateChannels(input.channels, plan);

  const limit = TIER_ALERT_LIMITS[plan].count;
  const activeCount = await db
    .select({ c: count() })
    .from(alerts)
    .where(and(eq(alerts.userId, userId), eq(alerts.isActive, true)));
  if ((activeCount[0]?.c ?? 0) >= limit) {
    throw new HttpError(
      403,
      'ALERT_LIMIT_EXCEEDED',
      `Plan ${plan} maksimal ${limit} alert aktif`,
      { limit, plan },
    );
  }

  const inserted = await db
    .insert(alerts)
    .values({
      userId,
      ticker,
      condition: input.condition,
      targetPrice: input.targetPrice,
      channels,
      note: input.note ?? null,
    })
    .returning();
  const row = inserted[0];
  if (!row) throw new Error('Failed to create alert');
  return view(row);
}

export interface UpdateAlertInput {
  condition?: AlertCondition;
  targetPrice?: number;
  channels?: string[];
  note?: string | null;
  isActive?: boolean;
}

export async function updateAlert(
  userId: string,
  plan: UserPlan,
  alertId: string,
  patch: UpdateAlertInput,
): Promise<AlertView> {
  if (patch.targetPrice !== undefined && !(patch.targetPrice > 0)) {
    throw HttpError.badRequest('INVALID_TARGET_PRICE', 'targetPrice harus > 0');
  }

  const updates: Partial<Alert> = { updatedAt: new Date() };
  if (patch.condition !== undefined) updates.condition = patch.condition;
  if (patch.targetPrice !== undefined) updates.targetPrice = patch.targetPrice;
  if (patch.channels !== undefined) updates.channels = validateChannels(patch.channels, plan);
  if (patch.note !== undefined) updates.note = patch.note;
  if (patch.isActive !== undefined) updates.isActive = patch.isActive;

  const updated = await db
    .update(alerts)
    .set(updates)
    .where(and(eq(alerts.id, alertId), eq(alerts.userId, userId)))
    .returning();
  const row = updated[0];
  if (!row) throw HttpError.notFound('Alert');
  return view(row);
}

export async function deleteAlert(userId: string, alertId: string): Promise<void> {
  const rows = await db
    .delete(alerts)
    .where(and(eq(alerts.id, alertId), eq(alerts.userId, userId)))
    .returning({ id: alerts.id });
  if (rows.length === 0) throw HttpError.notFound('Alert');
}

export async function listAlertHistory(userId: string, limit = 100): Promise<AlertHistoryView[]> {
  // Two-step: find user's alert ids, then fetch history. Keeps the query plan simple.
  const userAlertIds = await db
    .select({ id: alerts.id, ticker: alerts.ticker })
    .from(alerts)
    .where(eq(alerts.userId, userId));
  if (userAlertIds.length === 0) return [];

  const tickerByAlert = new Map<string, string>();
  for (const a of userAlertIds) tickerByAlert.set(a.id, a.ticker);

  const history = await db
    .select()
    .from(alertHistory)
    .where(
      inArray(
        alertHistory.alertId,
        userAlertIds.map((a) => a.id),
      ),
    )
    .orderBy(desc(alertHistory.triggeredAt))
    .limit(Math.min(Math.max(limit, 1), 500));

  return history.map((h: AlertHistoryEntry) => ({
    id: h.id,
    alertId: h.alertId,
    ticker: tickerByAlert.get(h.alertId) ?? 'UNKNOWN',
    triggeredAt: h.triggeredAt.toISOString(),
    triggeredPrice: h.triggeredPrice,
    deliveredChannels: h.deliveredChannels,
    notificationStatus: h.notificationStatus,
  }));
}
