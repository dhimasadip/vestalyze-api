import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { getInsightsForTicker } from './service';

const SignalSchema = Type.Object({
  signalDate: Type.String(),
  signal: Type.Union([
    Type.Literal('bullish'),
    Type.Literal('neutral'),
    Type.Literal('bearish'),
  ]),
  strength: Type.Integer(),
  reason: Type.Union([Type.String(), Type.Null()]),
  modelVersion: Type.Union([Type.String(), Type.Null()]),
  generatedAt: Type.String({ format: 'date-time' }),
});

export const insightRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/insights',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['insights'],
        querystring: Type.Object({ ticker: Type.String({ minLength: 1, maxLength: 8 }) }),
        response: {
          200: Type.Object({
            data: Type.Object({
              ticker: Type.String(),
              name: Type.String(),
              history: Type.Array(SignalSchema),
              latest: Type.Union([SignalSchema, Type.Null()]),
            }),
          }),
        },
      },
    },
    async (request) => ({ data: await getInsightsForTicker(request.query.ticker) }),
  );
};
