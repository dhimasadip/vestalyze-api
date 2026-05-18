// Payment adapter factory (plan §11). Selected at boot by PAYMENT_PROVIDER.
//
// - midtrans: production primary; requires MIDTRANS_SERVER_KEY
// - xendit:   fallback; requires XENDIT_SECRET_KEY + XENDIT_CALLBACK_TOKEN
// - dummy:    dev/test only; no credentials needed
//
// `payments` is a runtime singleton so a single misconfigured deploy fails
// fast at boot rather than per-request.

import { env } from '../../config/env.js';
import { DummyPaymentAdapter } from './dummy.js';
import { createMidtransAdapter } from './midtrans.js';
import type { MidtransAdapter } from './midtrans.js';
import { createXenditAdapter } from './xendit.js';
import type { XenditAdapter } from './xendit.js';
import type { PaymentAdapter } from './types.js';

export type {
  PaymentAdapter,
  CheckoutSession,
  CreateCheckoutInput,
  NormalisedWebhookEvent,
} from './types.js';
export { MidtransAdapter, mapMidtransStatus, midtransSignature } from './midtrans.js';
export { XenditAdapter, mapXenditStatus } from './xendit.js';
export { DummyPaymentAdapter } from './dummy.js';

export function createPaymentAdapter(): PaymentAdapter {
  switch (env.PAYMENT_PROVIDER) {
    case 'midtrans': {
      const adapter = createMidtransAdapter();
      if (!adapter) {
        throw new Error('PAYMENT_PROVIDER=midtrans but MIDTRANS_SERVER_KEY is not set');
      }
      return adapter;
    }
    case 'xendit': {
      const adapter = createXenditAdapter();
      if (!adapter) {
        throw new Error(
          'PAYMENT_PROVIDER=xendit but XENDIT_SECRET_KEY / XENDIT_CALLBACK_TOKEN are not set',
        );
      }
      return adapter;
    }
    case 'dummy':
    default:
      return new DummyPaymentAdapter();
  }
}

// Best-effort: build the Midtrans adapter even when not primary so the webhook
// route can still verify signatures for the alternative provider. Returns null
// when credentials aren't present.
export function tryCreateMidtransAdapter(): MidtransAdapter | null {
  return createMidtransAdapter();
}

export function tryCreateXenditAdapter(): XenditAdapter | null {
  return createXenditAdapter();
}

export const payments: PaymentAdapter = createPaymentAdapter();
