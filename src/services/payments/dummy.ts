// Dummy payment adapter for dev + tests. Mirrors the Phase 2 / 10 dummy
// pattern: the real adapter throws when its credentials are missing, but the
// dummy lets the FE walk through the checkout flow without a provider.
//
// `verifyAndParseWebhook` accepts any JSON body shaped like
//   { orderId, status, grossAmount }
// and trusts it — this is dev-only, the route is gated by NODE_ENV in routes.ts.

import { HttpError } from '../../utils/http-error.js';
import type { PaymentStatus } from '../../db/schema/payment-transactions.js';
import type {
  CheckoutSession,
  CreateCheckoutInput,
  NormalisedWebhookEvent,
  PaymentAdapter,
} from './types.js';

interface DummyWebhookBody {
  orderId?: string;
  status?: PaymentStatus;
  grossAmount?: number;
}

export class DummyPaymentAdapter implements PaymentAdapter {
  readonly name = 'dummy' as const;

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutSession> {
    return {
      token: `dummy-${input.orderId}`,
      redirectUrl: `http://localhost/dummy-checkout/${encodeURIComponent(input.orderId)}`,
      providerReference: input.orderId,
    };
  }

  verifyAndParseWebhook(rawBody: string, _headers: Record<string, string>): NormalisedWebhookEvent {
    let body: DummyWebhookBody;
    try {
      body = JSON.parse(rawBody) as DummyWebhookBody;
    } catch {
      throw HttpError.badRequest('INVALID_WEBHOOK_BODY', 'Webhook body is not valid JSON');
    }
    if (!body.orderId || !body.status) {
      throw HttpError.badRequest('INVALID_WEBHOOK_BODY', 'orderId and status required');
    }
    return {
      orderId: body.orderId,
      providerReference: body.orderId,
      status: body.status,
      grossAmount: Number(body.grossAmount ?? 0),
      raw: body,
    };
  }
}
