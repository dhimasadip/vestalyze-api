import fp from 'fastify-plugin';
import * as Sentry from '@sentry/node';
import { env } from '../config/env.js';

export default fp(async (app) => {
  if (!env.SENTRY_DSN) {
    app.log.info('Sentry disabled (no SENTRY_DSN configured)');
    return;
  }

  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.NODE_ENV,
    tracesSampleRate: env.NODE_ENV === 'production' ? 0.1 : 0,
  });

  app.addHook('onError', async (request, _reply, error) => {
    Sentry.withScope((scope) => {
      scope.setTag('request_id', request.id);
      scope.setExtra('url', request.url);
      scope.setExtra('method', request.method);
      Sentry.captureException(error);
    });
  });

  app.addHook('onClose', async () => {
    await Sentry.close(2000);
  });
});
