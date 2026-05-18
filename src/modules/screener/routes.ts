import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { createPreset, deletePreset, listPresets, runScreener } from './service';
import { planFromRequest } from '../../utils/delay-shift';
import type { ScreenerFilters, ScreenerSort } from './query-builder';

const RangeSchema = Type.Object({
  min: Type.Optional(Type.Number()),
  max: Type.Optional(Type.Number()),
});

const FiltersSchema = Type.Object({
  sectors: Type.Optional(Type.Array(Type.String({ maxLength: 16 }), { maxItems: 20 })),
  per: Type.Optional(RangeSchema),
  pbv: Type.Optional(RangeSchema),
  priceChangePercent: Type.Optional(RangeSchema),
  mktCap: Type.Optional(RangeSchema),
  price: Type.Optional(RangeSchema),
});

const SortSchema = Type.Object({
  field: Type.Union([
    Type.Literal('ticker'),
    Type.Literal('price'),
    Type.Literal('changePercent'),
    Type.Literal('mktCap'),
    Type.Literal('per'),
    Type.Literal('pbv'),
  ]),
  direction: Type.Union([Type.Literal('asc'), Type.Literal('desc')]),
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

const ScreenerRowSchema = Type.Object({
  ticker: Type.String(),
  name: Type.String(),
  sectorCode: Type.Union([Type.String(), Type.Null()]),
  quote: Type.Union([QuoteSchema, Type.Null()]),
  valuation: Type.Union([
    Type.Object({
      per: Type.Union([Type.Number(), Type.Null()]),
      pbv: Type.Union([Type.Number(), Type.Null()]),
      badge: Type.Union([Type.String(), Type.Null()]),
    }),
    Type.Null(),
  ]),
});

const PresetSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  name: Type.String(),
  filters: FiltersSchema,
  createdAt: Type.String({ format: 'date-time' }),
});

export const screenerRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post(
    '/screener',
    {
      schema: {
        tags: ['screener'],
        body: Type.Object({
          filters: Type.Optional(FiltersSchema),
          sort: Type.Optional(SortSchema),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
          cursor: Type.Optional(Type.String({ maxLength: 512 })),
        }),
        response: {
          200: Type.Object({
            data: Type.Object({
              items: Type.Array(ScreenerRowSchema),
              nextCursor: Type.Union([Type.String(), Type.Null()]),
            }),
          }),
        },
      },
    },
    async (request) => {
      const plan = planFromRequest(request.user?.plan);
      const result = await runScreener(
        {
          filters: request.body.filters,
          sort: request.body.sort as ScreenerSort | undefined,
          limit: request.body.limit,
          cursor: request.body.cursor,
        },
        plan,
      );
      return { data: result };
    },
  );

  app.get(
    '/screener/presets',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['screener'],
        response: { 200: Type.Object({ data: Type.Array(PresetSchema) }) },
      },
    },
    async (request) => {
      const userId = request.user!.sub;
      return { data: await listPresets(userId) };
    },
  );

  app.post(
    '/screener/presets',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['screener'],
        body: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 100 }),
          filters: FiltersSchema,
        }),
        response: { 201: Type.Object({ data: PresetSchema }) },
      },
    },
    async (request, reply) => {
      const userId = request.user!.sub;
      const preset = await createPreset(userId, {
        name: request.body.name,
        filters: request.body.filters as ScreenerFilters,
      });
      return reply.code(201).send({ data: preset });
    },
  );

  app.delete(
    '/screener/presets/:id',
    {
      onRequest: [app.authenticate],
      schema: {
        tags: ['screener'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request, reply) => {
      const userId = request.user!.sub;
      await deletePreset(userId, request.params.id);
      return reply.code(204).send();
    },
  );
};
