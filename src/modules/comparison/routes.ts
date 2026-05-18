import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { runComparison } from './service';
import { planFromRequest } from '../../utils/delay-shift';
import type { ComparisonPreset } from './presets';

const PresetSchema = Type.Union([
  Type.Literal('generic'),
  Type.Literal('banking'),
  Type.Literal('insurance'),
]);

const MetricDefSchema = Type.Object({
  key: Type.String(),
  label: Type.String(),
  source: Type.Union([Type.Literal('quote'), Type.Literal('valuation'), Type.Literal('health')]),
  field: Type.String(),
  format: Type.Optional(
    Type.Union([Type.Literal('multiplier'), Type.Literal('percent'), Type.Literal('idr')]),
  ),
});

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

const RowSchema = Type.Object({
  ticker: Type.String(),
  name: Type.String(),
  sectorCode: Type.Union([Type.String(), Type.Null()]),
  quote: Type.Union([QuoteSchema, Type.Null()]),
  metrics: Type.Record(Type.String(), Type.Union([Type.Number(), Type.String(), Type.Null()])),
});

export const comparisonRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post(
    '/comparison',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['comparison'],
        body: Type.Object({
          tickers: Type.Array(Type.String({ minLength: 1, maxLength: 8 }), {
            minItems: 1,
            maxItems: 10,
          }),
          preset: Type.Optional(PresetSchema),
        }),
        response: {
          200: Type.Object({
            data: Type.Object({
              preset: PresetSchema,
              metrics: Type.Array(MetricDefSchema),
              rows: Type.Array(RowSchema),
            }),
          }),
        },
      },
    },
    async (request) => {
      const plan = planFromRequest(request.user?.plan);
      const result = await runComparison(
        {
          tickers: request.body.tickers,
          preset: request.body.preset as ComparisonPreset | undefined,
        },
        plan,
      );
      return { data: result };
    },
  );
};
