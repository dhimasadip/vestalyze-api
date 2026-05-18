import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { planFromRequest } from '../../utils/delay-shift';
import {
  addTicker,
  createWatchlist,
  deleteWatchlist,
  listWatchlists,
  removeTicker,
  updateWatchlist,
} from './service';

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

const EntrySchema = Type.Object({
  ticker: Type.String(),
  name: Type.String(),
  position: Type.Integer(),
  addedAt: Type.String({ format: 'date-time' }),
  quote: Type.Union([QuoteSchema, Type.Null()]),
});

const WatchlistSchema = Type.Object({
  id: Type.String({ format: 'uuid' }),
  name: Type.String(),
  sortOrder: Type.Integer(),
  createdAt: Type.String({ format: 'date-time' }),
  updatedAt: Type.String({ format: 'date-time' }),
  tickers: Type.Array(EntrySchema),
});

export const watchlistRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.addHook('onRequest', app.authenticate);

  app.get(
    '/watchlists',
    {
      schema: {
        tags: ['watchlists'],
        response: { 200: Type.Object({ data: Type.Array(WatchlistSchema) }) },
      },
    },
    async (request) => {
      const userId = request.user!.sub;
      const plan = planFromRequest(request.user?.plan);
      return { data: await listWatchlists(userId, plan) };
    },
  );

  app.post(
    '/watchlists',
    {
      schema: {
        tags: ['watchlists'],
        body: Type.Object({
          name: Type.String({ minLength: 1, maxLength: 80 }),
          sortOrder: Type.Optional(Type.Integer({ minimum: 0 })),
        }),
      },
    },
    async (request, reply) => {
      const userId = request.user!.sub;
      const plan = planFromRequest(request.user?.plan);
      const created = await createWatchlist(userId, plan, request.body);
      return reply.code(201).send({
        data: {
          id: created.id,
          name: created.name,
          sortOrder: created.sortOrder,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
      });
    },
  );

  app.patch(
    '/watchlists/:id',
    {
      schema: {
        tags: ['watchlists'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          name: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
          sortOrder: Type.Optional(Type.Integer({ minimum: 0 })),
        }),
      },
    },
    async (request) => {
      const userId = request.user!.sub;
      const updated = await updateWatchlist(userId, request.params.id, request.body);
      return {
        data: {
          id: updated.id,
          name: updated.name,
          sortOrder: updated.sortOrder,
          createdAt: updated.createdAt.toISOString(),
          updatedAt: updated.updatedAt.toISOString(),
        },
      };
    },
  );

  app.delete(
    '/watchlists/:id',
    {
      schema: {
        tags: ['watchlists'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
      },
    },
    async (request, reply) => {
      const userId = request.user!.sub;
      await deleteWatchlist(userId, request.params.id);
      return reply.code(204).send();
    },
  );

  app.post(
    '/watchlists/:id/tickers',
    {
      schema: {
        tags: ['watchlists'],
        params: Type.Object({ id: Type.String({ format: 'uuid' }) }),
        body: Type.Object({
          ticker: Type.String({ minLength: 1, maxLength: 8 }),
          position: Type.Optional(Type.Integer({ minimum: 0 })),
        }),
      },
    },
    async (request, reply) => {
      const userId = request.user!.sub;
      const plan = planFromRequest(request.user?.plan);
      const added = await addTicker(userId, plan, request.params.id, request.body);
      return reply.code(201).send({
        data: {
          ticker: added.ticker,
          position: added.position,
          addedAt: added.addedAt.toISOString(),
        },
      });
    },
  );

  app.delete(
    '/watchlists/:id/tickers/:ticker',
    {
      schema: {
        tags: ['watchlists'],
        params: Type.Object({
          id: Type.String({ format: 'uuid' }),
          ticker: Type.String({ minLength: 1, maxLength: 8 }),
        }),
      },
    },
    async (request, reply) => {
      const userId = request.user!.sub;
      await removeTicker(userId, request.params.id, request.params.ticker);
      return reply.code(204).send();
    },
  );
};
