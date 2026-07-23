// Admin-only triggers gated by X-Internal-Token (plan §6.4). Currently exposes
// a one-shot alert evaluator scan so on-call can replay a missed window without
// waiting for the next 60s cron tick.

import { Type } from '@sinclair/typebox';
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { env } from '../../config/env.js';
import { HttpError } from '../../utils/http-error.js';
import { runAlertEvaluator } from '../../workers/alert-evaluator.js';
import { runIntradayIngestor } from '../../workers/intraday-ingestor.js';
import { processSubscriptionRenew } from '../../workers/subscription-renew.js';
import { processUserHardDelete } from '../../workers/user-hard-delete.js';

function requireAdmin(token: string | undefined): void {
  const configured = env.INTERNAL_ADMIN_TOKEN;
  if (!configured) {
    if (env.NODE_ENV === 'production') {
      throw new HttpError(503, 'ADMIN_TOKEN_NOT_CONFIGURED', 'Internal token not configured');
    }
    throw new HttpError(401, 'UNAUTHORIZED', 'Internal token not configured');
  }
  if (token !== configured) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Invalid internal token');
  }
}

export const internalRoutes: FastifyPluginAsyncTypebox = async (app) => {
  app.post(
    '/internal/jobs/alert-evaluate/trigger',
    {
      schema: {
        tags: ['internal'],
        headers: Type.Object({
          'x-internal-token': Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      const token = request.headers['x-internal-token'];
      requireAdmin(typeof token === 'string' ? token : undefined);
      const summary = await runAlertEvaluator();
      return { data: summary };
    },
  );

  app.post(
    '/internal/jobs/intraday-ingest/trigger',
    {
      schema: {
        tags: ['internal'],
        headers: Type.Object({
          'x-internal-token': Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      const token = request.headers['x-internal-token'];
      requireAdmin(typeof token === 'string' ? token : undefined);
      const summary = await runIntradayIngestor();
      return { data: summary };
    },
  );

  app.post(
    '/internal/jobs/subscription-renew/trigger',
    {
      schema: {
        tags: ['internal'],
        headers: Type.Object({
          'x-internal-token': Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      const token = request.headers['x-internal-token'];
      requireAdmin(typeof token === 'string' ? token : undefined);
      const summary = await processSubscriptionRenew();
      return { data: summary };
    },
  );

  app.post(
    '/internal/jobs/user-hard-delete/trigger',
    {
      schema: {
        tags: ['internal'],
        headers: Type.Object({
          'x-internal-token': Type.Optional(Type.String()),
        }),
      },
    },
    async (request) => {
      const token = request.headers['x-internal-token'];
      requireAdmin(typeof token === 'string' ? token : undefined);
      const summary = await processUserHardDelete();
      return { data: summary };
    },
  );
};
