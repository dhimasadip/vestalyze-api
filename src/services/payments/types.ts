// Shared types for the PaymentAdapter contract (plan §3.3, §8.1, §11).
//
// Midtrans is primary, Xendit is the same-shape fallback. Both adapters return
// a checkout URL (or token) for the FE to redirect to, and emit a normalised
// webhook event when the provider POSTs back.

import type { BillingCycle, PaidPlan } from '../../utils/tier-limits.js';
import type { PaymentStatus } from '../../db/schema/payment-transactions.js';

export interface CreateCheckoutInput {
  userId: string;
  email: string;
  fullName: string;
  plan: PaidPlan;
  cycle: BillingCycle;
  amountIdr: number;
  // Unique order id. The webhook signature ties back to this. Idempotent: the
  // adapter must not double-charge if called twice with the same order id.
  orderId: string;
}

export interface CheckoutSession {
  // Snap token for Midtrans (FE calls window.snap.pay(token)) or invoice id
  // for Xendit. Always present so FE can render a single button.
  token: string;
  // Direct URL the FE can window.location to as a fallback if the Snap JS
  // bundle fails to load.
  redirectUrl: string;
  // Provider's internal id for the transaction. Useful for audit lookups.
  providerReference: string;
}

export interface NormalisedWebhookEvent {
  orderId: string;
  providerReference: string;
  status: PaymentStatus;
  grossAmount: number;
  // Original body for the audit trail. Stored as jsonb in payment_transactions.
  raw: unknown;
}

export interface PaymentAdapter {
  readonly name: 'midtrans' | 'xendit' | 'dummy';
  createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession>;
  // Throws if the signature is bad or the payload is malformed. Adapters are
  // free to throw; the webhook route translates to a 400 response.
  verifyAndParseWebhook(rawBody: string, headers: Record<string, string>): NormalisedWebhookEvent;
}
