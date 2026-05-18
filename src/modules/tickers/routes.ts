import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { getCandles, type Timeframe } from './candles';
import { getTickerDetailCached, listTickers } from './service';
import { planFromRequest } from '../../utils/delay-shift';

const TickerSummarySchema = Type.Object({
  ticker: Type.String(),
  name: Type.String(),
  sectorCode: Type.Union([Type.String(), Type.Null()]),
  subSector: Type.Union([Type.String(), Type.Null()]),
  lotSize: Type.Integer(),
  isActive: Type.Boolean(),
});

const DelayedQuoteSchema = Type.Object({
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

const ValuationSchema = Type.Object({
  per: Type.Union([Type.Number(), Type.Null()]),
  pbv: Type.Union([Type.Number(), Type.Null()]),
  evEbitda: Type.Union([Type.Number(), Type.Null()]),
  psRatio: Type.Union([Type.Number(), Type.Null()]),
  badge: Type.Union([Type.String(), Type.Null()]),
});

const FinancialHealthSchema = Type.Object({
  periodEnd: Type.String(),
  profitability: Type.Union([Type.Number(), Type.Null()]),
  growth: Type.Union([Type.Number(), Type.Null()]),
  valuation: Type.Union([Type.Number(), Type.Null()]),
  liquidity: Type.Union([Type.Number(), Type.Null()]),
  dividend: Type.Union([Type.Number(), Type.Null()]),
  overall: Type.Union([Type.Number(), Type.Null()]),
});

const TickerDetailSchema = Type.Intersect([
  TickerSummarySchema,
  Type.Object({
    listingDate: Type.Union([Type.String(), Type.Null()]),
    sector: Type.Union([Type.Object({ code: Type.String(), name: Type.String() }), Type.Null()]),
    quote: Type.Union([DelayedQuoteSchema, Type.Null()]),
    valuation: Type.Union([ValuationSchema, Type.Null()]),
    financialHealth: Type.Union([FinancialHealthSchema, Type.Null()]),
  }),
]);

const CandleSchema = Type.Object({
  ts: Type.String({ format: 'date-time' }),
  open: Type.Number(),
  high: Type.Number(),
  low: Type.Number(),
  close: Type.Number(),
  volume: Type.Integer(),
});

const TimeframeSchema = Type.Union([
  Type.Literal('1H'),
  Type.Literal('1D'),
  Type.Literal('1W'),
  Type.Literal('1M'),
  Type.Literal('YTD'),
  Type.Literal('1Y'),
]);

export const tickerRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.get(
    '/tickers',
    {
      schema: {
        tags: ['tickers'],
        querystring: Type.Object({
          q: Type.Optional(Type.String({ maxLength: 64 })),
          sector: Type.Optional(Type.String({ maxLength: 16 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 200 })),
          cursor: Type.Optional(Type.String({ maxLength: 256 })),
        }),
        response: {
          200: Type.Object({
            data: Type.Object({
              items: Type.Array(TickerSummarySchema),
              nextCursor: Type.Union([Type.String(), Type.Null()]),
            }),
          }),
        },
      },
    },
    async (request) => {
      const result = await listTickers(request.query);
      return { data: result };
    },
  );

  app.get(
    '/tickers/:ticker',
    {
      schema: {
        tags: ['tickers'],
        params: Type.Object({ ticker: Type.String({ minLength: 1, maxLength: 8 }) }),
        response: {
          200: Type.Object({ data: TickerDetailSchema }),
        },
      },
    },
    async (request) => {
      const plan = planFromRequest(request.user?.plan);
      const detail = await getTickerDetailCached(request.params.ticker, plan);
      return { data: detail };
    },
  );

  app.get(
    '/tickers/:ticker/candles',
    {
      schema: {
        tags: ['tickers'],
        params: Type.Object({ ticker: Type.String({ minLength: 1, maxLength: 8 }) }),
        querystring: Type.Object({ timeframe: TimeframeSchema }),
        response: {
          200: Type.Object({
            data: Type.Object({
              ticker: Type.String(),
              timeframe: TimeframeSchema,
              candles: Type.Array(CandleSchema),
            }),
          }),
        },
      },
    },
    async (request) => {
      const ticker = request.params.ticker.toUpperCase();
      const timeframe = request.query.timeframe as Timeframe;
      const candles = await getCandles(ticker, timeframe);
      return { data: { ticker, timeframe, candles } };
    },
  );
};
