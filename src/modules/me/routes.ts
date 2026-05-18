import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { deletePushToken, listPushTokens, registerPushToken } from './service.js';

const PushTokenSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  deviceId: Type.Union([Type.String(), Type.Null()]),
  platform: Type.Union([Type.String(), Type.Null()]),
  lastSeenAt: Type.String({ format: 'date-time' }),
  createdAt: Type.String({ format: 'date-time' }),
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
};
