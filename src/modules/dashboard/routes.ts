import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { getDashboard } from './service';
import { planFromRequest } from '../../utils/delay-shift';

const QuoteSchema = Type.Object({
  ts: Type.String({ format: 'date-time' }),
  price: Type.Number(),
  changeAbs: Type.Number(),
  changePercent: Type.Number(),
  volume: Type.Integer(),
  mktCap: Type.Union([Type.Number(), Type.Null()]),
  delaySeconds: Type.Integer(),
  isDelayed: Type.Boolean(),
  source: Type.Union([Type.Literal('snapshot'), Type.Literal('live')]),
});

const MoverSchema = Type.Object({
  ticker: Type.String(),
  name: Type.String(),
  quote: QuoteSchema,
});

const DashboardSchema = Type.Object({
  breadth: Type.Object({
    advancing: Type.Integer(),
    declining: Type.Integer(),
    unchanged: Type.Integer(),
    total: Type.Integer(),
  }),
  sectorPerformance: Type.Array(
    Type.Object({
      code: Type.String(),
      name: Type.String(),
      avgChangePercent: Type.Number(),
      tickerCount: Type.Integer(),
    }),
  ),
  topGainers: Type.Array(MoverSchema),
  topLosers: Type.Array(MoverSchema),
  aiSignals: Type.Array(
    Type.Object({
      ticker: Type.String(),
      signal: Type.Union([
        Type.Literal('bullish'),
        Type.Literal('neutral'),
        Type.Literal('bearish'),
      ]),
      strength: Type.Integer(),
      signalDate: Type.String(),
    }),
  ),
  news: Type.Array(
    Type.Object({
      id: Type.String({ format: 'uuid' }),
      source: Type.String(),
      url: Type.String(),
      publishedAt: Type.String({ format: 'date-time' }),
      title: Type.String(),
      summary: Type.Union([Type.String(), Type.Null()]),
      relatedTickers: Type.Array(Type.String()),
    }),
  ),
});

export const dashboardRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/dashboard',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['dashboard'],
        response: {
          200: Type.Object({ data: DashboardSchema }),
        },
      },
    },
    async (request) => {
      const plan = planFromRequest(request.user?.plan);
      return { data: await getDashboard(plan) };
    },
  );
};
