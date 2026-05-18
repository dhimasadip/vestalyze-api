// Midtrans Snap + webhook adapter (plan §11).
//
// Snap is Midtrans's hosted-checkout product. The flow is:
//   1. Server POSTs /snap/v1/transactions with order_id + gross_amount + items
//   2. Midtrans returns { token, redirect_url }
//   3. FE calls window.snap.pay(token) or redirects to redirect_url
//   4. After payment, Midtrans POSTs the notification to our webhook
//   5. We verify the signature: SHA512(order_id + status_code + gross_amount + server_key)
//
// No `midtrans-client` npm dependency — direct fetch keeps the bundle slim
// (same trade-off as the SendGrid + FCM adapters in Phase 9).

import { createHash } from 'node:crypto';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';
import type { PaymentStatus } from '../../db/schema/payment-transactions.js';
import type {
  CheckoutSession,
  CreateCheckoutInput,
  NormalisedWebhookEvent,
  PaymentAdapter,
} from './types.js';

const SNAP_HOST_PROD = 'https://app.midtrans.com';
const SNAP_HOST_SANDBOX = 'https://app.sandbox.midtrans.com';

interface MidtransSnapResponse {
  token: string;
  redirect_url: string;
}

interface MidtransNotificationBody {
  transaction_status?: string;
  fraud_status?: string;
  order_id?: string;
  status_code?: string;
  gross_amount?: string;
  signature_key?: string;
  transaction_id?: string;
  payment_type?: string;
}

// Plan §11 + Midtrans docs: notification `transaction_status` maps to a small
// closed set. `capture` requires fraud_status==accept to count as settled.
export function mapMidtransStatus(transactionStatus: string, fraudStatus?: string): PaymentStatus {
  switch (transactionStatus) {
    case 'capture':
      return fraudStatus === 'accept' ? 'capture' : 'pending';
    case 'settlement':
      return 'settlement';
    case 'pending':
      return 'pending';
    case 'deny':
      return 'deny';
    case 'cancel':
      return 'cancel';
    case 'expire':
      return 'expire';
    case 'failure':
      return 'failure';
    case 'refund':
    case 'partial_refund':
      return 'refund';
    default:
      return 'pending';
  }
}

// Per Midtrans docs: signature_key = sha512(order_id + status_code + gross_amount + server_key)
export function midtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string,
): string {
  return createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest('hex');
}

function basicAuthHeader(serverKey: string): string {
  return `Basic ${Buffer.from(`${serverKey}:`, 'utf8').toString('base64')}`;
}

export class MidtransAdapter implements PaymentAdapter {
  readonly name = 'midtrans' as const;
  private readonly host: string;

  constructor(
    private readonly serverKey: string,
    isProduction: boolean,
  ) {
    this.host = isProduction ? SNAP_HOST_PROD : SNAP_HOST_SANDBOX;
  }

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession> {
    const body = {
      transaction_details: {
        order_id: input.orderId,
        gross_amount: Math.round(input.amountIdr),
      },
      customer_details: {
        first_name: input.fullName.split(' ')[0] ?? input.fullName,
        last_name: input.fullName.split(' ').slice(1).join(' ') || undefined,
        email: input.email,
      },
      item_details: [
        {
          id: `${input.plan}-${input.cycle}`,
          price: Math.round(input.amountIdr),
          quantity: 1,
          name: `Vestalyze ${input.plan.toUpperCase()} (${input.cycle})`,
          category: 'subscription',
        },
      ],
      credit_card: { secure: true },
    };

    const res = await fetch(`${this.host}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: basicAuthHeader(this.serverKey),
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'PAYMENT_PROVIDER_ERROR',
        `Midtrans Snap create failed (${res.status}): ${text.slice(0, 300)}`,
      );
    }

    const json = (await res.json()) as MidtransSnapResponse;
    if (!json.token || !json.redirect_url) {
      throw new HttpError(502, 'PAYMENT_PROVIDER_ERROR', 'Midtrans Snap response missing token');
    }
    return {
      token: json.token,
      redirectUrl: json.redirect_url,
      providerReference: input.orderId,
    };
  }

  verifyAndParseWebhook(rawBody: string, _headers: Record<string, string>): NormalisedWebhookEvent {
    let body: MidtransNotificationBody;
    try {
      body = JSON.parse(rawBody) as MidtransNotificationBody;
    } catch {
      throw HttpError.badRequest('INVALID_WEBHOOK_BODY', 'Webhook body is not valid JSON');
    }

    const orderId = body.order_id;
    const statusCode = body.status_code;
    const grossAmount = body.gross_amount;
    const signatureKey = body.signature_key;
    const transactionStatus = body.transaction_status;

    if (!orderId || !statusCode || !grossAmount || !signatureKey || !transactionStatus) {
      throw HttpError.badRequest('INVALID_WEBHOOK_BODY', 'Webhook missing required fields');
    }

    const expected = midtransSignature(orderId, statusCode, grossAmount, this.serverKey);
    if (expected !== signatureKey) {
      throw new HttpError(401, 'INVALID_SIGNATURE', 'Midtrans signature mismatch');
    }

    return {
      orderId,
      providerReference: body.transaction_id ?? orderId,
      status: mapMidtransStatus(transactionStatus, body.fraud_status),
      grossAmount: Number(grossAmount),
      raw: body,
    };
  }
}

export function createMidtransAdapter(): MidtransAdapter | null {
  if (!env.MIDTRANS_SERVER_KEY) return null;
  return new MidtransAdapter(env.MIDTRANS_SERVER_KEY, env.MIDTRANS_IS_PRODUCTION);
}
