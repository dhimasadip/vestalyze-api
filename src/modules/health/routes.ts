import type { FastifyPluginAsync } from 'fastify';
import { pingDb } from '../../db/client.js';
import { pingRedis } from '../../services/redis.js';

export const healthRoutes: FastifyPluginAsync = async (app) => {
  app.get(
    '/healthz',
    {
      schema: {
        description: 'Liveness probe',
        tags: ['health'],
        response: {
          200: {
            type: 'object',
            properties: { status: { type: 'string' } },
            required: ['status'],
          },
        },
      },
    },
    async () => ({ status: 'ok' }),
  );

  app.get(
    '/readyz',
    {
      schema: {
        description: 'Readiness probe — checks Postgres + Redis connectivity',
        tags: ['health'],
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              checks: {
                type: 'object',
                properties: {
                  db: { type: 'boolean' },
                  redis: { type: 'boolean' },
                },
                required: ['db', 'redis'],
              },
            },
            required: ['status', 'checks'],
          },
          503: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              checks: {
                type: 'object',
                properties: {
                  db: { type: 'boolean' },
                  redis: { type: 'boolean' },
                },
                required: ['db', 'redis'],
              },
            },
            required: ['status', 'checks'],
          },
        },
      },
    },
    async (_request, reply) => {
      const [db, redisOk] = await Promise.all([pingDb(), pingRedis()]);
      const ready = db && redisOk;
      return reply
        .code(ready ? 200 : 503)
        .send({ status: ready ? 'ok' : 'unavailable', checks: { db, redis: redisOk } });
    },
  );
};
