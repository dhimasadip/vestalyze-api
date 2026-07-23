import Fastify, { type FastifyError, type FastifyServerOptions } from 'fastify';
import type { TypeBoxTypeProvider } from '@fastify/type-provider-typebox';
import pino, { multistream, type StreamEntry } from 'pino';
import { randomUUID } from 'node:crypto';
import { env } from './config/env.js';
import { REQUEST_ID_HEADER } from './config/constants.js';
import corsPlugin from './plugins/cors.js';
import helmetPlugin from './plugins/helmet.js';
import sentryPlugin from './plugins/sentry.js';
import openapiPlugin from './plugins/openapi.js';
import cookiePlugin from './plugins/cookie.js';
import authPlugin from './plugins/auth.js';
import tierGatePlugin from './plugins/tier-gate.js';
import rateLimitPlugin from './plugins/rate-limit.js';
import { getBetterStackStream } from './services/logging/betterstack.js';
import { healthRoutes } from './modules/health/routes.js';
import { authRoutes } from './modules/auth/routes.js';
import { sectorRoutes } from './modules/sectors/routes.js';
import { tickerRoutes } from './modules/tickers/routes.js';
import { dashboardRoutes } from './modules/dashboard/routes.js';
import { screenerRoutes } from './modules/screener/routes.js';
import { comparisonRoutes } from './modules/comparison/routes.js';
import { watchlistRoutes } from './modules/watchlists/routes.js';
import { formulaRoutes } from './modules/formulas/routes.js';
import { alertRoutes } from './modules/alerts/routes.js';
import { insightRoutes } from './modules/insights/routes.js';
import { meRoutes } from './modules/me/routes.js';
import { subscriptionRoutes, webhookRoutes } from './modules/subscriptions/routes.js';
import { internalRoutes } from './modules/internal/routes.js';
import { AuthError } from './modules/auth/errors.js';
import { HttpError } from './utils/http-error.js';

function buildLogger() {
  // pino-pretty stays the local dev sink. Better Stack ships parallel via
  // multistream when BETTERSTACK_SOURCE_TOKEN is set (plan §12 / PRD §7).
  const betterStack = getBetterStackStream();
  if (!betterStack) {
    return {
      level: env.LOG_LEVEL,
      transport:
        env.NODE_ENV === 'development'
          ? {
              target: 'pino-pretty' as const,
              options: { translateTime: 'HH:MM:ss Z', ignore: 'pid,hostname' },
            }
          : undefined,
    };
  }
  const streams: StreamEntry[] = [
    { stream: process.stdout },
    { stream: { write: (chunk: string) => betterStack.write(chunk) } },
  ];
  return pino({ level: env.LOG_LEVEL }, multistream(streams));
}

export async function buildApp(opts: FastifyServerOptions = {}) {
  const app = Fastify({
    logger: buildLogger(),
    genReqId: (req) => {
      const incoming = req.headers[REQUEST_ID_HEADER];
      return typeof incoming === 'string' && incoming.length > 0 ? incoming : randomUUID();
    },
    requestIdHeader: REQUEST_ID_HEADER,
    disableRequestLogging: false,
    ...opts,
  }).withTypeProvider<TypeBoxTypeProvider>();

  app.addHook('onSend', async (request, reply) => {
    reply.header(REQUEST_ID_HEADER, request.id);
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error instanceof AuthError || error instanceof HttpError) {
      const payload: { code: string; message: string; fields?: unknown } = {
        code: error.code,
        message: error.message,
      };
      if (error instanceof HttpError && error.fields !== undefined) {
        payload.fields = error.fields;
      }
      void reply.code(error.statusCode).send({ error: payload });
      return;
    }

    if (error.validation) {
      void reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: error.message,
          fields: error.validation,
        },
      });
      return;
    }

    request.log.error({ err: error, reqId: request.id }, 'request error');
    const status = error.statusCode ?? 500;
    const code = error.code ?? (status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST');
    const message = status >= 500 ? 'Internal server error' : error.message;
    void reply.code(status).send({ error: { code, message } });
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      error: {
        code: 'NOT_FOUND',
        message: `Route ${request.method} ${request.url} not found`,
      },
    });
  });

  await app.register(sentryPlugin);
  await app.register(helmetPlugin);
  await app.register(corsPlugin);
  await app.register(cookiePlugin);
  await app.register(rateLimitPlugin);
  await app.register(authPlugin);
  await app.register(tierGatePlugin);
  await app.register(openapiPlugin);

  await app.register(healthRoutes);
  await app.register(authRoutes, { prefix: '/api/v1' });
  await app.register(sectorRoutes, { prefix: '/api/v1' });
  await app.register(tickerRoutes, { prefix: '/api/v1' });
  await app.register(dashboardRoutes, { prefix: '/api/v1' });
  await app.register(screenerRoutes, { prefix: '/api/v1' });
  await app.register(comparisonRoutes, { prefix: '/api/v1' });
  await app.register(watchlistRoutes, { prefix: '/api/v1' });
  await app.register(formulaRoutes, { prefix: '/api/v1' });
  await app.register(alertRoutes, { prefix: '/api/v1' });
  await app.register(insightRoutes, { prefix: '/api/v1' });
  await app.register(meRoutes, { prefix: '/api/v1' });
  await app.register(subscriptionRoutes, { prefix: '/api/v1' });
  await app.register(webhookRoutes, { prefix: '/api/v1' });
  await app.register(internalRoutes, { prefix: '/api/v1' });

  return app;
}

export type App = Awaited<ReturnType<typeof buildApp>>;
