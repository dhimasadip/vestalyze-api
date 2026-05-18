import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { planFromRequest } from '../../utils/delay-shift';
import {
  createAlert,
  deleteAlert,
  listAlertHistory,
  listAlerts,
  updateAlert,
} from './service';

const ConditionSchema = Type.Union([
  Type.Literal('above'),
  Type.Literal('below'),
  Type.Literal('touches'),
]);

const ChannelSchema = Type.Union([
  Type.Literal('email'),
  Type.Literal('push'),
  Type.Literal('sms'),
]);

const AlertSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  ticker: Type.String(),
  condition: ConditionSchema,
  targetPrice: Type.Number(),
  channels: Type.Array(ChannelSchema),
  note: Type.Union([Type.String(), Type.Null()]),
  isActive: Type.Boolean(),
  lastEvaluatedAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }),
});

const HistorySchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  alertId: Type.String({ format: 'uuid' }),
  ticker: Type.String(),
  triggeredAt: Type.String({ format: 'date-time' }),
  triggeredPrice: Type.Number(),
  deliveredChannels: Type.Array(Type.String()),
  notificationStatus: Type.Unknown(),
});

export const alertRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.addHook('onRequest', app.authenticate);

  app.get(
    '/alerts',
    {
      schema: {
        tags: ['alerts'],
        response: { 200: Type.Object({ data: Type.Array(AlertSchema) }) },
      },
    },
    async (request) => ({ data: await listAlerts(request.user!.sub) }),
  );

  app.post(
    '/alerts',
    {
      schema: {
        tags: ['alerts'],
        body: Type.Object({
          ticker: Type.String({ minLength: 1, maxLength: 8 }),
          condition: ConditionSchema,
          targetPrice: Type.Number({ exclusiveMinimum: 0 }),
          channels: Type.Optional(Type.Array(ChannelSchema, { minItems: 1, maxItems: 3 })),
          note: Type.Optional(Type.String({ maxLength: 500 })),
        }),
        response: { 201: Type.Object({ data: AlertSchema }) },
      },
    },
    async (request, reply) => {
      const created = await createAlert(
        request.user!.sub,
        planFromRequest(request.user?.plan),
        request.body,
      );
      return reply.code(201).send({ data: created });
    },
  );

  app.patch(
    '/alerts/:id',
    {
      schema: {
        tags: ['alerts'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          condition: Type.Optional(ConditionSchema),
          targetPrice: Type.Optional(Type.Number({ exclusiveMinimum: 0 })),
          channels: Type.Optional(Type.Array(ChannelSchema, { minItems: 1, maxItems: 3 })),
          note: Type.Optional(Type.Union([Type.String({ maxLength: 500 }), Type.Null()])),
          isActive: Type.Optional(Type.Boolean()),
        }),
        response: { 200: Type.Object({ data: AlertSchema }) },
      },
    },
    async (request) => ({
      data: await updateAlert(
        request.user!.sub,
        planFromRequest(request.user?.plan),
        request.params.id,
        request.body,
      ),
    }),
  );

  app.delete(
    '/alerts/:id',
    {
      schema: {
        tags: ['alerts'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request, reply) => {
      await deleteAlert(request.user!.sub, request.params.id);
      return reply.code(204).send();
    },
  );

  app.get(
    '/alerts/history',
    {
      schema: {
        tags: ['alerts'],
        querystring: Type.Object({
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
        }),
        response: { 200: Type.Object({ data: Type.Array(HistorySchema) }) },
      },
    },
    async (request) => ({
      data: await listAlertHistory(request.user!.sub, request.query.limit),
    }),
  );
};
