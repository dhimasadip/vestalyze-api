// alert.dispatch — BullMQ worker (plan §8.1).
//
// Receives one `AlertDispatchJobData` per matched alert. For each channel in
// the alert's `channels[]`, calls the appropriate adapter, captures the
// per-channel outcome, and writes a single `alert_history` row with:
//   - triggered_price       (the price that fired the alert)
//   - delivered_channels    (channels that succeeded)
//   - notification_status   (jsonb, per-channel detail incl. errors)
//
// SMS is Enterprise-only at the alert-creation gate, but we re-check here
// against `users.plan` so an after-the-fact downgrade can't smuggle SMS.

import { eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { alerts, alertHistory } from '../db/schema/alerts.js';
import { users } from '../db/schema/users.js';
import { pushTokens } from '../db/schema/push-tokens.js';
import { email } from '../services/email/index.js';
import { push, type PushSendResult } from '../services/push/fcm.js';
import { sms } from '../services/sms/zenziva.js';
import type { AlertDispatchJobData } from '../services/queue.js';

interface ChannelOutcome {
  status: 'ok' | 'failed' | 'skipped';
  error?: string;
  detail?: Record<string, unknown>;
}

export interface DispatchSummary {
  alertId: string;
  delivered: string[];
  status: Record<string, ChannelOutcome>;
}

function conditionLabel(c: AlertDispatchJobData['condition']): string {
  switch (c) {
    case 'above':
      return 'menembus ke atas';
    case 'below':
      return 'menembus ke bawah';
    case 'touches':
      return 'menyentuh target';
  }
}

function formatPriceIdr(price: number): string {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 }).format(price);
}

function buildEmail(
  ticker: string,
  condition: AlertDispatchJobData['condition'],
  price: number,
): { subject: string; text: string; html: string } {
  const label = conditionLabel(condition);
  const priceStr = formatPriceIdr(price);
  const subject = `Vestalyze Alert: ${ticker} ${label} di Rp ${priceStr}`;
  const text =
    `Harga ${ticker} ${label} pada Rp ${priceStr}.\n\n` +
    `Buka aplikasi Vestalyze untuk melihat detail. Ini adalah notifikasi otomatis — bukan rekomendasi beli/jual.`;
  const html =
    `<p>Harga <strong>${ticker}</strong> ${label} pada <strong>Rp ${priceStr}</strong>.</p>` +
    `<p>Buka aplikasi Vestalyze untuk melihat detail. Ini adalah notifikasi otomatis — bukan rekomendasi beli/jual.</p>`;
  return { subject, text, html };
}

async function fetchAlertOwner(alertId: string): Promise<{
  userId: string;
  email: string;
  fullName: string;
  plan: string;
  note: string | null;
} | null> {
  const rows = await db
    .select({
      userId: alerts.userId,
      note: alerts.note,
      email: users.email,
      fullName: users.fullName,
      plan: users.plan,
    })
    .from(alerts)
    .innerJoin(users, eq(users.id, alerts.userId))
    .where(eq(alerts.id, alertId))
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  return {
    userId: row.userId,
    email: row.email,
    fullName: row.fullName,
    plan: row.plan,
    note: row.note,
  };
}

async function fetchPushTokens(userId: string): Promise<string[]> {
  const rows = await db
    .select({ token: pushTokens.fcmToken })
    .from(pushTokens)
    .where(eq(pushTokens.userId, userId));
  return rows.map((r) => r.token);
}

async function tryEmail(
  to: string,
  payload: ReturnType<typeof buildEmail>,
): Promise<ChannelOutcome> {
  try {
    await email.send({ to, subject: payload.subject, text: payload.text, html: payload.html });
    return { status: 'ok' };
  } catch (err) {
    return { status: 'failed', error: (err as Error).message };
  }
}

async function tryPush(
  tokens: string[],
  ticker: string,
  condition: AlertDispatchJobData['condition'],
  price: number,
): Promise<ChannelOutcome> {
  if (tokens.length === 0) {
    return { status: 'skipped', error: 'no_push_tokens' };
  }
  try {
    const title = `${ticker} ${conditionLabel(condition)}`;
    const body = `Harga Rp ${formatPriceIdr(price)}`;
    const results = await push.send(tokens, {
      title,
      body,
      data: { ticker, condition, price: String(price) },
    });
    const ok = results.filter((r: PushSendResult) => r.success).length;
    if (ok === 0) {
      return {
        status: 'failed',
        error: results[0]?.error ?? 'all_tokens_failed',
        detail: { total: results.length, ok: 0 },
      };
    }
    return { status: 'ok', detail: { total: results.length, ok } };
  } catch (err) {
    return { status: 'failed', error: (err as Error).message };
  }
}

async function trySms(
  phone: string | null,
  ticker: string,
  condition: AlertDispatchJobData['condition'],
  price: number,
): Promise<ChannelOutcome> {
  if (!phone) {
    return { status: 'skipped', error: 'no_phone' };
  }
  try {
    const text = `Vestalyze: ${ticker} ${conditionLabel(condition)} di Rp ${formatPriceIdr(price)}.`;
    await sms.send({ to: phone, text });
    return { status: 'ok' };
  } catch (err) {
    return { status: 'failed', error: (err as Error).message };
  }
}

export async function processAlertDispatch(data: AlertDispatchJobData): Promise<DispatchSummary> {
  const owner = await fetchAlertOwner(data.alertId);
  if (!owner) {
    // Alert was deleted between evaluator and dispatcher — quietly drop.
    return {
      alertId: data.alertId,
      delivered: [],
      status: { all: { status: 'skipped', error: 'alert_missing' } },
    };
  }

  const status: Record<string, ChannelOutcome> = {};
  const payload = buildEmail(data.ticker, data.condition, data.triggeredPrice);

  for (const channel of data.channels) {
    if (channel === 'email') {
      status.email = await tryEmail(owner.email, payload);
    } else if (channel === 'push') {
      const tokens = await fetchPushTokens(owner.userId);
      status.push = await tryPush(tokens, data.ticker, data.condition, data.triggeredPrice);
    } else if (channel === 'sms') {
      if (owner.plan !== 'enterprise') {
        status.sms = { status: 'skipped', error: 'sms_requires_enterprise' };
        continue;
      }
      // Phone numbers aren't on `users` yet (Phase 2 Bulan 6 deliverable). The
      // adapter receives null and reports `no_phone` — historical row carries
      // the skip reason for FE/audit.
      status.sms = await trySms(null, data.ticker, data.condition, data.triggeredPrice);
    }
  }

  const delivered = Object.entries(status)
    .filter(([, v]) => v.status === 'ok')
    .map(([k]) => k);

  await db.insert(alertHistory).values({
    alertId: data.alertId,
    triggeredAt: new Date(data.triggeredAt),
    triggeredPrice: data.triggeredPrice,
    deliveredChannels: delivered,
    notificationStatus: status,
  });

  return { alertId: data.alertId, delivered, status };
}
