// Plan §11 — subscriptions module service layer.
//
// Three responsibilities:
//   1. Read: getActiveSubscription(userId) → current row (or null when free).
//   2. Write: createCheckout(userId, plan, cycle) → provider session + a
//      pending payment_transactions row keyed by orderId.
//   3. Webhook handler: applyPaymentEvent(orderId, status, raw, providerRef)
//      moves the subscription state machine forward and (on settle) bumps
//      users.plan with an audit row. Idempotent per orderId.

import { randomUUID } from 'node:crypto';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { db } from '../../db/client.js';
import { recordAudit } from '../../services/audit.js';
import {
  paymentTransactions,
  type PaymentStatus,
  type PaymentTransaction,
} from '../../db/schema/payment-transactions.js';
import {
  subscriptions,
  type BillingCycle as DbBillingCycle,
  type Subscription,
  type SubscriptionStatus,
} from '../../db/schema/subscriptions.js';
import { users, type UserPlan } from '../../db/schema/users.js';
import { HttpError } from '../../utils/http-error.js';
import { priceFor, type PaidPlan } from '../../utils/tier-limits.js';
import { payments, type PaymentAdapter } from '../../services/payments/index.js';

export interface SubscriptionView {
  id: string;
  plan: UserPlan;
  status: SubscriptionStatus;
  billingCycle: DbBillingCycle;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutResultView {
  orderId: string;
  amountIdr: number;
  provider: PaymentAdapter['name'];
  token: string;
  redirectUrl: string;
}

function view(s: Subscription): SubscriptionView {
  return {
    id: s.id,
    plan: s.plan,
    status: s.status,
    billingCycle: s.billingCycle,
    currentPeriodStart: s.currentPeriodStart.toISOString(),
    currentPeriodEnd: s.currentPeriodEnd.toISOString(),
    cancelledAt: s.cancelledAt?.toISOString() ?? null,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

function addPeriod(start: Date, cycle: DbBillingCycle): Date {
  const next = new Date(start);
  if (cycle === 'monthly') next.setUTCMonth(next.getUTCMonth() + 1);
  else next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next;
}

export async function getActiveSubscription(userId: string): Promise<SubscriptionView | null> {
  const rows = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .orderBy(desc(subscriptions.updatedAt))
    .limit(1);
  const row = rows[0];
  return row ? view(row) : null;
}

export interface CreateCheckoutInput {
  plan: PaidPlan;
  cycle: DbBillingCycle;
}

export async function createCheckout(
  userId: string,
  input: CreateCheckoutInput,
  adapter: PaymentAdapter = payments,
): Promise<CheckoutResultView> {
  const userRows = await db
    .select({ id: users.id, email: users.email, fullName: users.fullName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const user = userRows[0];
  if (!user) throw HttpError.notFound('User');

  const amountIdr = priceFor(input.plan, input.cycle);
  // Order id format: vstly-<plan>-<cycle>-<uuid> keeps it both human-readable
  // for support and globally unique for the webhook idempotency key.
  const orderId = `vstly-${input.plan}-${input.cycle}-${randomUUID()}`;

  const session = await adapter.createCheckout({
    userId,
    email: user.email,
    fullName: user.fullName,
    plan: input.plan,
    cycle: input.cycle,
    amountIdr,
    orderId,
  });

  const provider = adapter.name === 'dummy' ? 'midtrans' : adapter.name;
  await db.insert(paymentTransactions).values({
    userId,
    provider,
    orderId,
    grossAmount: amountIdr,
    currency: 'IDR',
    status: 'pending',
    rawPayload: { sessionToken: session.token, plan: input.plan, cycle: input.cycle },
  });

  return {
    orderId,
    amountIdr,
    provider: adapter.name,
    token: session.token,
    redirectUrl: session.redirectUrl,
  };
}

export async function cancelSubscription(
  userId: string,
  actorIp: string | null,
): Promise<SubscriptionView> {
  const rows = await db
    .select()
    .from(subscriptions)
    .where(
      and(
        eq(subscriptions.userId, userId),
        ne(subscriptions.status, 'cancelled'),
        ne(subscriptions.status, 'expired'),
      ),
    )
    .orderBy(desc(subscriptions.updatedAt))
    .limit(1);
  const current = rows[0];
  if (!current) throw HttpError.notFound('Active subscription');

  const now = new Date();
  const updated = await db
    .update(subscriptions)
    .set({ status: 'cancelled', cancelledAt: now, updatedAt: now })
    .where(eq(subscriptions.id, current.id))
    .returning();
  const next = updated[0];
  if (!next) throw new Error('Failed to cancel subscription');

  await recordAudit({
    userId,
    actorIp,
    action: 'subscription.cancel',
    resourceType: 'subscription',
    resourceId: current.id,
    before: { status: current.status },
    after: { status: next.status, cancelledAt: now.toISOString() },
  });

  return view(next);
}

// Settled statuses move the user up; non-settled either keep the row pending
// or mark it terminal (deny/cancel/expire/failure). Refund downgrades.
function isSettledStatus(status: PaymentStatus): boolean {
  return status === 'capture' || status === 'settlement';
}

export interface ApplyPaymentEventInput {
  orderId: string;
  status: PaymentStatus;
  grossAmount: number;
  providerReference: string;
  raw: unknown;
  provider: 'midtrans' | 'xendit';
}

export interface ApplyPaymentEventResult {
  alreadyProcessed: boolean;
  transaction: PaymentTransaction;
  subscription: SubscriptionView | null;
}

// Webhook handler. Idempotent per orderId — a replayed webhook either no-ops
// (status unchanged) or moves the state machine forward.
export async function applyPaymentEvent(
  input: ApplyPaymentEventInput,
): Promise<ApplyPaymentEventResult> {
  const existing = await db
    .select()
    .from(paymentTransactions)
    .where(eq(paymentTransactions.orderId, input.orderId))
    .limit(1);
  const tx = existing[0];
  if (!tx) {
    throw HttpError.notFound(`PaymentTransaction(${input.orderId})`);
  }

  const isAlreadySettled = isSettledStatus(tx.status);
  const isIncomingSettled = isSettledStatus(input.status);
  // Idempotency guard: a duplicate webhook with the same status is a no-op.
  if (tx.status === input.status) {
    return {
      alreadyProcessed: true,
      transaction: tx,
      subscription: await getActiveSubscription(tx.userId),
    };
  }

  // Don't regress an already-settled transaction to pending — provider may
  // re-send a pending notification before settlement closes; ignore it.
  if (isAlreadySettled && input.status === 'pending') {
    return {
      alreadyProcessed: true,
      transaction: tx,
      subscription: await getActiveSubscription(tx.userId),
    };
  }

  // Capture plan + cycle from the original checkout payload BEFORE overwriting
  // rawPayload with the provider notification. The webhook body is preserved
  // under `rawPayload.providerNotification` for audit.
  const checkoutMeta = (tx.rawPayload ?? {}) as { plan?: PaidPlan; cycle?: DbBillingCycle };

  const now = new Date();
  const mergedRawPayload = {
    ...(typeof tx.rawPayload === 'object' && tx.rawPayload !== null ? tx.rawPayload : {}),
    providerNotification: input.raw,
  };
  const updatedTxRows = await db
    .update(paymentTransactions)
    .set({
      status: input.status,
      rawPayload: mergedRawPayload,
      settledAt: isIncomingSettled ? now : tx.settledAt,
      updatedAt: now,
    })
    .where(eq(paymentTransactions.id, tx.id))
    .returning();
  const updatedTx = updatedTxRows[0] ?? tx;

  if (!isIncomingSettled) {
    // Non-settled transitions (expire, deny, cancel, failure) leave the user
    // plan untouched. The renew worker handles downstream downgrades when a
    // subscription rolls into 'grace' / 'expired'.
    return {
      alreadyProcessed: false,
      transaction: updatedTx,
      subscription: await getActiveSubscription(tx.userId),
    };
  }

  // Settled: provision the subscription using the captured checkout metadata.
  const plan = checkoutMeta.plan;
  const cycle = checkoutMeta.cycle;
  if (!plan || !cycle) {
    // Misshapen rawPayload — log via audit and bail without corrupting users.plan.
    await recordAudit({
      userId: tx.userId,
      action: 'subscription.payment.malformed_meta',
      resourceType: 'payment_transaction',
      resourceId: tx.id,
      after: { orderId: tx.orderId },
    });
    return {
      alreadyProcessed: false,
      transaction: updatedTx,
      subscription: await getActiveSubscription(tx.userId),
    };
  }

  const periodStart = now;
  const periodEnd = addPeriod(periodStart, cycle);

  // Upsert subscription: cancel/expire any other active rows for this user
  // first so a single user only has one current row.
  await db
    .update(subscriptions)
    .set({ status: 'expired', updatedAt: now })
    .where(
      and(
        eq(subscriptions.userId, tx.userId),
        ne(subscriptions.status, 'cancelled'),
        ne(subscriptions.status, 'expired'),
      ),
    );

  const insertedRows = await db
    .insert(subscriptions)
    .values({
      userId: tx.userId,
      plan,
      status: 'active',
      billingCycle: cycle,
      currentPeriodStart: periodStart,
      currentPeriodEnd: periodEnd,
    })
    .returning();
  const subscription = insertedRows[0];

  const beforeUser = await db
    .select({ plan: users.plan })
    .from(users)
    .where(eq(users.id, tx.userId))
    .limit(1);
  await db.update(users).set({ plan, updatedAt: now }).where(eq(users.id, tx.userId));

  await recordAudit({
    userId: tx.userId,
    action: 'subscription.settled',
    resourceType: 'subscription',
    resourceId: subscription?.id ?? null,
    before: { plan: beforeUser[0]?.plan ?? 'free' },
    after: {
      plan,
      cycle,
      orderId: tx.orderId,
      provider: input.provider,
      providerReference: input.providerReference,
      currentPeriodEnd: periodEnd.toISOString(),
    },
  });

  return {
    alreadyProcessed: false,
    transaction: updatedTx,
    subscription: subscription ? view(subscription) : null,
  };
}

// Plan §11 state-machine tick. Two transitions, both idempotent:
//   1. active rows past currentPeriodEnd → 'grace' (give SUBSCRIPTION_GRACE_HOURS).
//   2. grace rows past (currentPeriodEnd + grace) → 'expired' + downgrade user to free.
//
// `cancelled` rows past currentPeriodEnd → 'expired' + downgrade. The user
// keeps access until period end as agreed at cancel time.
export interface RenewSummary {
  scanned: number;
  movedToGrace: number;
  expired: number;
  downgraded: number;
  durationMs: number;
}

export async function runSubscriptionRenew(
  now: Date = new Date(),
  graceHours = 72,
): Promise<RenewSummary> {
  const started = Date.now();
  const graceCutoff = new Date(now.getTime() - graceHours * 60 * 60 * 1000);

  // Pull every non-terminal row past its period end. Small table; full scan
  // is fine for now (PRD §7 capacity targets are well under 100K subs).
  const candidates = await db
    .select()
    .from(subscriptions)
    .where(
      and(ne(subscriptions.status, 'expired'), sql`${subscriptions.currentPeriodEnd} <= ${now}`),
    );

  let movedToGrace = 0;
  let expired = 0;
  let downgraded = 0;

  for (const sub of candidates) {
    if (sub.status === 'active') {
      // Active past period end → grace (PRD §10 / plan §11). We don't try to
      // recharge here; Midtrans recurring is plan §11 follow-up.
      await db
        .update(subscriptions)
        .set({ status: 'grace', updatedAt: now })
        .where(eq(subscriptions.id, sub.id));
      await recordAudit({
        userId: sub.userId,
        action: 'subscription.grace',
        resourceType: 'subscription',
        resourceId: sub.id,
        before: { status: sub.status },
        after: { status: 'grace' },
      });
      movedToGrace += 1;
      continue;
    }
    if (sub.status === 'grace' && sub.currentPeriodEnd <= graceCutoff) {
      await db
        .update(subscriptions)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(subscriptions.id, sub.id));
      await db.update(users).set({ plan: 'free', updatedAt: now }).where(eq(users.id, sub.userId));
      await recordAudit({
        userId: sub.userId,
        action: 'subscription.expired',
        resourceType: 'subscription',
        resourceId: sub.id,
        before: { status: 'grace', plan: sub.plan },
        after: { status: 'expired', plan: 'free' },
      });
      expired += 1;
      downgraded += 1;
      continue;
    }
    if (sub.status === 'cancelled') {
      // Cancellation reached its period end — terminate access cleanly.
      await db
        .update(subscriptions)
        .set({ status: 'expired', updatedAt: now })
        .where(eq(subscriptions.id, sub.id));
      await db.update(users).set({ plan: 'free', updatedAt: now }).where(eq(users.id, sub.userId));
      await recordAudit({
        userId: sub.userId,
        action: 'subscription.expired',
        resourceType: 'subscription',
        resourceId: sub.id,
        before: { status: 'cancelled', plan: sub.plan },
        after: { status: 'expired', plan: 'free' },
      });
      expired += 1;
      downgraded += 1;
    }
  }

  return {
    scanned: candidates.length,
    movedToGrace,
    expired,
    downgraded,
    durationMs: Date.now() - started,
  };
}
