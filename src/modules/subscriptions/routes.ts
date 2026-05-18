// Plan §6.4 + §11 — subscription + webhook routes.
//
// Authenticated under /api/v1/subscriptions/*. Webhooks live under
// /api/v1/webhooks/{midtrans,xendit} and bypass the JWT (provider auth is
// signature/token-based, not session).
//
// Midtrans signature is SHA512(order_id + status_code + gross_amount + server_key)
// — it's field-based, not body-bytes-based, so re-serialising the parsed
// JSON does not invalidate verification. We rely on Fastify's default JSON
// parser and then re-stringify for the adapter.

import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { HttpError } from '../../utils/http-error.js';
import { tryCreateMidtransAdapter, tryCreateXenditAdapter } from '../../services/payments/index.js';
import {
  applyPaymentEvent,
  cancelSubscription,
  createCheckout,
  getActiveSubscription,
} from './service.js';

const SubscriptionSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  plan: Type.Union([Type.Literal('free'), Type.Literal('pro'), Type.Literal('enterprise')]),
  status: Type.Union([
    Type.Literal('trial'),
    Type.Literal('active'),
    Type.Literal('grace'),
    Type.Literal('cancelled'),
    Type.Literal('expired'),
  ]),
  billingCycle: Type.Union([Type.Literal('monthly'), Type.Literal('yearly')]),
  currentPeriodStart: Type.String({ format: 'date-time' }),
  currentPeriodEnd: Type.String({ format: 'date-time' }),
  cancelledAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }),
});

const CheckoutResultSchema = Type.Object({
  orderId: Type.String(),
  amountIdr: Type.Number(),
  provider: Type.Union([Type.Literal('midtrans'), Type.Literal('xendit'), Type.Literal('dummy')]),
  token: Type.String(),
  redirectUrl: Type.String(),
});

const WebhookAckSchema = Type.Object({
  data: Type.Object({
    alreadyProcessed: Type.Boolean(),
    status: Type.String(),
  }),
});

export const subscriptionRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/subscriptions/me',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['subscriptions'],
        response: {
          200: Type.Object({ data: Type.Union([SubscriptionSchema, Type.Null()]) }),
        },
      },
    },
    async (request) => ({ data: await getActiveSubscription(request.user!.sub) }),
  );

  app.post(
    '/subscriptions/checkout',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['subscriptions'],
        body: Type.Object({
          plan: Type.Union([Type.Literal('pro'), Type.Literal('enterprise')]),
          cycle: Type.Union([Type.Literal('monthly'), Type.Literal('yearly')]),
        }),
        response: { 201: Type.Object({ data: CheckoutResultSchema }) },
      },
    },
    async (request, reply) => {
      const result = await createCheckout(request.user!.sub, request.body);
      return reply.code(201).send({ data: result });
    },
  );

  app.post(
    '/subscriptions/cancel',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['subscriptions'],
        response: { 200: Type.Object({ data: SubscriptionSchema }) },
      },
    },
    async (request) => ({
      data: await cancelSubscription(request.user!.sub, request.ip),
    }),
  );
};

export const webhookRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post(
    '/webhooks/midtrans',
    {
      schema: {
        tags: ['webhooks'],
        body: Type.Unknown(),
        response: { 200: WebhookAckSchema },
      },
    },
    async (request, reply) => {
      const adapter = tryCreateMidtransAdapter();
      if (!adapter) {
        throw new HttpError(503, 'PROVIDER_NOT_CONFIGURED', 'Midtrans server key not configured');
      }
      const raw = JSON.stringify(request.body ?? {});
      const headers = request.headers as Record<string, string>;
      const event = adapter.verifyAndParseWebhook(raw, headers);
      const result = await applyPaymentEvent({
        orderId: event.orderId,
        status: event.status,
        grossAmount: event.grossAmount,
        providerReference: event.providerReference,
        raw: event.raw,
        provider: 'midtrans',
      });
      return reply.code(200).send({
        data: {
          alreadyProcessed: result.alreadyProcessed,
          status: result.transaction.status,
        },
      });
    },
  );

  app.post(
    '/webhooks/xendit',
    {
      schema: {
        tags: ['webhooks'],
        body: Type.Unknown(),
        response: { 200: WebhookAckSchema },
      },
    },
    async (request, reply) => {
      const adapter = tryCreateXenditAdapter();
      if (!adapter) {
        throw new HttpError(
          503,
          'PROVIDER_NOT_CONFIGURED',
          'Xendit secret key / callback token not configured',
        );
      }
      const raw = JSON.stringify(request.body ?? {});
      const headers = request.headers as Record<string, string>;
      const event = adapter.verifyAndParseWebhook(raw, headers);
      const result = await applyPaymentEvent({
        orderId: event.orderId,
        status: event.status,
        grossAmount: event.grossAmount,
        providerReference: event.providerReference,
        raw: event.raw,
        provider: 'xendit',
      });
      return reply.code(200).send({
        data: {
          alreadyProcessed: result.alreadyProcessed,
          status: result.transaction.status,
        },
      });
    },
  );
};
