// Xendit Invoice adapter — fallback provider per plan §11.
//
// Webhook auth model differs from Midtrans: Xendit posts `x-callback-token`
// header equal to the value configured on the dashboard. There is no signed
// payload, so the token comparison + IP allowlist (deployment concern) is the
// boundary.

import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';
import type { PaymentStatus } from '../../db/schema/payment-transactions.js';
import type {
  CheckoutSession,
  CreateCheckoutInput,
  NormalisedWebhookEvent,
  PaymentAdapter,
} from './types.js';

const XENDIT_HOST = 'https://api.xendit.co';

interface XenditInvoiceResponse {
  id: string;
  invoice_url: string;
  external_id: string;
  status: string;
}

interface XenditInvoiceCallback {
  id?: string;
  external_id?: string;
  status?: string;
  paid_amount?: number;
  amount?: number;
}

export function mapXenditStatus(status: string): PaymentStatus {
  switch (status.toUpperCase()) {
    case 'PAID':
    case 'SETTLED':
      return 'settlement';
    case 'PENDING':
      return 'pending';
    case 'EXPIRED':
      return 'expire';
    case 'FAILED':
      return 'failure';
    case 'REFUNDED':
      return 'refund';
    default:
      return 'pending';
  }
}

function basicAuthHeader(secretKey: string): string {
  return `Basic ${Buffer.from(`${secretKey}:`, 'utf8').toString('base64')}`;
}

export class XenditAdapter implements PaymentAdapter {
  readonly name = 'xendit' as const;

  constructor(
    private readonly secretKey: string,
    private readonly callbackToken: string,
  ) {}

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession> {
    const body = {
      external_id: input.orderId,
      amount: Math.round(input.amountIdr),
      payer_email: input.email,
      description: `Vestalyze ${input.plan.toUpperCase()} (${input.cycle})`,
      currency: 'IDR',
      items: [
        {
          name: `Vestalyze ${input.plan.toUpperCase()}`,
          quantity: 1,
          price: Math.round(input.amountIdr),
          category: 'subscription',
        },
      ],
    };

    const res = await fetch(`${XENDIT_HOST}/v2/invoices`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: basicAuthHeader(this.secretKey),
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new HttpError(
        502,
        'PAYMENT_PROVIDER_ERROR',
        `Xendit invoice create failed (${res.status}): ${text.slice(0, 300)}`,
      );
    }

    const json = (await res.json()) as XenditInvoiceResponse;
    if (!json.id || !json.invoice_url) {
      throw new HttpError(502, 'PAYMENT_PROVIDER_ERROR', 'Xendit invoice response missing fields');
    }
    return {
      token: json.id,
      redirectUrl: json.invoice_url,
      providerReference: json.id,
    };
  }

  verifyAndParseWebhook(rawBody: string, headers: Record<string, string>): NormalisedWebhookEvent {
    const token = headers['x-callback-token'] ?? headers['X-Callback-Token'.toLowerCase()];
    if (!token || token !== this.callbackToken) {
      throw new HttpError(401, 'INVALID_SIGNATURE', 'Xendit callback token mismatch');
    }
    let body: XenditInvoiceCallback;
    try {
      body = JSON.parse(rawBody) as XenditInvoiceCallback;
    } catch {
      throw HttpError.badRequest('INVALID_WEBHOOK_BODY', 'Webhook body is not valid JSON');
    }
    const orderId = body.external_id;
    const status = body.status;
    if (!orderId || !status) {
      throw HttpError.badRequest('INVALID_WEBHOOK_BODY', 'Webhook missing required fields');
    }
    return {
      orderId,
      providerReference: body.id ?? orderId,
      status: mapXenditStatus(status),
      grossAmount: Number(body.paid_amount ?? body.amount ?? 0),
      raw: body,
    };
  }
}

export function createXenditAdapter(): XenditAdapter | null {
  if (!env.XENDIT_SECRET_KEY || !env.XENDIT_CALLBACK_TOKEN) return null;
  return new XenditAdapter(env.XENDIT_SECRET_KEY, env.XENDIT_CALLBACK_TOKEN);
}
