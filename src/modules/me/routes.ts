import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { deletePushToken, listPushTokens, registerPushToken } from './service.js';
import {
  createDataExportRequest,
  downloadDataExport,
  getDataExportRequest,
  listDataExportRequests,
  requestErasure,
} from '../compliance/service.js';
import { enqueueUserExport } from '../../services/queue.js';
import { peekQuota } from '../../services/quota.js';
import type { UserPlan } from '../../db/schema/users.js';

const PushTokenSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  deviceId: Type.Union([Type.String(), Type.Null()]),
  platform: Type.Union([Type.String(), Type.Null()]),
  lastSeenAt: Type.String({ format: 'date-time' }),
  createdAt: Type.String({ format: 'date-time' }),
});

const DataExportRequestSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  status: Type.Union([
    Type.Literal('pending'),
    Type.Literal('processing'),
    Type.Literal('ready'),
    Type.Literal('failed'),
    Type.Literal('expired'),
  ]),
  requestedAt: Type.String({ format: 'date-time' }),
  completedAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  expiresAt: Type.Union([Type.String({ format: 'date-time' }), Type.Null()]),
  bytesSize: Type.Union([Type.Integer(), Type.Null()]),
  storageUrl: Type.Union([Type.String(), Type.Null()]),
});

const QuotaSchema = Type.Object({
  key: Type.String(),
  limit: Type.Integer(),
  used: Type.Integer(),
  remaining: Type.Integer(),
  resetSeconds: Type.Integer(),
  allowed: Type.Boolean(),
});

export const meRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.addHook('onRequest', app.authenticate);

  app.get(
    '/me/push-tokens',
    {
      schema: {
        tags: ['me'],
        response: { 200: Type.Object({ data: Type.Array(PushTokenSchema) }) },
      },
    },
    async (request) => ({ data: await listPushTokens(request.user!.sub) }),
  );

  app.post(
    '/me/push-tokens',
    {
      schema: {
        tags: ['me'],
        body: Type.Object({
          fcmToken: Type.String({ minLength: 1, maxLength: 4096 }),
          deviceId: Type.Optional(Type.String({ maxLength: 256 })),
          platform: Type.Optional(
            Type.Union([Type.Literal('web'), Type.Literal('ios'), Type.Literal('android')]),
          ),
        }),
        response: { 201: Type.Object({ data: PushTokenSchema }) },
      },
    },
    async (request, reply) => {
      const created = await registerPushToken(request.user!.sub, request.body);
      return reply.code(201).send({ data: created });
    },
  );

  app.delete(
    '/me/push-tokens/:id',
    {
      schema: {
        tags: ['me'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request, reply) => {
      await deletePushToken(request.user!.sub, request.params.id);
      return reply.code(204).send();
    },
  );

  // --- UU PDP §7: data export ----------------------------------------------
  app.get(
    '/me/exports',
    {
      schema: {
        tags: ['me'],
        response: { 200: Type.Object({ data: Type.Array(DataExportRequestSchema) }) },
      },
    },
    async (request) => ({ data: await listDataExportRequests(request.user!.sub) }),
  );

  app.post(
    '/me/exports',
    {
      schema: {
        tags: ['me'],
        response: { 202: Type.Object({ data: DataExportRequestSchema }) },
      },
    },
    async (request, reply) => {
      const created = await createDataExportRequest(request.user!.sub, request.ip);
      // Enqueue the assembly job. If the worker isn't running on this replica,
      // the job sits in the queue until a worker picks it up.
      await enqueueUserExport({ requestId: created.id });
      return reply.code(202).send({ data: created });
    },
  );

  app.get(
    '/me/exports/:id',
    {
      schema: {
        tags: ['me'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        response: { 200: Type.Object({ data: DataExportRequestSchema }) },
      },
    },
    async (request) => ({
      data: await getDataExportRequest(request.user!.sub, request.params.id),
    }),
  );

  app.get(
    '/me/exports/:id/download',
    {
      schema: {
        tags: ['me'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request, reply) => {
      const result = await downloadDataExport(request.user!.sub, request.params.id);
      if (result.kind === 'redirect') {
        return reply.code(302).redirect(result.url);
      }
      reply.header('Content-Type', 'application/json');
      reply.header(
        'Content-Disposition',
        `attachment; filename="vestalyze-export-${request.user!.sub}.json"`,
      );
      return reply.send(result.payload);
    },
  );

  // --- UU PDP §7: right to erasure -----------------------------------------
  app.delete(
    '/me',
    {
      schema: {
        tags: ['me'],
        response: {
          200: Type.Object({
            data: Type.Object({
              userId: Type.String({ format: 'uuid' }),
              deletedAt: Type.String({ format: 'date-time' }),
              hardDeleteAfter: Type.String({ format: 'date-time' }),
            }),
          }),
        },
      },
    },
    async (request) => ({
      data: await requestErasure(request.user!.sub, request.ip),
    }),
  );

  // --- Free-tier daily quota visibility ------------------------------------
  app.get(
    '/me/usage',
    {
      schema: {
        tags: ['me'],
        response: {
          200: Type.Object({
            data: Type.Object({
              plan: Type.String(),
              quotas: Type.Array(QuotaSchema),
            }),
          }),
        },
      },
    },
    async (request) => {
      const userId = request.user!.sub;
      const plan = (request.user!.plan ?? 'free') as UserPlan;
      const [aiSignal, tickerAnalysis] = await Promise.all([
        peekQuota(userId, plan, 'ai-signal'),
        peekQuota(userId, plan, 'ticker-analysis'),
      ]);
      return { data: { plan, quotas: [aiSignal, tickerAnalysis] } };
    },
  );
};
